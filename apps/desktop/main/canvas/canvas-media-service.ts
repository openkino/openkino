import { realpath, stat, mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { relative, isAbsolute, basename, extname, join, sep } from 'node:path';
import sharp from 'sharp';
import type { DoodleAlignment, DoodleMark } from '../../../../packages/shared/media/image-doodle';
import { alignNativeDoodles, applyNativeDoodleActions, moveNativeDoodlesIntoFrame } from './doodle-alignment';
import { displayedImageSize } from '../../../../packages/shared/media/image-editing';
import { createNode } from '../../../../packages/shared/domain/domain';
import { placeMediaGroup } from '../../../../packages/shared/media/media-placement';
import { placeCanvasOutputs, type OutputPlacement } from '../../../../packages/shared/domain/canvas-output-placement';
import { canvasOutputs } from './canvas-shortcut-plans';
import { imageNodeFit } from '../../../../packages/shared/media/image-node-fit';
import {
  canvasFrameTime,
  validateCanvasMediaEdit,
  type CanvasMediaEdit,
} from '../../../../packages/shared/domain/canvas-media-tools';
import type { Command, MediaAsset, Project } from '../../../../packages/shared/ipc/types';
import { captureVideoFrame, editImageAsset, discardPublishedAsset, importAsset } from '../media/media';
import { extractVideoAudio, trimVideoAsset } from '../editor/video-edit';
import { trimAudioAsset, type AudioTrimCheck } from '../editor/audio-edit';
import { canvasNodeVersion } from './canvas-node-version';
import { canvasNodeLink } from '../../../../packages/shared/domain/canvas-link';
import { renderVideoShots } from './smart-clip';
import { withMediaOperationScope } from '../media/media-operation';
import type { ProjectStore } from './storage';
import { CutoutService } from '../media/cutout-service';
import { CutoutPreviews } from '../media/cutout-previews';
import { ImageUpscaleService } from '../media/image-upscale';
import type { CutoutEdit, CutoutDetail } from '../../../../packages/shared/media/image-cutout';
import { renderLocalVisionVideo } from '../media/local-vision-video';
import { renderLocalDenoise } from '../media/local-audio-denoise';
import { renderLocalVTVideo } from '../media/local-vt-video';
import { renderLoudness } from '../media/media-loudness';
import { addMediaVersionCommand } from '../../../../packages/shared/media/media-versions';
import { desktopMessage } from '../../../../packages/shared/i18n/desktop-i18n';
import type { DesktopLocale } from '../../../../packages/shared/ipc/desktop-language';

const derivativeLabels = {
  interpolate_video_local: 'localMedia.result.interpolate',
  reframe_video: 'localMedia.result.reframe',
  person_cutout_video: 'localMedia.result.personCutout',
  denoise: 'localMedia.result.denoise',
  upscale_image: 'localMedia.result.enhance',
  cutout: 'localMedia.result.cutout',
  crop: 'localMedia.result.crop',
  resize: 'localMedia.result.resize',
  split_image: 'localMedia.result.splitImage',
  transform: 'localMedia.result.transform',
  convert: 'localMedia.result.convert',
  doodle: 'localMedia.result.doodle',
  doodle_patch: 'localMedia.result.modifyAnnotation',
  trim_video: 'localMedia.result.trimVideo',
  trim_audio: 'localMedia.result.trimAudio',
  extract_audio: 'localMedia.result.extractAudio',
  split_video: 'localMedia.result.shot',
  capture_frames: 'localMedia.result.frame',
} as const;

/** Reuse native decoders/editors, publish files first, then commit one undoable batch. */
export class CanvasMediaNotCommitted extends Error {
  constructor(error: unknown) {
    super(error instanceof Error ? error.message : '本地媒体处理失败', { cause: error });
  }
}
export class CanvasMediaService {
  private active = 0;

  private commits: Promise<unknown> = Promise.resolve();

  readonly cutoutPreviews = new CutoutPreviews();

  private imageUpscale = new ImageUpscaleService();

  private cutoutRequests = new Map<string, symbol>();

  releaseCutoutOwner(owner: string) {
    this.cutoutRequests.delete(owner);
    this.cutoutPreviews.releaseOwner(owner);
  }

  constructor(
    private store: ProjectStore,
    private cutout = new CutoutService(),
  ) {}

  inspectCutout(
    projectId: string,
    nodeId: string,
    assetId: string,
    expectedVersion: string,
    owner: string,
    previewId: string,
    previewVersion: number,
    region: CutoutDetail['region'],
    view: CutoutDetail['view'],
    background: 'transparent' | 'white' | 'dark',
    signal: AbortSignal,
  ) {
    return this.cutoutPreviews.inspect(
      owner,
      previewId,
      { projectId, nodeId, assetId, expectedVersion },
      previewVersion,
      region,
      view,
      background,
      signal,
    );
  }

  async previewCutout(
    projectId: string,
    nodeId: string,
    asset: MediaAsset,
    expectedVersion: string,
    owner: string,
    edit: CutoutEdit,
    previewId: string | undefined,
    validate: (project: Project) => void,
    signal: AbortSignal,
  ) {
    const identity = { projectId, nodeId, assetId: asset.id, expectedVersion };
    if (previewId) return this.cutoutPreviews.render(owner, previewId, identity, edit, signal);
    if (this.active >= 2) throw Error('本地媒体工具正在处理其他请求，请稍后再试');
    this.active++;
    const ticket = Symbol();
    this.cutoutRequests.set(owner, ticket);
    try {
      const project = this.store.get(projectId),
        base = asset.cutoutLayer ? project.assets[asset.cutoutLayer.baseAssetId] : asset;
      const mask = asset.cutoutLayer ? project.assets[asset.cutoutLayer.maskAssetId] : undefined;
      if (!base || base.kind !== 'image' || (asset.cutoutLayer && !mask)) throw Error('抠图原图或蒙版已缺失');
      // Old legal assets may lack dimensions; retain their bounded native decode
      // path rather than forcing a re-import solely for this early size check.
      if (base.width && base.height) validateCanvasMediaEdit(base, { operation: 'cutout' });
      const dependencies = [...new Set([asset, base, ...(mask ? [mask] : [])])];
      const verifies = await Promise.all(dependencies.map(item => this.source(item)));
      const check = async () => {
        signal.throwIfAborted();
        if (this.cutoutRequests.get(owner) !== ticket) throw Error('抠图预览已取消或被替换');
        const current = this.store.get(projectId);
        validate(current);
        for (const item of dependencies)
          if (JSON.stringify(current.assets[item.id]) !== JSON.stringify(item)) throw Error('抠图来源已变化');
        await Promise.all(verifies.map(check => check()));
      };
      await check();
      if ((await stat(base.path)).size > 80 * 1024 * 1024 || (mask && (await stat(mask.path)).size > 32 * 1024 * 1024))
        throw Error('抠图来源超过处理限制');
      const source = await readFile(base.path),
        previous =
          mask && asset.cutoutLayer ? { layer: asset.cutoutLayer, mask: await readFile(mask.path) } : undefined;
      await check();
      return await this.cutoutPreviews.create(owner, identity, source, previous, edit, check, signal);
    } finally {
      this.active--;
    }
  }

  async alignDoodleDraft(
    projectId: string,
    assetId: string,
    marks: DoodleMark[],
    ids: string[],
    alignment: DoodleAlignment | 'move_into_frame',
  ) {
    if (this.active >= 2) throw new Error('本地媒体工具正在处理其他请求，请稍后再试');
    this.active++;
    try {
      const asset = this.store.get(projectId).assets[assetId];
      if (!asset || asset.kind !== 'image') throw new Error('图片来源已失效，请重新打开编辑器');
      const verify = await this.source(asset);
      const metadata = await sharp(asset.path, { limitInputPixels: 100_000_000 }).metadata();
      const size = displayedImageSize(metadata.width!, metadata.height!, metadata.orientation);
      const next =
        alignment === 'move_into_frame'
          ? await moveNativeDoodlesIntoFrame(marks, ids, size)
          : await alignNativeDoodles(marks, ids, alignment, size);
      await verify();
      if (JSON.stringify(this.store.get(projectId).assets[assetId]) !== JSON.stringify(asset))
        throw new Error('图片来源已变化，请重新打开编辑器');
      return next;
    } finally {
      this.active--;
    }
  }

  private commit<T>(work: () => Promise<T>): Promise<T> {
    const result = this.commits.then(work);
    this.commits = result.catch(() => {});
    return result;
  }

  private async source(asset: MediaAsset, shotLinks = false) {
    const root = await realpath(this.store.assetDirectory),
      file = await realpath(asset.path);
    const rel = relative(root, file),
      before = await stat(file);
    if (
      !rel ||
      isAbsolute(rel) ||
      rel === '..' ||
      rel.startsWith(`..${sep}`) ||
      !before.isFile() ||
      before.size <= 0 ||
      before.size > 4 * 1024 ** 3
    )
      throw new Error('只能处理托管素材目录内的有效本地文件');
    return async () => {
      const after = await stat(file);
      // The native shot renderer adds/removes a hard link to the same immutable
      // source. That legitimately changes ctime, without changing media bytes.
      const keys = shotLinks
        ? ['dev', 'ino', 'size', 'mtimeMs', 'nlink']
        : ['dev', 'ino', 'size', 'mtimeMs', 'ctimeMs'];
      if (
        (await realpath(asset.path)) !== file ||
        keys.some(key => before[key as keyof typeof before] !== after[key as keyof typeof after])
      )
        throw new Error('源素材在编辑期间发生变化，请重新读取');
    };
  }

  private stored(asset: MediaAsset): MediaAsset {
    // Native FFmpeg editors canonicalize /var to /private/var on macOS. Store
    // paths in the store's spelling so publication-marker cleanup matches too.
    return { ...asset, path: join(this.store.assetDirectory, basename(asset.path)) };
  }

  async validateStoredAsset(asset: MediaAsset) {
    await (
      await this.source(asset)
    )();
  }

  async edit(
    projectId: string,
    nodeId: string,
    asset: MediaAsset,
    edit: CanvasMediaEdit,
    stableId: string,
    validate: (project: Project) => void,
    signal: AbortSignal,
    outputPlacement?: OutputPlacement,
    previewOwner?: string,
    locale: DesktopLocale = 'zh-CN',
  ) {
    try {
      validateCanvasMediaEdit(asset, edit);
    } catch (error) {
      throw new CanvasMediaNotCommitted(error);
    }
    if (this.active >= 2) throw new CanvasMediaNotCommitted(new Error('本地媒体工具正在处理其他请求，请稍后再试'));
    this.active++;
    const results: MediaAsset[] = [];
    const ancillary: MediaAsset[] = [];
    let audioCheck: AudioTrimCheck | undefined;
    let localProcessing: unknown;
    let committing = false;
    let previewLease: ReturnType<CutoutPreviews['acquire']> | undefined;
    try {
      return await withMediaOperationScope(signal, async () => {
        const verifyFile = await this.source(asset, edit.operation === 'split_video');
        const editingDoodle = edit.operation === 'doodle' || edit.operation === 'doodle_patch';
        const original =
          (editingDoodle || ['crop', 'resize', 'split_image', 'transform', 'convert'].includes(edit.operation)) &&
          asset.doodleLayer
            ? this.store.get(projectId).assets[asset.doodleLayer.baseAssetId]
            : edit.operation === 'cutout' && asset.cutoutLayer
              ? this.store.get(projectId).assets[asset.cutoutLayer.baseAssetId]
              : undefined;
        if (
          (editingDoodle || ['crop', 'resize', 'split_image', 'transform', 'convert'].includes(edit.operation)) &&
          asset.doodleLayer &&
          !original
        )
          throw new Error('标注原图已缺失');
        const verifyOriginal = original ? await this.source(original) : undefined;
        const maskAsset =
          edit.operation === 'cutout' && asset.cutoutLayer
            ? this.store.get(projectId).assets[asset.cutoutLayer.maskAssetId]
            : undefined;
        if (edit.operation === 'cutout' && asset.cutoutLayer && (!original || !maskAsset))
          throw new Error('可编辑抠图的原图或蒙版已缺失');
        const verifyMask = maskAsset ? await this.source(maskAsset) : undefined;
        const validateRecords = (project: Project) => {
          validate(project);
          signal.throwIfAborted();
          previewLease?.signal.throwIfAborted();
          for (const dependency of [asset, original, maskAsset])
            if (dependency && JSON.stringify(project.assets[dependency.id]) !== JSON.stringify(dependency))
              throw new Error('编辑来源或依赖记录已变化，请重新读取');
        };
        const check = () => {
          signal.throwIfAborted();
          const project = this.store.get(projectId);
          validateRecords(project);
          return project;
        };
        check();
        if (edit.operation === 'cutout') {
          const base = original ?? asset;
          if (
            (await stat(base.path)).size > 80 * 1024 * 1024 ||
            (maskAsset && (await stat(maskAsset.path)).size > 32 * 1024 * 1024)
          )
            throw new Error('抠图来源超过处理限制');
          const source = await readFile(base.path),
            previous =
              maskAsset && asset.cutoutLayer
                ? { layer: asset.cutoutLayer, mask: await readFile(maskAsset.path) }
                : undefined;
          if (edit.previewId) {
            if (!previewOwner) throw Error('缺少抠图预览归属');
            previewLease = this.cutoutPreviews.acquire(
              previewOwner,
              edit.previewId,
              {
                projectId,
                nodeId,
                assetId: asset.id,
                expectedVersion: canvasNodeVersion(
                  this.store.get(projectId),
                  this.store.get(projectId).nodes.find(n => n.id === nodeId)!,
                ),
              },
              edit.previewVersion,
            );
            await previewLease.validate();
          }
          const rendered = await this.cutout.render(
            source,
            previewLease?.edit ?? edit,
            previewLease?.previous ?? previous,
            previewLease ? AbortSignal.any([signal, previewLease.signal]) : signal,
          );
          check();
          await verifyFile();
          await verifyOriginal?.();
          await verifyMask?.();
          const temporary = await mkdtemp(join(tmpdir(), 'openkino-cutout-'));
          try {
            let rawMask = maskAsset;
            if (!maskAsset || !previous?.mask.equals(rendered.originalMask)) {
              const file = join(temporary, 'foreground-mask.png');
              await writeFile(file, rendered.originalMask, { flag: 'wx' });
              rawMask = this.stored(await importAsset(file, this.store.assetDirectory, 'edit', base.id));
              ancillary.push(rawMask);
            }
            const file = join(temporary, 'foreground.png');
            await writeFile(file, rendered.png, { flag: 'wx' });
            const published = this.stored(await importAsset(file, this.store.assetDirectory, 'edit', asset.id));
            results.push({
              ...published,
              cutoutLayer: { ...rendered.layer, baseAssetId: base.id, maskAssetId: rawMask!.id },
            });
          } finally {
            await rm(temporary, { recursive: true, force: true });
          }
        } else if (edit.operation === 'loudness') {
          const temporary = await mkdtemp(join(tmpdir(), 'openkino-loudness-'));
          try {
            const destination = join(temporary, asset.kind === 'video' ? 'loudness.mov' : 'loudness.wav');
            localProcessing = await renderLoudness({
              source: asset.path,
              destination,
              kind: asset.kind as 'audio' | 'video',
              edit,
              signal,
            });
            check();
            await verifyFile();
            results.push(this.stored(await importAsset(destination, this.store.assetDirectory, 'edit', asset.id)));
          } finally {
            await rm(temporary, { recursive: true, force: true });
          }
        } else if (edit.operation === 'upscale_image') {
          if ((await stat(asset.path)).size > 80 * 1024 * 1024) throw Error('增强来源超过80MiB');
          const rendered = await this.imageUpscale.render(await readFile(asset.path), edit, signal);
          check();
          await verifyFile();
          const temporary = await mkdtemp(join(tmpdir(), 'openkino-enhance-publish-'));
          try {
            const file = join(temporary, 'enhanced.png');
            await writeFile(file, rendered.png, { flag: 'wx' });
            check();
            const published = this.stored(await importAsset(file, this.store.assetDirectory, 'edit', asset.id));
            results.push({ ...published, imageEnhancement: rendered.recipe });
          } finally {
            await rm(temporary, { recursive: true, force: true });
          }
        } else if (
          edit.operation === 'reframe_video' ||
          edit.operation === 'person_cutout_video' ||
          edit.operation === 'denoise' ||
          edit.operation === 'interpolate_video_local'
        ) {
          const temporary = await mkdtemp(join(tmpdir(), 'openkino-local-media-'));
          try {
            const extension =
              edit.operation === 'person_cutout_video' && edit.background === 'transparent'
                ? 'mov'
                : edit.operation === 'denoise' && asset.kind === 'audio'
                  ? 'wav'
                  : edit.operation === 'denoise' && extname(asset.path).toLowerCase() === '.mov'
                    ? 'mov'
                    : 'mp4';
            const destination = join(temporary, `processed.${extension}`);
            if (edit.operation === 'denoise') {
              if (asset.kind !== 'audio' && asset.kind !== 'video') throw Error('降噪需要音频或视频');
              localProcessing = await renderLocalDenoise({ source: asset.path, destination, kind: asset.kind, signal });
            } else if (edit.operation === 'interpolate_video_local') {
              localProcessing = await renderLocalVTVideo({
                source: asset.path,
                destination,
                operation: edit.operation,
                signal,
              });
            } else {
              localProcessing = await renderLocalVisionVideo({ source: asset.path, destination, signal, ...edit });
            }
            check();
            await verifyFile();
            results.push(this.stored(await importAsset(destination, this.store.assetDirectory, 'edit', asset.id)));
          } finally {
            await rm(temporary, { recursive: true, force: true });
          }
        } else if (edit.operation === 'capture_frames') {
          for (const frame of edit.frames) {
            check();
            results.push(
              this.stored(await captureVideoFrame(asset, canvasFrameTime(frame, asset), this.store.assetDirectory)),
            );
          }
        } else if (
          edit.operation === 'crop' ||
          edit.operation === 'resize' ||
          edit.operation === 'split_image' ||
          edit.operation === 'transform' ||
          edit.operation === 'convert' ||
          edit.operation === 'doodle' ||
          edit.operation === 'doodle_patch'
        ) {
          results.push(
            ...(
              await editImageAsset(
                asset,
                edit.operation === 'split_image'
                  ? { assetId: asset.id, operation: 'split', grid: edit.grid, coordinateSpace: edit.coordinateSpace }
                  : edit.operation === 'doodle_patch'
                    ? {
                        assetId: asset.id,
                        operation: 'doodle',
                        marks: await applyNativeDoodleActions(
                          asset.doodleLayer!.marks,
                          edit.actions,
                          await (async () => {
                            const m = await sharp((original ?? asset).path, {
                              limitInputPixels: 100_000_000,
                            }).metadata();
                            return displayedImageSize(m.width!, m.height!, m.orientation);
                          })(),
                          signal,
                        ),
                      }
                    : { assetId: asset.id, ...edit },
                this.store.assetDirectory,
                original,
                assets => {
                  ancillary.push(...assets.map(asset => this.stored(asset)));
                },
              )
            ).map(asset => this.stored(asset)),
          );
        } else if (edit.operation === 'trim_video')
          results.push(this.stored(await trimVideoAsset(asset, edit.range, this.store.assetDirectory)));
        else if (edit.operation === 'trim_audio')
          results.push(
            this.stored(
              await trimAudioAsset(asset, edit.range, this.store.assetDirectory, undefined, check => {
                audioCheck = check;
              }),
            ),
          );
        else if (edit.operation === 'extract_audio')
          results.push(this.stored(await extractVideoAudio(asset, this.store.assetDirectory)));
        else if (edit.operation === 'split_video')
          results.push(
            ...(await renderVideoShots(asset, edit.segments, this.store.assetDirectory)).map(asset =>
              this.stored(asset),
            ),
          );
        else throw Error('不支持的本地媒体操作');
        return await this.commit(async () => {
          await verifyFile();
          await verifyOriginal?.();
          await verifyMask?.();
          await previewLease?.validate();
          check();
          // Publication runs once; only command preparation moves inside the store
          // queue. Reuse the already-published assets and stable output identities.
          committing = true;
          const committed = await this.store.dispatchPrepared(
            p => {
              if (edit.operation === 'loudness')
                return {
                  type: 'batch',
                  commands: [{ type: 'add_asset', asset: results[0] }, addMediaVersionCommand(p, nodeId, results[0])],
                };
              const source = p.nodes.find(node => node.id === nodeId)!;
              const prepared = results.map((result, index) => {
                const frame = edit.operation === 'capture_frames' ? edit.frames[index] : undefined;
                const label =
                  frame === 'first'
                    ? desktopMessage(locale, 'localMedia.result.firstFrame')
                    : frame === 'middle'
                      ? desktopMessage(locale, 'localMedia.result.middleFrame')
                      : frame === 'last'
                        ? desktopMessage(locale, 'localMedia.result.lastFrame')
                        : frame
                          ? desktopMessage(locale, 'localMedia.result.timedFrame', { time: frame.time })
                          : desktopMessage(locale, derivativeLabels[edit.operation]);
                if (result.kind === 'font' || result.kind === 'model') throw Error('字体或模型不能作为媒体编辑结果');
                const node = createNode(result.kind);
                const time = edit.operation === 'trim_audio' ? edit.range : undefined;
                node.id = `${stableId}-${index}`;
                node.title = `${source.title.slice(0, 140)} · ${label}${time ? ` ${time.in.toFixed(3)}–${time.out.toFixed(3)}s` : !frame && results.length > 1 ? ` ${index + 1}` : ''}`;
                node.assetId = result.id;
                node.width = 240;
                node.height = 160;
                Object.assign(node, imageNodeFit(node, result));
                return node;
              });
              // Fit the actual display rectangles before arranging them. The renderer
              // applies this same rule on first load; a fixed 288px column step would
              // make landscape frames overlap after its normalization.
              const outputs = placeMediaGroup(prepared, p.nodes, Infinity, { anchor: source });
              const commands: Command[] = [
                ...ancillary.map(result => ({ type: 'add_asset' as const, asset: result })),
                ...results.map(result => ({ type: 'add_asset' as const, asset: result })),
                ...outputs.flatMap(node => [
                  { type: 'create_node' as const, node },
                  {
                    type: 'connect' as const,
                    edge: { id: `derived-${node.id}`, source: nodeId, target: node.id, role: 'derived' as const },
                  },
                ]),
              ];
              const placedCommands = placeCanvasOutputs(p, commands, outputPlacement, stableId);
              return { type: 'batch', commands: placedCommands };
            },
            projectId,
            validateRecords,
          );
          const outputs = results.map((_, index) =>
            committed.nodes.find(
              node => node.id === (edit.operation === 'loudness' ? nodeId : `${stableId}-${index}`),
            )!,
          );
          return {
            projectId,
            revision: committed.revision,
            nodeIds: outputs.map(node => node.id),
            assetIds: results.map(result => result.id),
            status: 'completed',
            committed: true,
            undoable: true,
            ...(outputPlacement?.destination.kind === 'new_group' ? { groupId: `${stableId}-group` } : {}),
            outputs: outputs.map(output => {
              const node = committed.nodes.find(n => n.id === output.id)!;
              return {
                nodeId: node.id,
                title: node.title,
                assetId: node.assetId!,
                version: canvasNodeVersion(committed, node),
                deepLink: canvasNodeLink(projectId, node.id),
              };
            }),
            technicalChecks: audioCheck ? [{ ...audioCheck, assetId: results[0].id }] : [],
            ...(localProcessing ? { localProcessing } : {}),
            effectReview: { status: 'not_reviewed' },
            sourceNodeId: nodeId,
            sourceAssetId: asset.id,
            operation: edit.operation,
            ...(edit.operation === 'capture_frames'
              ? {
                  frames: edit.frames.map((frame, index) => ({
                    selector: frame,
                    requestedTime: canvasFrameTime(frame, asset),
                    nodeId: outputs[index].id,
                    assetId: results[index].id,
                  })),
                  note: '完整分辨率原生抽帧。requestedTime 是容器时间，未声称为实际 PTS；last 解码真实尾帧，不使用海报或 90% 替代。',
                }
              : {}),
            paid: false,
          };
        });
      });
    } catch (error) {
      // A failed acknowledgement can follow a successful durable rename. Keep
      // recoverable publication markers once commit begins; never delete such files.
      if (!committing) {
        const cleanup = await Promise.allSettled(
          [...results, ...ancillary].map(result => discardPublishedAsset(this.store.assetDirectory, result.path)),
        );
        const failed = cleanup.filter((result): result is PromiseRejectedResult => result.status === 'rejected');
        if (failed.length)
          throw new AggregateError([error, ...failed.map(result => result.reason)], '编辑失败，部分未登记素材需恢复');
        throw new CanvasMediaNotCommitted(error);
      }
      throw error;
    } finally {
      previewLease?.release();
      this.active--;
    }
  }
}
