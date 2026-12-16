/** Local RGB post-production primitives. Coordinates and pixel amounts use the
 * document design width, scaled by the caller for preview. No filter expressions,
 * paths, native Vision, network or providers are evaluated here. */
import sharp from 'sharp';
import { compositionKernels } from './composition-kernels';
import type { z } from 'zod';
import type {
  compositionGradeSchema,
  compositionPrintSchema,
  CompositionDocument,
} from '../../../../packages/shared/media/composition/document';

export const clamp = (x: number, a = 0, b = 1) => Math.max(a, Math.min(b, x));
export const smooth = (x: number) => {
  x = clamp(x);
  return x * x * (3 - 2 * x);
};
const byte = (v: number) => Math.round(clamp(v, 0, 255));
export function hash(seed: number, x: number): number {
  let h = Math.imul(seed ^ x, 0x45d9f3b);
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
export function noise(x: number, seed: number) {
  const i = Math.floor(x),
    a = hash(seed, i) * 2 - 1,
    b = hash(seed, i + 1) * 2 - 1;
  return a + (b - a) * smooth(x - i);
}
export function interpolate(points: readonly (readonly [number, number])[], x: number) {
  let lo = 0,
    hi = points.length - 1;
  if (x <= points[lo][0]) return points[lo][1];
  if (x >= points[hi][0]) return points[hi][1];
  while (hi - lo > 1) {
    const m = (lo + hi) >>> 1;
    if (points[m][0] <= x) lo = m;
    else hi = m;
  }
  return points[lo][1] + ((points[hi][1] - points[lo][1]) * (x - points[lo][0])) / (points[hi][0] - points[lo][0]);
}
export function bayer8() {
  let b = [[0]];
  while (b.length < 8) {
    const n = b.length,
      out = Array.from({ length: n * 2 }, () => Array<number>(n * 2));
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const v = b[y][x] * 4;
        out[y][x] = v;
        out[y][x + n] = v + 2;
        out[y + n][x] = v + 3;
        out[y + n][x + n] = v + 1;
      }
    b = out;
  }
  return b.flat().map(v => Math.floor(((v + 0.5) / 64) * 255));
}
const BAYER = bayer8();
const reflect = (x: number, n: number) => {
  if (n === 1) return 0;
  const p = 2 * (n - 1);
  x = ((x % p) + p) % p;
  return x < n ? x : p - x;
};

/** Bilinear inverse affine with reflect101 borders. */
export function warp(
  src: Buffer,
  sw: number,
  sh: number,
  w: number,
  h: number,
  camera: { zoom: number; cx: number; cy: number; tx: number; ty: number; rotation: number },
  replicate = false,
  zeroBorder = false,
) {
  const native = Math.max(sw, sh, w, h) <= 16384 ? compositionKernels(Math.max(src.length, w * h * 3)) : undefined;
  const nativeScale = Math.max(w / sw, h / sh) * camera.zoom;
  if (native && (Math.abs(w / 2 + camera.tx) + Math.abs(h / 2 + camera.ty)) / nativeScale + Math.max(sw, sh) < 1e9)
    return native.run(
      0,
      [src],
      [
        sw,
        sh,
        w,
        h,
        camera.zoom,
        camera.cx,
        camera.cy,
        camera.tx,
        camera.ty,
        camera.rotation,
        0,
        zeroBorder ? 2 : replicate ? 1 : 0,
      ],
    );
  const out = Buffer.allocUnsafe(w * h * 3),
    scale = Math.max(w / sw, h / sh) * camera.zoom;
  const angle = (camera.rotation * Math.PI) / 180,
    c = Math.cos(angle) / scale,
    s = Math.sin(angle) / scale;
  const hx = (0.5 * w) / (scale * sw),
    hy = (0.5 * h) / (scale * sh);
  const cx = clamp(camera.cx, Math.min(0.5, hx), Math.max(0.5, 1 - hx)) * sw;
  const cy = clamp(camera.cy, Math.min(0.5, hy), Math.max(0.5, 1 - hy)) * sh;
  const border = zeroBorder
    ? (v: number, n: number) => (v < 0 || v >= n ? -1 : v)
    : replicate
      ? (v: number, n: number) => clamp(v, 0, n - 1)
      : reflect;
  // Most frames have no rotation. X/Y sampling positions are separable: compute
  // borders/weights once per column/row, retaining the same bilinear equation.
  if (camera.rotation === 0) {
    const xa = new Int32Array(w),
      xb = new Int32Array(w),
      weights = new Float64Array(w);
    for (let x = 0; x < w; x++) {
      const sx = (x - w / 2 - camera.tx) / scale + cx,
        xi = Math.floor(sx);
      xa[x] = border(xi, sw) * 3;
      xb[x] = border(xi + 1, sw) * 3;
      weights[x] = sx - xi;
    }
    for (let y = 0, dst = 0; y < h; y++) {
      const sy = (y - h / 2 - camera.ty) / scale + cy,
        yi = Math.floor(sy),
        fy = sy - yi,
        ya = border(yi, sh) * sw * 3,
        yb = border(yi + 1, sh) * sw * 3;
      for (let x = 0; x < w; x++) {
        const fx = weights[x],
          a = ya + xa[x],
          b = ya + xb[x],
          d = yb + xa[x],
          e = yb + xb[x];
        if (zeroBorder) {
          for (let k = 0; k < 3; k++)
            out[dst++] = byte(
              ((ya < 0 || xa[x] < 0 ? 0 : src[a + k]) * (1 - fx) + (ya < 0 || xb[x] < 0 ? 0 : src[b + k]) * fx) *
                (1 - fy) +
                ((yb < 0 || xa[x] < 0 ? 0 : src[d + k]) * (1 - fx) + (yb < 0 || xb[x] < 0 ? 0 : src[e + k]) * fx) * fy,
            );
        } else
          for (let k = 0; k < 3; k++)
            out[dst++] = byte(
              (src[a + k] * (1 - fx) + src[b + k] * fx) * (1 - fy) + (src[d + k] * (1 - fx) + src[e + k] * fx) * fy,
            );
      }
    }
    return out;
  }
  for (let y = 0, dst = 0; y < h; y++) {
    const yy = y - h / 2 - camera.ty;
    let xs = c * (-w / 2 - camera.tx) + s * yy + cx;
    let ys = -s * (-w / 2 - camera.tx) + c * yy + cy;
    for (let x = 0; x < w; x++, xs += c, ys -= s) {
      const xi = Math.floor(xs),
        yi = Math.floor(ys),
        fx = xs - xi,
        fy = ys - yi;
      const x0 = border(xi, sw),
        x1 = border(xi + 1, sw),
        y0 = border(yi, sh),
        y1 = border(yi + 1, sh);
      const a = (y0 * sw + x0) * 3,
        b = (y0 * sw + x1) * 3,
        d = (y1 * sw + x0) * 3,
        e = (y1 * sw + x1) * 3;
      if (zeroBorder) {
        for (let k = 0; k < 3; k++)
          out[dst++] = byte(
            ((y0 < 0 || x0 < 0 ? 0 : src[a + k]) * (1 - fx) + (y0 < 0 || x1 < 0 ? 0 : src[b + k]) * fx) * (1 - fy) +
              ((y1 < 0 || x0 < 0 ? 0 : src[d + k]) * (1 - fx) + (y1 < 0 || x1 < 0 ? 0 : src[e + k]) * fx) * fy,
          );
      } else
        for (let k = 0; k < 3; k++)
          out[dst++] = byte(
            (src[a + k] * (1 - fx) + src[b + k] * fx) * (1 - fy) + (src[d + k] * (1 - fx) + src[e + k] * fx) * fy,
          );
    }
  }
  return out;
}

type Grade = z.infer<typeof compositionGradeSchema>;
export type Cube = { size: number; dimensions: 1 | 3; data: Float32Array; min: number[]; max: number[] };
/** Deliberately accepts only numeric .cube data, never includes/paths/code. */
export function parseCube(text: string): Cube {
  let size = 0,
    dimensions: 1 | 3 = 3,
    min = [0, 0, 0],
    max = [1, 1, 1];
  const values: number[] = [];
  for (const line of text.split(/\r?\n/)) {
    const tokens = line.replace(/#.*/, '').trim().split(/\s+/);
    if (!tokens[0] || tokens[0] === 'TITLE') continue;
    if (/^LUT_[13]D_SIZE$/.test(tokens[0])) {
      if (size || tokens.length !== 2) throw Error('LUT 尺寸无效');
      size = Number(tokens[1]);
      dimensions = tokens[0] === 'LUT_1D_SIZE' ? 1 : 3;
    } else if (tokens[0] === 'DOMAIN_MIN') min = tokens.slice(1).map(Number);
    else if (tokens[0] === 'DOMAIN_MAX') max = tokens.slice(1).map(Number);
    else {
      if (tokens.length !== 3 || tokens.some(v => !Number.isFinite(Number(v)))) throw Error('LUT 包含无效数据');
      values.push(...tokens.map(Number));
    }
  }
  if (
    !Number.isSafeInteger(size) ||
    size < 2 ||
    !Number.isSafeInteger(size ** dimensions * 3) ||
    values.length !== size ** dimensions * 3 ||
    min.length !== 3 ||
    max.length !== 3 ||
    min.some((v, i) => !Number.isFinite(v) || !Number.isFinite(max[i]) || max[i] <= v)
  )
    throw Error('LUT 尺寸、域或数据长度无效');
  return { size, dimensions, data: Float32Array.from(values), min, max };
}
export function gradePixels(src: Buffer, grade?: Grade, cube?: Cube) {
  if (!grade && !cube) return src;
  const tables = ['r', 'g', 'b'].map((channel, ch) =>
    Uint8Array.from({ length: 256 }, (_, i) => {
      const x = i / 255;
      let y = Math.pow(clamp((x - 0.5) * (grade?.contrast ?? 1) + 0.5), 1 / (grade?.gamma ?? 1));
      if (grade?.curves?.rgb) y = interpolate(grade.curves.rgb, y);
      const curve = grade?.curves?.[channel as 'r' | 'g' | 'b'];
      if (curve) y = interpolate(curve, y);
      if (grade?.splitTone) {
        const s = grade.splitTone;
        y +=
          ch === 0
            ? s.warmHighlight * x ** (s.highlightPower ?? 1) - (s.shadowRedCut ?? 0) * (1 - x) ** (s.shadowPower ?? 1)
            : ch === 1
              ? (s.highlightGreenScale ?? 0) * s.warmHighlight * x ** (s.highlightPower ?? 1)
              : s.coolShadow * (1 - x) ** (s.shadowPower ?? 1) - s.highlightBlueCut * x ** (s.highlightPower ?? 1);
      }
      return byte(y * 255);
    }),
  );
  const native = compositionKernels(src.length),
    sat = grade?.saturation ?? 1;
  const out = native
    ? native.run(1, [src, Buffer.concat(tables.map(t => Buffer.from(t)))], [sat])
    : Buffer.allocUnsafe(src.length);
  if (!native)
    for (let i = 0; i < src.length; i += 3) {
      const r = tables[0][src[i]],
        g = tables[1][src[i + 1]],
        b = tables[2][src[i + 2]],
        gray = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
      out[i] = byte(r * sat + gray * (1 - sat));
      out[i + 1] = byte(g * sat + gray * (1 - sat));
      out[i + 2] = byte(b * sat + gray * (1 - sat));
    }
  if (cube)
    for (let i = 0; i < out.length; i += 3) {
      const coords = [0, 1, 2].map(
        k => clamp((out[i + k] / 255 - cube.min[k]) / (cube.max[k] - cube.min[k])) * (cube.size - 1),
      );
      const low = coords.map(Math.floor),
        high = low.map(v => Math.min(v + 1, cube.size - 1)),
        frac = coords.map((v, k) => v - low[k]);
      for (let ch = 0; ch < 3; ch++) {
        let v = 0;
        if (cube.dimensions === 1)
          v = cube.data[low[ch] * 3 + ch] * (1 - frac[ch]) + cube.data[high[ch] * 3 + ch] * frac[ch];
        else
          for (let z = 0; z < 2; z++)
            for (let y = 0; y < 2; y++)
              for (let x = 0; x < 2; x++) {
                const idx =
                  ((z ? high[2] : low[2]) * cube.size * cube.size +
                    (y ? high[1] : low[1]) * cube.size +
                    (x ? high[0] : low[0])) *
                    3 +
                  ch;
                v +=
                  cube.data[idx] *
                  (x ? frac[0] : 1 - frac[0]) *
                  (y ? frac[1] : 1 - frac[1]) *
                  (z ? frac[2] : 1 - frac[2]);
              }
        out[i + ch] = byte(v * 255);
      }
    }
  return out;
}
export function printSettings(settings: z.infer<typeof compositionPrintSchema>) {
  if (settings.preset) throw Error(`Unresolved print preset: ${settings.preset}`);
  return { cell: 1, amount: 0, misregistration: 0, ...settings, kind: settings.screen ?? 'dots' };
}
type Bitmap = NonNullable<Extract<CompositionDocument['shots'][number]['transition'], object>['bitmap']>;
type FlashAppearance = NonNullable<CompositionDocument['effectSettings']>['flashAppearance'];
export class PixelContext {
  private screens = new Map<string, Buffer>();

  private vign = new Map<string, Buffer>();

  private grains = new Map<string, Buffer>();

  constructor(
    readonly width: number,
    readonly height: number,
    readonly scale = 1,
  ) {}

  private screen(kind: string, cell: number, angle: number) {
    const key = `${kind}:${cell}:${angle}`;
    let result = this.screens.get(key);
    if (result) return result;
    result = Buffer.allocUnsafe(this.width * this.height);
    const a = (angle * Math.PI) / 180,
      c = Math.cos(a),
      s = Math.sin(a);
    for (let y = 0, i = 0; y < this.height; y++)
      for (let x = 0; x < this.width; x++, i++) {
        const u = (x * c + y * s) / cell,
          v = (-x * s + y * c) / cell,
          fu = u - Math.floor(u) - 0.5,
          fv = v - Math.floor(v) - 0.5;
        result[i] = Math.floor(clamp(kind === 'dots' ? Math.hypot(fu, fv) / 0.7072 : Math.abs(fv) * 2) * 255);
      }
    this.screens.set(key, result);
    return result;
  }

  split(src: Buffer, shift: number, scale = 0, dy = 0) {
    if (!shift && !scale && !dy) return src;
    const native = Math.max(this.width, this.height) <= 16384 ? compositionKernels(src.length) : undefined;
    if (
      native &&
      (Math.max(this.width, this.height) + Math.abs(shift) + Math.abs(dy)) /
        Math.min(Math.abs(1 + scale), Math.abs(1 - scale)) <
        1e9
    )
      return native.run(3, [src], [this.width, this.height, shift, scale, dy]);
    const { width: w, height: h } = this,
      out = Buffer.from(src);
    for (const [ch, sign] of [
      [0, 1],
      [2, -1],
    ]) {
      const sc = 1 + sign * scale;
      if (Math.abs(sc) < 1e-8) throw Error('色散缩放不能使通道尺寸为零');
      const xa = new Int32Array(w),
        xb = new Int32Array(w),
        weights = new Float64Array(w);
      for (let x = 0; x < w; x++) {
        const sx = (x - w / 2 - sign * shift) / sc + w / 2,
          xi = Math.floor(sx);
        xa[x] = reflect(xi, w);
        xb[x] = reflect(xi + 1, w);
        weights[x] = sx - xi;
      }
      for (let y = 0; y < h; y++) {
        const sy = (y - h / 2 - sign * dy) / sc + h / 2,
          yi = Math.floor(sy),
          fy = sy - yi;
        const y0 = reflect(yi, h) * w,
          y1 = reflect(yi + 1, h) * w;
        for (let x = 0; x < w; x++) {
          const fx = weights[x],
            x0 = xa[x],
            x1 = xb[x];
          out[(y * w + x) * 3 + ch] = byte(
            (src[(y0 + x0) * 3 + ch] * (1 - fx) + src[(y0 + x1) * 3 + ch] * fx) * (1 - fy) +
              (src[(y1 + x0) * 3 + ch] * (1 - fx) + src[(y1 + x1) * 3 + ch] * fx) * fy,
          );
        }
      }
    }
    return out;
  }

  print(src: Buffer, settings: z.infer<typeof compositionPrintSchema>) {
    const p = printSettings(settings),
      cell = Math.max(p.minimumCell ?? 1, p.cell * this.scale),
      amt = p.amount;
    let out = src;
    if (amt) {
      const screens = (p.angles ?? [0, 0, 0]).map(a => this.screen(p.kind, cell, a));
      const native = compositionKernels(src.length);
      if (native) out = native.run(2, [src, ...screens], [amt, p.saturationBoost ?? 0, p.kind === 'dots' ? 1 : 0]);
      else {
        out = Buffer.allocUnsafe(src.length);
        const sqrt = Uint8Array.from({ length: 256 }, (_, i) => Math.floor(Math.sqrt(i / 255) * 255));
        for (let i = 0, px = 0; i < src.length; i += 3, px++) {
          for (let k = 0; k < 3; k++) {
            const r = p.kind === 'dots' ? sqrt[255 - src[i + k]] : 255 - src[i + k],
              dot = 255 - byte(4 * r - 4 * screens[k][px] + 128);
            out[i + k] = byte(src[i + k] * (1 - amt) + dot * amt);
          }
          const gray = Math.round(0.299 * out[i] + 0.587 * out[i + 1] + 0.114 * out[i + 2]);
          for (let k = 0; k < 3; k++)
            out[i + k] = byte(
              out[i + k] * (1 + (p.saturationBoost ?? 0) * amt) - gray * (p.saturationBoost ?? 0) * amt,
            );
        }
      }
    }
    return this.split(
      out,
      p.misregistration * this.scale,
      0,
      p.misregistration * this.scale * (p.misregistrationY ?? 0),
    );
  }

  bitmap(src: Buffer, strength: number, settings: Bitmap) {
    const out = Buffer.allocUnsafe(src.length),
      paper = (settings.paper ?? [1, 1, 1]).map(v => v * 255),
      ink = (settings.ink ?? [0, 0, 0]).map(v => v * 255),
      w = this.width;
    for (let y = 0, i = 0; y < this.height; y++)
      for (let x = 0; x < w; x++, i += 3) {
        const lum = byte(
          Math.abs(
            Math.round(0.299 * src[i] + 0.587 * src[i + 1] + 0.114 * src[i + 2]) * (settings.contrast ?? 1) +
              (settings.brightness ?? 0),
          ),
        );
        const target =
          lum > BAYER[(Math.floor(y / (settings.cell ?? 1)) % 8) * 8 + (Math.floor(x / (settings.cell ?? 1)) % 8)]
            ? paper
            : ink;
        for (let k = 0; k < 3; k++) out[i + k] = byte(src[i + k] * (1 - strength) + target[k] * strength);
      }
    return out;
  }

  dither(a: Buffer, b: Buffer, progress: number, bitmap?: Bitmap, cell = 1) {
    const out = Buffer.from(a),
      threshold = Math.floor(clamp(progress) * 255);
    for (let y = 0, i = 0; y < this.height; y++)
      for (let x = 0; x < this.width; x++, i += 3)
        if (BAYER[(Math.floor(y / cell) % 8) * 8 + (Math.floor(x / cell) % 8)] < threshold) {
          out[i] = b[i];
          out[i + 1] = b[i + 1];
          out[i + 2] = b[i + 2];
        }
    return bitmap
      ? this.bitmap(out, bitmap.amount * (1 - Math.abs(2 * progress - 1)) ** (bitmap.power ?? 1), bitmap)
      : out;
  }

  whip(
    a: Buffer,
    b: Buffer,
    progress: number,
    direction: number,
    blur: number,
    fps: number,
    duration: number,
    maxBlur = this.width,
  ) {
    const w = this.width,
      h = this.height,
      shift = smooth(progress) * w,
      cut = Math.round(direction > 0 ? w - shift : shift),
      out = Buffer.from(a);
    for (let y = 0; y < h; y++) {
      const from = direction > 0 ? cut : 0,
        to = direction > 0 ? w : cut;
      b.copy(out, (y * w + from) * 3, (y * w + from) * 3, (y * w + to) * 3);
    }
    const length = Math.floor(Math.min(maxBlur, ((6 * progress * (1 - progress) * w) / (duration * fps)) * blur));
    if (length <= 2) return out;
    const result = Buffer.allocUnsafe(out.length),
      half = Math.floor(length / 2);
    for (let y = 0; y < h; y++)
      for (let k = 0; k < 3; k++) {
        const row = y * w * 3;
        let sum = 0;
        for (let j = -half; j < length - half; j++) sum += out[row + reflect(j, w) * 3 + k];
        for (let x = 0; x < w; x++) {
          result[row + x * 3 + k] = byte(sum / length);
          sum -= out[row + reflect(x - half, w) * 3 + k];
          sum += out[row + reflect(x + length - half, w) * 3 + k];
        }
      }
    return result;
  }

  async bloom(src: Buffer, amount: number, sigma: number, threshold: number) {
    if (!amount) return src;
    const bright = Buffer.from(src);
    for (let i = 0; i < src.length; i++)
      bright[i] = byte(Math.max(0, src[i] - threshold * 255) / Math.max(1e-6, 1 - threshold));
    const blurred = await sharp(bright, { raw: { width: this.width, height: this.height, channels: 3 } })
      .blur(Math.max(0.3, sigma * this.scale))
      .raw()
      .toBuffer();
    const out = Buffer.allocUnsafe(src.length);
    for (let i = 0; i < src.length; i++) out[i] = byte(src[i] + blurred[i] * amount);
    return out;
  }

  async grainField(seed: number, sigma = 0) {
    const key = `${seed}:${sigma}`,
      cached = this.grains.get(key);
    if (cached) return cached;
    const w = this.width + 96,
      h = this.height + 96,
      raw = Buffer.allocUnsafe(w * h);
    let state = seed >>> 0;
    const random = () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return (state + 0.5) / 4294967296;
    };
    for (let i = 0; i < raw.length; i++)
      raw[i] = byte(128 + 32 * Math.sqrt(-2 * Math.log(random())) * Math.cos(2 * Math.PI * random()));
    const blurred = sigma
      ? await sharp(raw, { raw: { width: w, height: h, channels: 1 } })
          .blur(Math.max(0.3, sigma))
          .toColourspace('b-w')
          .raw()
          .toBuffer()
      : Buffer.from(raw);
    let mean = 0,
      variance = 0;
    for (const x of blurred) mean += x;
    mean /= blurred.length;
    for (const x of blurred) variance += (x - mean) ** 2;
    const factor = 32 / Math.sqrt(variance / blurred.length);
    for (let i = 0; i < blurred.length; i++) blurred[i] = byte(128 + (blurred[i] - mean) * factor);
    // Keep grayscale: Sharp converts raw grayscale to RGB unless explicitly requested.
    this.grains.set(key, blurred);
    return blurred;
  }

  async finish(
    src: Buffer,
    options: {
      time: number;
      grain?: { amount: number; refreshHz?: number; seed?: number; sigma?: number };
      vignette?: { amount: number; inner?: number; feather?: number; power?: number };
      flash: number;
      invert: number;
      flashAppearance?: FlashAppearance;
    },
  ) {
    const { width: w, height: h } = this,
      v = options.vignette;
    let vign: Buffer | undefined;
    if (v?.amount) {
      const key = JSON.stringify(v);
      vign = this.vign.get(key);
      if (!vign) {
        vign = Buffer.allocUnsafe(w * h);
        for (let y = 0, i = 0; y < h; y++)
          for (let x = 0; x < w; x++, i++)
            vign[i] = Math.floor(
              (1 -
                v.amount *
                  clamp(
                    (Math.hypot((x - w / 2) / (w / 2), (y - h / 2) / (h / 2)) - (v.inner ?? 0)) / (v.feather ?? 1),
                  ) **
                    (v.power ?? 1)) *
                255,
            );
        this.vign.set(key, vign);
      }
    }
    const g = options.grain,
      field = g?.amount ? await this.grainField(g.seed ?? 0, g.sigma) : undefined;
    const gf = Math.floor(options.time * (g?.refreshHz ?? 1)),
      ox = Math.floor(hash(91, gf) * 90),
      oy = Math.floor(hash(92, gf) * 90),
      gw = w + 96;
    const appearance = options.flashAppearance;
    const native = Math.max(w, h) <= 16384 ? compositionKernels(src.length) : undefined;
    if (native)
      return native.run(
        4,
        [src, vign ?? Buffer.alloc(0), field ?? Buffer.alloc(0)],
        [
          w,
          h,
          ox,
          oy,
          g?.amount ?? 0,
          options.flash,
          options.invert,
          appearance?.minimum ?? 0,
          appearance?.exposure ?? 0,
          appearance?.lift ?? 0,
          appearance?.mixStart ?? 0,
          ...(appearance?.paper ?? [1, 1, 1]).map(v => v * 255),
          appearance?.invertMinimum ?? 0,
        ],
      );
    const out = Buffer.allocUnsafe(src.length),
      flash = options.flash,
      inv = options.invert,
      paper = (appearance?.paper ?? [1, 1, 1]).map(v => v * 255);
    for (let y = 0, i = 0, px = 0; y < h; y++)
      for (let x = 0; x < w; x++, px++) {
        const gn = field ? ((field[(y + oy) * gw + x + ox] - 128) * g!.amount) / 32 : 0;
        for (let k = 0; k < 3; k++, i++) {
          let value = byte((vign ? (src[i] * vign[px]) / 255 : src[i]) + gn);
          if (flash > (appearance?.minimum ?? 0)) {
            value = byte(value * (1 + (appearance?.exposure ?? 0) * flash) + (appearance?.lift ?? 0) * flash);
            const start = appearance?.mixStart ?? 0;
            if (flash > start) {
              const mix = (flash - start) / (1 - start);
              value = byte(value * (1 - mix) + paper[k] * mix);
            }
          }
          if (inv > (appearance?.invertMinimum ?? 0)) value = byte(value * (1 - inv) + (255 - value) * inv);
          out[i] = value;
        }
      }
    return out;
  }
}
