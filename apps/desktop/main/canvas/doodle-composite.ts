import { promises as fs } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { doodleElements, doodleMarksSchema, type DoodleMark } from '../../../../packages/shared/media/image-doodle';
import { mediaOperationSignal, trackMediaOperation } from '../media/media-operation';
import { withDoodleResourceBudget } from './doodle-resource-budget';

const inputOptions = { limitInputPixels: 100_000_000 };
// On Windows, libvips keeps open/mmap handles to cached `.v` intermediates, causing EPERM/EBUSY on rm/rename.
if (process.platform === 'win32') sharp.cache(false);

function validSize(width: number | undefined, height: number | undefined): { width: number; height: number } {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width! < 1 ||
    height! < 1 ||
    width! > 100000 ||
    height! > 100000 ||
    width! * height! > 100_000_000
  )
    throw new Error('标注图片尺寸必须为正整数、边长不超过100000且总像素不超过1亿');
  return { width: width!, height: height! };
}

/** Lossless oriented decoded RGBA8 composition. At overlay alpha zero, select
 * the original four bytes exactly instead of premultiplying the clean image.
 * Native file intermediates avoid multiple full-image Node RGBA buffers.
 */
export async function compositeDoodleFile(
  source: string,
  marks: readonly DoodleMark[],
  destination: string,
  options: { expectedSize?: { width: number; height: number }; signal?: AbortSignal } = {},
): Promise<{ width: number; height: number }> {
  // Track native work AND cleanup in the caller's existing media scope. This
  // does not interrupt a Sharp stage already running, or add a UI cancel API.
  return trackMediaOperation(() => compose(source, marks, destination, options));
}

async function compose(
  source: string,
  marks: readonly DoodleMark[],
  destination: string,
  options: { expectedSize?: { width: number; height: number }; signal?: AbortSignal },
): Promise<{ width: number; height: number }> {
  const parentSignal = mediaOperationSignal();
  const signal =
    parentSignal && options.signal ? AbortSignal.any([parentSignal, options.signal]) : (parentSignal ?? options.signal);
  const check = () => signal?.throwIfAborted();
  check();
  if (path.resolve(source) === path.resolve(destination)) throw new Error('标注输出不能覆盖原图');
  const parsed = doodleMarksSchema.parse(marks);
  if (options.expectedSize) validSize(options.expectedSize.width, options.expectedSize.height);
  const metadata = await sharp(source, inputOptions).metadata();
  const stored = validSize(metadata.width, metadata.height);
  const size =
    metadata.orientation && metadata.orientation >= 5 && metadata.orientation <= 8
      ? { width: stored.height, height: stored.width }
      : stored;
  if (
    options.expectedSize &&
    (size.width !== options.expectedSize.width || size.height !== options.expectedSize.height)
  )
    throw new Error('标注图层与干净原图尺寸不符');
  check();
  return withDoodleResourceBudget({ directory: path.dirname(destination), ...size, signal }, async () => {
    const temporary = await fs.mkdtemp(path.join(path.dirname(destination), '.doodle-compose-'));
    const file = (name: string) => path.join(temporary, name);
    let installed = false;
    try {
      check();
      const remove = async (name: string) => {
        await fs.rm(name, { force: true });
        check();
      };
      const clean = file('clean.v'),
        overlay = file('overlay.v'),
        alpha = file('alpha.v'),
        mask = file('mask.v'),
        inverse = file('inverse.v'),
        affected = file('affected.v'),
        untouched = file('untouched.v'),
        result = file('result.png');
      // JPEG input is decoded once into a lossless intermediate, never re-encoded
      // as JPEG before annotating. This contract is RGBA8, not 16-bit/ICC archival.
      const normalized = await sharp(source, inputOptions).rotate().ensureAlpha().toColourspace('srgb').toFile(clean);
      check();
      validSize(normalized.width, normalized.height);
      if (normalized.width !== size.width || normalized.height !== size.height || normalized.channels !== 4)
        throw new Error('标注原图归一化尺寸或RGBA通道不符');
      let cleanMetadata = await sharp(clean, inputOptions).metadata();
      check();
      if (cleanMetadata.depth !== 'uchar') {
        // Native .v retains sample depth. A 0/255 bit mask must never be applied
        // to ushort/float channels. Materialize an explicit 8-bit PNG if needed.
        const rgba8 = file('rgba8.png'),
          replacement = file('rgba8.v');
        // PNG uses 8-bit output for sRGB interpretation; only rgb16/grey16
        // selects 16-bit in the installed encoder. There is no PngOptions
        // bitdepth API here, so verify the actual file before proceeding.
        await sharp(clean, inputOptions).toColourspace('srgb').png().toFile(rgba8);
        check();
        const pngMetadata = await sharp(rgba8, inputOptions).metadata();
        check();
        if (pngMetadata.depth !== 'uchar' || pngMetadata.channels !== 4)
          throw new Error('PNG归一化未得到RGBA8，未执行位掩码');
        await sharp(rgba8, inputOptions).toFile(replacement);
        check();
        await fs.rename(replacement, clean);
        check();
        await remove(rgba8);
        cleanMetadata = await sharp(clean, inputOptions).metadata();
        check();
      }
      if (cleanMetadata.depth !== 'uchar' || cleanMetadata.channels !== 4)
        throw new Error('标注合成只接受归一化后的RGBA8，未对高位深素材执行位掩码');
      if (parsed.length) {
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size.width}" height="${size.height}" viewBox="0 0 1000 ${(1000 * size.height) / size.width}">${doodleElements(parsed, size.height / size.width)}</svg>`;
        await sharp(Buffer.from(svg), inputOptions).ensureAlpha().toColourspace('srgb').toFile(overlay);
        check();
        // Sharp executes threshold before extractChannel within one pipeline.
        // Materialize alpha FIRST, then make the exact binary selection mask.
        await sharp(overlay, inputOptions).extractChannel(3).toFile(alpha);
        check();
        await sharp(alpha, inputOptions).threshold(1).toColourspace('b-w').toFile(mask);
        check();
        const maskMetadata = await sharp(mask, inputOptions).metadata();
        check();
        if (maskMetadata.channels !== 1 || maskMetadata.depth !== 'uchar')
          throw new Error('标注二值掩码必须为单通道8位');
        await remove(alpha);
        await sharp(mask, inputOptions).negate().toColourspace('b-w').toFile(inverse);
        check();
        // libvips broadcasts the one-band mask to ALL RGBA bands, including alpha.
        // No approximate unpremultiply/rounding tweak and no estimated ink bounds.
        await sharp(clean, inputOptions)
          .composite([{ input: overlay }])
          .boolean(mask, 'and')
          .toFile(affected);
        check();
        await remove(overlay);
        await remove(mask);
        await sharp(clean, inputOptions).boolean(inverse, 'and').toFile(untouched);
        check();
        await remove(clean);
        await remove(inverse);
        await sharp(untouched, inputOptions).boolean(affected, 'or').png().toFile(result);
        check();
        await remove(untouched);
        await remove(affected);
      } else {
        await sharp(clean, inputOptions).png().toFile(result);
        check();
      }
      // Finish potentially slow intermediate cleanup before publishing. A cancel
      // during cleanup must not start the next native stage or publish a result.
      for (const name of [clean, overlay, alpha, mask, inverse, affected, untouched]) await remove(name);
      await fs.rename(result, destination);
      installed = true;
      check();
      await fs.rm(temporary, { recursive: true, force: true });
      check();
      return size;
    } catch (error) {
      const cleanupErrors: unknown[] = [];
      if (installed) {
        try {
          await fs.rm(destination, { force: true });
        } catch (cleanupError) {
          cleanupErrors.push(cleanupError);
        }
      }
      // Only this call's unique subtree is ours; leave all other recovery dirs.
      try {
        await fs.rm(temporary, { recursive: true, force: true });
      } catch (cleanupError) {
        cleanupErrors.push(cleanupError);
      }
      if (cleanupErrors.length) {
        throw new AggregateError([error, ...cleanupErrors], error instanceof Error ? error.message : String(error), {
          cause: error,
        });
      }
      throw error;
    }
  });
}
