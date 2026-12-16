import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { CutoutService } from './cutout-service';
import {
  cutoutRegionSchema,
  type CutoutDetail,
  type CutoutEdit,
  type CutoutLayer,
  type CutoutPreview,
} from '../../../../packages/shared/media/image-cutout';
type Identity = Pick<CutoutPreview, 'projectId' | 'nodeId' | 'assetId' | 'expectedVersion'>;
interface Entry {
  id: string;
  owner: string;
  identity: Identity;
  source: Buffer;
  previous?: { layer: CutoutLayer; mask: Buffer };
  lifetime: AbortController;
  expires: number;
  busy: boolean;
  inspecting: boolean;
  version: number;
  validate: () => Promise<void>;
  width?: number;
  height?: number;
  resultPNG?: Buffer;
}
const CACHE_BYTES = 256 * 1024 * 1024;
/** Ephemeral previews are owner-bound capabilities; never serialized into projects. */
export class CutoutPreviews {
  private entries = new Map<string, Entry>();

  private timer = setInterval(() => {
    for (const e of this.entries.values()) if (!e.busy && e.expires <= Date.now()) this.close(e.owner, e.id);
  }, 30_000).unref();

  constructor(private processor = new CutoutService()) {}

  dispose() {
    clearInterval(this.timer);
    for (const e of [...this.entries.values()]) this.close(e.owner, e.id);
  }

  releaseOwner(owner: string) {
    for (const e of [...this.entries.values()]) if (e.owner === owner) this.close(owner, e.id);
  }

  release(owner: string, id: string) {
    const entry = this.entries.get(id);
    if (entry && entry.owner !== owner) throw Error('抠图预览不属于当前会话');
    this.close(owner, id);
    return { closed: true as const };
  }

  close(owner: string, id: string) {
    const e = this.entries.get(id);
    if (e?.owner === owner) {
      e.lifetime.abort();
      this.entries.delete(id);
    }
  }

  private bytes(e: Entry) {
    return e.source.length + (e.previous?.mask.length ?? 0) + (e.resultPNG?.length ?? 0);
  }

  private owned(owner: string, id: string, identity: Identity, allowBusy = false) {
    const e = this.entries.get(id);
    if (
      !e ||
      e.owner !== owner ||
      e.expires <= Date.now() ||
      (Object.keys(e.identity) as (keyof Identity)[]).some(key => e.identity[key] !== identity[key])
    )
      throw Error('抠图预览已失效或不属于当前编辑，请重新打开');
    if (e.busy && !allowBusy) throw Error('抠图预览正在处理，请等待完成');
    return e;
  }

  async create(
    owner: string,
    identity: Identity,
    source: Buffer,
    previous: Entry['previous'],
    edit: CutoutEdit,
    validate: () => Promise<void>,
    signal: AbortSignal,
  ) {
    if (source.length > 80 * 1024 * 1024) throw Error('抠图来源超过处理限制');
    this.releaseOwner(owner);
    if (this.entries.size >= 2) throw Error('已有其他抠图编辑器正在使用，请先关闭');
    if (
      [...this.entries.values()].reduce((sum, e) => sum + this.bytes(e), source.length + (previous?.mask.length ?? 0)) >
      CACHE_BYTES
    )
      throw Error('抠图预览缓存已满，请关闭其他编辑器');
    const e: Entry = {
      id: randomUUID(),
      owner,
      identity,
      source,
      previous,
      lifetime: new AbortController(),
      expires: Date.now() + 600_000,
      busy: false,
      inspecting: false,
      version: 0,
      validate,
    };
    this.entries.set(e.id, e);
    try {
      return await this.render(owner, e.id, identity, edit, signal);
    } catch (error) {
      this.close(owner, e.id);
      throw error;
    }
  }

  async render(
    owner: string,
    id: string,
    identity: Identity,
    edit: CutoutEdit,
    signal: AbortSignal,
  ): Promise<CutoutPreview> {
    const e = this.owned(owner, id, identity);
    e.busy = true;
    const combined = AbortSignal.any([signal, e.lifetime.signal]);
    try {
      combined.throwIfAborted();
      await e.validate();
      const result = await this.processor.render(e.source, edit, e.previous, combined);
      const preview = await sharp(result.png)
        .resize(1200, 1200, { fit: 'inside', withoutEnlargement: true })
        .png()
        .toBuffer();
      const maskPreview = await sharp(result.png)
        .extractChannel(3)
        .toColourspace('b-w')
        .resize(1200, 1200, { fit: 'inside', withoutEnlargement: true })
        .png()
        .toBuffer();
      if (preview.length > 8 * 1024 * 1024) throw Error('抠图预览超过显示预算');
      combined.throwIfAborted();
      await e.validate();
      if (
        [...this.entries.values()]
          .filter(other => other !== e)
          .reduce(
            (sum, other) => sum + this.bytes(other),
            e.source.length + result.originalMask.length + result.png.length,
          ) > CACHE_BYTES
      )
        throw Error('完整抠图预览超过缓存预算，请关闭其他编辑器或缩小图片');
      e.previous = {
        layer: { ...result.layer, baseAssetId: e.identity.assetId, maskAssetId: 'preview-only' },
        mask: result.originalMask,
      };
      e.width = result.width;
      e.height = result.height;
      e.resultPNG = result.png;
      e.version++;
      e.expires = Date.now() + 600_000;
      return {
        ...identity,
        previewId: e.id,
        previewVersion: e.version,
        width: result.width,
        height: result.height,
        instances: result.layer.instances,
        selected: result.layer.selected,
        strokes: result.layer.strokes,
        refinement: result.layer.refinement,
        dataURL: `data:image/png;base64,${preview.toString('base64')}`,
        maskDataURL: `data:image/png;base64,${maskPreview.toString('base64')}`,
      };
    } finally {
      e.busy = false;
    }
  }

  async inspect(
    owner: string,
    id: string,
    identity: Identity,
    version: number,
    region: CutoutDetail['region'],
    view: CutoutDetail['view'],
    background: 'transparent' | 'white' | 'dark',
    signal: AbortSignal,
  ): Promise<CutoutDetail> {
    const e = this.owned(owner, id, identity, true);
    region = cutoutRegionSchema.parse(region);
    if (e.version !== version) throw Error('抠图预览已更新，请查看当前版本');
    if (e.inspecting) throw Error('原始像素区域正在读取，请等待完成');
    if (
      !e.resultPNG ||
      !e.width ||
      !e.height ||
      region.left + region.width > e.width ||
      region.top + region.height > e.height
    )
      throw Error('查看区域超出原图边界');
    const combined = AbortSignal.any([signal, e.lifetime.signal]),
      pixels = e.resultPNG;
    e.inspecting = true;
    try {
      combined.throwIfAborted();
      await e.validate();
      combined.throwIfAborted();
      // Materialize EXIF orientation before extracting stored coordinates.
      const input =
        view === 'original'
          ? await sharp(e.source, { limitInputPixels: 24_000_000 })
              .autoOrient()
              .toColourspace('srgb')
              .ensureAlpha()
              .png()
              .toBuffer()
          : pixels;
      combined.throwIfAborted();
      let pipeline = sharp(input, { limitInputPixels: 24_000_000 }).extract(region);
      if (view === 'mask') pipeline = pipeline.extractChannel(3).toColourspace('b-w');
      else if (background !== 'transparent')
        pipeline = pipeline.flatten({ background: background === 'white' ? '#ffffff' : '#202023' });
      const data = await pipeline.png().toBuffer();
      combined.throwIfAborted();
      await e.validate();
      if (e.version !== version) throw Error('抠图预览已更新，已丢弃旧区域');
      e.expires = Date.now() + 600_000;
      return {
        previewId: id,
        previewVersion: version,
        region,
        view,
        width: region.width,
        height: region.height,
        pixelScale: 1,
        dataURL: `data:image/png;base64,${data.toString('base64')}`,
      };
    } finally {
      e.inspecting = false;
    }
  }

  acquire(owner: string, id: string, identity: Identity, version?: number) {
    const e = this.owned(owner, id, identity);
    if (!e.previous) throw Error('抠图预览尚未准备完成');
    e.busy = true;
    if (version !== undefined && e.version !== version) {
      e.busy = false;
      throw Error('抠图预览已更新，请采用当前版本');
    }
    return {
      previous: e.previous,
      edit: {
        operation: 'cutout' as const,
        strokes: e.previous.layer.strokes,
        refinement: e.previous.layer.refinement,
      },
      signal: e.lifetime.signal,
      validate: e.validate,
      release: () => {
        e.busy = false;
        e.expires = Date.now() + 600_000;
      },
    };
  }
}
