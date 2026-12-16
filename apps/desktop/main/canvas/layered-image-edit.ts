import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import {
  doodleLayerSchema,
  doodleMarksSchema,
  doodleOutputSchema,
  type DoodleLayer,
} from '../../../../packages/shared/media/image-doodle';
import { compositeDoodleFile } from './doodle-composite';
import {
  displayedImageSize,
  imageCoordinateSpaceSchema,
  imageFormatSchema,
} from '../../../../packages/shared/media/image-editing';
import { mapImageLayerMarks, type ImageLayerEdit } from '../../../../packages/shared/media/image-layer-edit';
import type { MediaAsset } from '../../../../packages/shared/ipc/types';
import { trackMediaOperation, throwIfMediaOperationAborted as check } from '../media/media-operation';

type Output = Extract<DoodleLayer, { version: 2 }>['output'];
interface LayerIO {
  editPlain: (asset: MediaAsset, input: ImageLayerEdit, directory: string) => Promise<MediaAsset[]>;
  publish: (file: string, directory: string, source: 'edit', sourceAssetId: string) => Promise<MediaAsset>;
  discard: (directory: string, file: string) => Promise<unknown>;
}

function checkedBase(asset: MediaAsset, base?: MediaAsset): MediaAsset {
  if (
    !asset.doodleLayer ||
    !base ||
    base.kind !== 'image' ||
    base.doodleLayer ||
    base.id !== asset.doodleLayer.baseAssetId
  )
    throw new Error('可编辑标注的干净原图缺失，请重新读取；未使用已合成图片代替');
  return base;
}

async function renderLayer(base: MediaAsset, layer: Extract<DoodleLayer, { version: 2 }>, file: string) {
  const composed = `${file}.composition.png`;
  try {
    check();
    await compositeDoodleFile(base.path, layer.marks, composed, {
      expectedSize: { width: layer.width, height: layer.height },
    });
    check();
    const pipeline = sharp(composed);
    if (layer.output.format === 'jpeg')
      await pipeline
        .flatten({ background: layer.output.background ?? '#ffffff' })
        .jpeg({ quality: layer.output.quality ?? 90, chromaSubsampling: '4:4:4' })
        .toFile(file);
    else if (layer.output.format === 'webp') await pipeline.webp({ quality: layer.output.quality ?? 90 }).toFile(file);
    else await pipeline.png().toFile(file);
    check();
    await fs.rm(composed, { force: true });
    check();
  } catch (error) {
    try {
      await fs.rm(composed, { force: true });
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], error instanceof Error ? error.message : String(error), {
        cause: error,
      });
    }
    throw error;
  }
}

/** Publish clean dependencies and flattened delivery images separately. */
export async function editLayeredImage(
  asset: MediaAsset,
  input: ImageLayerEdit,
  directory: string,
  suppliedBase: MediaAsset | undefined,
  onDependencies: ((assets: MediaAsset[]) => void | Promise<void>) | undefined,
  io: LayerIO,
): Promise<MediaAsset[]> {
  return trackMediaOperation(async () => {
    check();
    const repaint = input.operation === 'doodle';
    const saved = asset.doodleLayer ? doodleLayerSchema.parse(asset.doodleLayer) : undefined;
    const base = saved ? checkedBase(asset, suppliedBase) : asset;
    if (!saved && !repaint) throw new Error('可编辑标注图层不存在');
    if (!repaint && !onDependencies) throw new Error('连续图层编辑需要原图依赖登记，未创建孤立素材');
    imageCoordinateSpaceSchema.parse(input.coordinateSpace ?? 'stored');
    const output: Output =
      input.operation === 'convert'
        ? doodleOutputSchema.parse({
            format: imageFormatSchema.parse(input.format),
            ...(input.quality === undefined ? {} : { quality: input.quality }),
            ...(input.background === undefined ? {} : { background: input.background }),
          })
        : saved?.version === 2
          ? saved.output
          : { format: 'png' };
    const temporary = await fs.mkdtemp(path.join(directory, '.layer-edit-'));
    const dependencies: MediaAsset[] = [],
      outputs: MediaAsset[] = [];
    try {
      check();
      const baseMetadata = await sharp(base.path, { limitInputPixels: 100_000_000 }).metadata();
      check();
      const old = displayedImageSize(baseMetadata.width!, baseMetadata.height!, baseMetadata.orientation);
      const displayed = await sharp(asset.path, { limitInputPixels: 100_000_000 }).metadata();
      check();
      const size = displayedImageSize(displayed.width!, displayed.height!, displayed.orientation);
      if (
        old.width !== size.width ||
        old.height !== size.height ||
        (saved?.version === 2 && (saved.width !== old.width || saved.height !== old.height))
      )
        throw new Error('标注图层与原图尺寸不符，未变换合成图片');
      const normalizedPath = path.join(temporary, 'clean-source.png');
      await sharp(base.path, { limitInputPixels: 100_000_000 }).rotate().png().toFile(normalizedPath);
      check();
      const normalized = { ...base, path: normalizedPath, width: old.width, height: old.height };
      let bases: MediaAsset[];
      if (repaint) {
        if ((baseMetadata.orientation ?? 1) !== 1 || base.width !== old.width || base.height !== old.height) {
          if (!onDependencies) throw new Error('定向原图需要依赖登记，未创建孤立素材');
          const cleanBase = await io.publish(normalizedPath, directory, 'edit', base.id);
          dependencies.push(cleanBase);
          bases = [cleanBase];
          check();
        } else bases = [base];
      } else {
        const cleanInput: ImageLayerEdit =
          input.operation === 'convert'
            ? { assetId: base.id, operation: 'convert', format: 'png' }
            : { ...input, assetId: base.id, coordinateSpace: 'stored' };
        bases = await io.editPlain(normalized, cleanInput, directory);
        dependencies.push(...bases);
        check();
      }
      for (const [index, cleanBase] of bases.entries()) {
        check();
        const next = repaint ? old : { width: cleanBase.width!, height: cleanBase.height! };
        const marks = repaint
          ? doodleMarksSchema.parse(input.marks).map(mark => ({ ...mark, id: mark.id ?? randomUUID() }))
          : mapImageLayerMarks(saved!.marks, input, old, next, index);
        const layer = doodleLayerSchema.parse({ version: 2, baseAssetId: cleanBase.id, ...next, output, marks });
        if (layer.version !== 2) throw new Error('标注图层版本无效');
        const file = path.join(temporary, `layer-${index}.${output.format === 'jpeg' ? 'jpg' : output.format}`);
        await renderLayer(cleanBase, layer, file);
        check();
        outputs.push({ ...(await io.publish(file, directory, 'edit', asset.id)), doodleLayer: layer });
        check();
      }
      await fs.rm(temporary, { recursive: true, force: true });
      check();
      // Transfer ownership only AFTER cleanup and the final cancellation check.
      // Product callbacks collect pending assets; a generic callback may persist
      // them, so once it succeeds a late cancel must not delete registered files.
      if (dependencies.length) await onDependencies!(dependencies);
      return outputs;
    } catch (error) {
      const cleanup = await Promise.allSettled(
        [...outputs, ...dependencies].map(result => io.discard(directory, result.path)),
      );
      const failures = cleanup.filter((result): result is PromiseRejectedResult => result.status === 'rejected');
      const cleanupErrors: unknown[] = failures.map(result => result.reason);
      try {
        await fs.rm(temporary, { recursive: true, force: true });
      } catch (cleanupError) {
        cleanupErrors.push(cleanupError);
      }
      if (cleanupErrors.length)
        throw new AggregateError([error, ...cleanupErrors], error instanceof Error ? error.message : String(error), {
          cause: error,
        });
      throw error;
    }
  });
}
