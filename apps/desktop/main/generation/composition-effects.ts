import { promises as fs } from "node:fs";
import type { FileHandle } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import type { CompositionDocument } from "../../../../packages/shared/media/composition/document";
import {
  MAX_SOURCE_MAP_POINTS,
  MAX_SOURCE_MAP_SAMPLES_PER_FRAME,
} from "../../../../packages/shared/media/composition/document";
import { runMedia } from "../media/media";
import {
  PixelContext,
  clamp,
  smooth,
  noise,
  interpolate,
  gradePixels,
  parseCube,
  warp,
  type Cube,
} from "./composition-pixels";
import type { CompositionFrames } from "./composition-render";
import { compositionSourceColor } from "./composition-color";
import { assertCompositionSpace } from "./composition-resources";
import {
  subjectAt,
  subjectBoxesAt,
  subjectSourceTime,
  type SubjectAnalysis,
} from "../../../../packages/shared/media/subject-analysis";
import { timed, timedAsync, type CompositionTiming } from "./composition-profile";
import { compositionKernels, rgbaHasAlpha } from "./composition-kernels";
export type CompositionSubjects = Readonly<Record<string, SubjectAnalysis>>;

type Shot = CompositionDocument["shots"][number];
type Effect = NonNullable<Shot["effects"]>[number];
export function needsCompositionPixels(doc: CompositionDocument) {
  return Boolean(
    doc.graphics.some(g => g.behind || g.tracking) ||
    doc.hits?.some(h => h.reframe || h.flash || h.invert || h.punch || h.shake || h.chroma) ||
    doc.looks ||
    doc.finish.print ||
    doc.finish.bloom ||
    doc.finish.chroma ||
    typeof doc.finish.grain === "object" ||
    typeof doc.finish.vignette === "object" ||
    doc.shots.some(
      s =>
        s.follow ||
        s.effects?.length ||
        s.timeMap ||
        s.offset ||
        s.duration ||
        s.zoom ||
        s.center ||
        s.look ||
        typeof s.transition === "object" ||
        s.transition === "whip" ||
        s.transition === "dither" ||
        s.grade?.curves ||
        s.grade?.splitTone ||
        s.grade?.lutAssetId,
    ),
  );
}
export const transition = (shot: Shot) =>
  typeof shot.transition === "object" ? shot.transition : { kind: shot.transition ?? "cut" };
const effectsFor = (doc: CompositionDocument, shot?: Shot): Effect[] =>
  shot ? [...(shot.look ? (doc.looks?.[shot.look]?.effects ?? []) : []), ...(shot.effects ?? [])] : [];
const effect = <K extends Effect["kind"]>(effects: Effect[], kind: K) =>
  [...effects].reverse().find(e => e.kind === kind) as Extract<Effect, { kind: K }> | undefined;
const energy = (doc: CompositionDocument, t: number) =>
  doc.energy?.find(e => t >= e.start && t < e.end)?.value ?? doc.effectSettings?.energyDefault ?? 1;

/** Integrate an authored trapezoidal speed curve at four samples/output frame.
 * timeMap is an explicit source-seconds map and takes precedence over a ramp. */
export function sourceMap(doc: CompositionDocument, shot: Shot): readonly (readonly [number, number])[] {
  if (shot.timeMap) return shot.timeMap;
  const ramp = effect(effectsFor(doc, shot), "speedRamp"),
    speed = shot.speed ?? 1;
  const duration = shot.duration ?? shot.end - shot.start;
  const samplesPerFrame = doc.effectSettings?.sourceMapSamplesPerFrame ?? 4;
  const padding =
    doc.effectSettings?.sourceMapPadding ??
    doc.shots.reduce((max, s) => Math.max(max, (transition(s).duration ?? 0) / 2 + 1 / doc.fps), 1 / doc.fps);
  // Include both transition handles and one floating-point boundary point.
  // Check before allocating either the integration array or its mapped copy.
  const pointBudget = Math.max(2, Math.ceil((duration + 2 * padding) * doc.fps) * samplesPerFrame + 1);
  if (
    !Number.isFinite(duration) ||
    duration <= 0 ||
    !Number.isFinite(padding) ||
    padding < 0 ||
    !Number.isFinite(doc.fps) ||
    doc.fps <= 0 ||
    !Number.isInteger(samplesPerFrame) ||
    samplesPerFrame < 1 ||
    samplesPerFrame > MAX_SOURCE_MAP_SAMPLES_PER_FRAME ||
    !Number.isSafeInteger(pointBudget) ||
    pointBudget > MAX_SOURCE_MAP_POINTS
  ) {
    throw new Error(
      `sourceMap sampling limit exceeded: ${pointBudget} points; maximum ${MAX_SOURCE_MAP_POINTS} points and ${MAX_SOURCE_MAP_SAMPLES_PER_FRAME} samples per frame`,
    );
  }
  const step = 1 / (doc.fps * samplesPerFrame);
  const points: [number, number][] = [];
  let last = 0,
    sum = 0;
  for (let j = 0; ; j++) {
    const u = -padding + j * step;
    if (u >= duration + padding && points.length >= 2) break;
    let multiplier = 1;
    if (ramp) {
      const uh = ramp.at,
        attack = ramp.attack ?? 0,
        pre = ramp.preHold ?? 0,
        post = ramp.postHold ?? 0,
        release = ramp.release ?? 0;
      if (u >= uh - pre - attack && u < uh - pre)
        multiplier = 1 + (ramp.pre - 1) * smooth((u - uh + pre + attack) / attack);
      else if (u >= uh - pre && u < uh) multiplier = ramp.pre;
      else if (u >= uh && u < uh + post) multiplier = ramp.post;
      else if (u >= uh + post && u < uh + post + release)
        multiplier = ramp.post + (1 - ramp.post) * smooth((u - uh - post) / release);
    }
    const v = multiplier * speed;
    if (j) sum += (last + v) * 0.5 * step;
    points.push([u, sum]);
    last = v;
  }
  const zero = interpolate(points, 0);
  return points.map(([u, s]) => [u, Math.max(0, shot.srcIn + s - zero)] as const);
}
type Event = {
  time: number;
  amount: number;
  decay: number;
  lead: number;
  duration?: number;
  invert?: number;
  frames?: number;
  leadFlash?: number[];
  priority: number;
};
export function flashEvents(doc: CompositionDocument): Event[] {
  const events: Event[] = [];
  for (const h of doc.hits ?? []) {
    if (h.invert)
      events.push({
        time: h.time,
        amount: 0,
        decay: 1 / doc.fps,
        lead: 0,
        invert: h.invert.amount,
        frames: h.invert.frames ?? 1,
        leadFlash: h.invert.leadFlash,
        priority: h.priority ?? 0,
      });
    else if (h.flash)
      events.push({
        time: h.time,
        amount: h.flash.amount,
        decay: h.flash.decay ?? 1 / doc.fps,
        lead: h.flash.leadFrames ?? 0,
        duration: h.flash.duration,
        priority: h.priority ?? 0,
      });
  }
  for (const shot of doc.shots) {
    const tr = transition(shot);
    if (tr.kind === "flash" && tr.flash)
      events.push({
        time: shot.start - (shot.offset ?? 0),
        amount: tr.flash.amount,
        decay: tr.flash.decay ?? 1 / doc.fps,
        lead: tr.flash.leadFrames ?? 0,
        duration: tr.flash.duration,
        priority: tr.priority ?? 0,
      });
  }
  const accepted: Event[] = [];
  for (const ev of events.sort((a, b) => a.priority - b.priority || a.time - b.time)) {
    if (accepted.some(a => Math.abs(a.time - ev.time) < (doc.effectSettings?.flashSpacing ?? 0))) continue;
    // Count every possible 1s sliding window that would contain the new event.
    const times = [...accepted.map(a => a.time), ev.time].sort((a, b) => a - b);
    const max = doc.effectSettings?.flashMaxPerWindow;
    if (
      max &&
      times.some(
        (a, i) =>
          i + max < times.length &&
          times[i + max] - a < (doc.effectSettings?.flashWindow ?? 1) &&
          a <= ev.time &&
          times[i + max] >= ev.time,
      )
    )
      continue;
    accepted.push(ev);
  }
  return accepted.sort((a, b) => a.time - b.time);
}
export function flashAt(events: Event[], time: number, fps: number) {
  let flash = 0,
    invert = 0;
  for (const ev of events) {
    const d = Math.round(time * fps) - Math.round(ev.time * fps);
    if (ev.invert != null) {
      if (d >= 0 && d < (ev.frames ?? 1)) invert = Math.max(invert, ev.invert);
      const lead = ev.leadFlash ?? [];
      if (d < 0 && d >= -lead.length) flash = Math.max(flash, lead[d + lead.length] * ev.invert);
    } else if (d >= -ev.lead && d <= 0) flash = Math.max(flash, (ev.amount * (d + ev.lead + 1)) / (ev.lead + 1));
    else if (d > 0 && d <= Math.ceil((ev.duration ?? ev.decay * 10) * fps))
      flash = Math.max(flash, ev.amount * Math.exp(-(d / fps) / ev.decay));
  }
  return { flash, invert };
}
export function compositionCamera(
  doc: CompositionDocument,
  shot: Shot,
  t: number,
  scale: number,
  analysis?: SubjectAnalysis,
  sourceSeconds?: number,
) {
  const global = t + (doc.timeOffset ?? 0),
    u = global - (shot.start - (shot.offset ?? 0) + (doc.timeOffset ?? 0)),
    duration = shot.duration ?? shot.end - shot.start,
    es = effectsFor(doc, shot);
  let zoom = shot.zoom ?? 1,
    tx = 0,
    ty = 0,
    rotation = 0;
  let cx = shot.center?.[0] ?? 0.5,
    cy = shot.center?.[1] ?? 0.5;
  const mapped = sourceSeconds ?? interpolate(sourceMap(doc, shot), u),
    sourceTime = analysis ? subjectSourceTime(analysis, mapped) : mapped;
  const moveTo = (
    target:
      NonNullable<Shot["follow"]> | NonNullable<NonNullable<CompositionDocument["hits"]>[number]["punch"]>["target"],
    strength: number,
    offset: readonly number[] = [0, 0],
    smoothing = 0,
  ) => {
    if (!analysis || !target) return;
    const times = smoothing > 0 ? [-1, -0.5, 0, 0.5, 1].map(v => sourceTime + (v * smoothing) / 2) : [sourceTime];
    // Missing centre sample means no target: do not drag a vanished face back.
    if (!subjectAt(analysis, sourceTime, target)) return;
    const found = times.map(time => subjectAt(analysis, time, target)).filter(x => x !== undefined);
    const x = found.reduce((sum, b) => sum + b.box[0] + b.box[2] / 2, 0) / found.length + offset[0];
    const y = found.reduce((sum, b) => sum + b.box[1] + b.box[3] / 2, 0) / found.length + offset[1];
    cx += (x - cx) * strength;
    cy += (y - cy) * strength;
  };
  if (shot.follow) moveTo(shot.follow, shot.follow.strength, shot.follow.offset, shot.follow.smoothingSeconds);
  const reframes = (doc.hits ?? []).filter(
    h => h.reframe && h.time >= shot.start - (shot.offset ?? 0) && h.time <= t && h.time < shot.end,
  );
  const reframe = reframes.at(-1)?.reframe;
  if (reframe) {
    zoom *= reframe.zoom;
    if (reframe.center) {
      cx = reframe.center[0];
      cy = reframe.center[1];
    }
    moveTo(reframe.target, reframe.strength ?? 1);
  }
  const push = effect(es, "push");
  if (push)
    zoom *=
      1 +
      push.amount *
        (push.direction === "out"
          ? 1 - smooth(u / Math.max(duration, push.minimumDuration ?? 1 / doc.fps))
          : smooth(u / Math.max(duration, push.minimumDuration ?? 1 / doc.fps)));
  else if (shot.push) zoom *= 1 + shot.push * clamp(u / Math.max(1 / doc.fps, duration - 1 / doc.fps));
  const e = energy(doc, t);
  for (const h of doc.hits ?? []) {
    const dt = global - (h.time + (doc.timeOffset ?? 0));
    if (dt < 0) continue;
    const punch = h.punch;
    if (punch && dt < (punch.duration ?? punch.decay * 10)) {
      zoom *= 1 + (punch.amount + (punch.energyAmount ?? 0) * e) * Math.exp(-dt / punch.decay);
      moveTo(punch.target, Math.exp(-dt / punch.decay));
    }
    const shake = h.shake;
    if (shake && dt < (shake.duration ?? shake.decay * 10)) {
      const amp = shake.amplitude * Math.exp(-dt / shake.decay),
        frequencies = shake.frequencies ?? [1, 1, 1],
        seeds = shake.seeds ?? [0, 1, 2];
      tx += amp * noise(global * frequencies[0], seeds[0]);
      ty += amp * noise(global * frequencies[1], seeds[1]);
      rotation += (shake.rotation ?? 0) * Math.exp(-dt / shake.decay) * noise(global * frequencies[2], seeds[2]);
    }
  }
  const shake = effect(es, "shake");
  if (shake) {
    const seed = shake.seed ?? doc.seed ?? 0,
      seeds = shake.seeds ?? [seed, seed + 1, seed + 2];
    tx += shake.amplitude * noise(global * shake.frequency, seeds[0]);
    ty +=
      shake.amplitude *
      (shake.yAmplitudeRatio ?? 1) *
      noise(global * shake.frequency * (shake.yFrequencyRatio ?? 1), seeds[1]);
    rotation += (shake.rotation ?? 0) * noise(global * shake.frequency, seeds[2]);
  }
  tx *= scale;
  ty *= scale;
  // Compensate overscan for displacement and rotation.
  zoom *= 1 + ((Math.abs(tx) + Math.abs(ty)) / (doc.width * scale)) * 2 + Math.abs((rotation * Math.PI) / 180) * 0.9;
  return { zoom, cx, cy, tx, ty, rotation };
}

/** Forward transform is the exact inverse of warp(), including cover, clamp,
 * rotation and shake. Coordinates are output pixels, unclipped for authors. */
export function compositionTrackingFrame(
  doc: CompositionDocument,
  t: number,
  subjects: CompositionSubjects = {},
  width = doc.width,
  height = doc.height,
  maps = doc.shots.map(s => sourceMap(doc, s)),
) {
  const index = doc.shots.findIndex(
      s => t >= Math.round(s.start * doc.fps) / doc.fps && t < Math.round(s.end * doc.fps) / doc.fps,
    ),
    shot = doc.shots[index];
  if (!shot) return { time: t, songTime: t + (doc.timeOffset ?? 0), width, height, boxes: [] };
  const a = shot.subjectAnalysis ? subjects[shot.subjectAnalysis.nodeId] : undefined,
    mapped = interpolate(maps[index], t - shot.start + (shot.offset ?? 0)),
    sourceSeconds = a ? subjectSourceTime(a, mapped) : mapped;
  const cam = compositionCamera(doc, shot, t, width / doc.width, a, sourceSeconds);
  let activeTransition: { kind: string; progress: number; offsetPixels: number } | undefined;
  for (const j of [index + 1, index]) {
    if (j < 1 || j >= doc.shots.length) continue;
    const next = doc.shots[j],
      previous = doc.shots[j - 1],
      tr = transition(next),
      length = tr.duration ?? 0;
    if (!length || !["whip", "dither"].includes(tr.kind) || Math.abs(previous.end - next.start) > 1 / doc.fps) continue;
    const p = (t - (next.start - (next.offset ?? 0)) + length / 2) / length;
    if (p < 0 || p >= 1) continue;
    let offsetPixels = 0;
    if (tr.kind === "whip") {
      const direction = tr.direction === "left" ? -1 : 1,
        x = smooth(p) * width;
      offsetPixels = index === j - 1 ? -direction * x : direction * (width - x);
      cam.tx += offsetPixels;
    }
    activeTransition = { kind: tr.kind, progress: p, offsetPixels };
    break;
  }
  if (!a)
    return {
      time: t,
      songTime: t + (doc.timeOffset ?? 0),
      width,
      height,
      shotId: shot.id ?? String(index),
      shotTime: t - shot.start + (shot.offset ?? 0),
      sourceSeconds,
      camera: cam,
      boxes: [],
    };
  const scale = Math.max(width / a.width, height / a.height) * cam.zoom,
    angle = (cam.rotation * Math.PI) / 180,
    c = Math.cos(angle),
    s = Math.sin(angle);
  const hx = (0.5 * width) / (scale * a.width),
    hy = (0.5 * height) / (scale * a.height),
    cx = clamp(cam.cx, Math.min(0.5, hx), Math.max(0.5, 1 - hx)) * a.width,
    cy = clamp(cam.cy, Math.min(0.5, hy), Math.max(0.5, 1 - hy)) * a.height;
  const boxes = subjectBoxesAt(a, sourceSeconds, shot.follow?.maxGapSeconds).map(b => {
    const [x, y, w, h] = b.box,
      points = [
        [x, y],
        [x + w, y],
        [x, y + h],
        [x + w, y + h],
      ].map(([xx, yy]) => {
        const dx = (xx * a.width - cx) * scale,
          dy = (yy * a.height - cy) * scale;
        return [width / 2 + cam.tx + c * dx - s * dy, height / 2 + cam.ty + s * dx + c * dy];
      });
    const x0 = Math.min(...points.map(p => p[0])),
      y0 = Math.min(...points.map(p => p[1]));
    return {
      ...b,
      sourceBox: b.box,
      box: [x0, y0, Math.max(...points.map(p => p[0])) - x0, Math.max(...points.map(p => p[1])) - y0],
    };
  });
  return {
    time: t,
    songTime: t + (doc.timeOffset ?? 0),
    width,
    height,
    shotId: shot.id ?? String(index),
    shotTime: t - shot.start + (shot.offset ?? 0),
    sourceSeconds,
    camera: cam,
    transition: activeTransition,
    boxes,
  };
}

type Reader = {
  file: string;
  handle: FileHandle;
  width: number;
  height: number;
  fps: number;
  first: number;
  count: number;
  cachedIndex?: number;
  cached?: Buffer;
};
export async function renderCompositionPixels(options: {
  doc: CompositionDocument;
  assets: Readonly<Record<string, string>>;
  graphics: ReadonlyArray<CompositionFrames | undefined>;
  dir: string;
  out: string;
  width: number;
  height: number;
  fps: number;
  frames: number;
  startTime?: number;
  signal?: AbortSignal;
  onProgress?: (frame: number) => void;
  writeFrame?: (frame: Buffer) => Promise<void>;
  subjects?: CompositionSubjects;
  profile?: CompositionTiming;
  clock?: { start: number; offset: number };
}) {
  const { doc, width, height, fps, frames, signal } = options,
    scale = width / doc.width;
  if (!options.writeFrame) await assertCompositionSpace(options.dir, width * height * 3 * frames);
  const pixel = new PixelContext(width, height, scale),
    maps = doc.shots.map(s => sourceMap(doc, s)),
    readers = new Map<number, Reader>(),
    cubes = new Map<string, Cube>();
  const events = flashEvents(doc),
    output = options.writeFrame ? undefined : await fs.open(options.out, "wx");
  const graphicHandles = new Map<number, FileHandle>(),
    graphicLast = new Map<number, Buffer>();
  const graphicFrame = async (i: number, t: number) => {
    const graphic = doc.graphics[i],
      sequence = options.graphics[i];
    if (!sequence) throw Error(`代码图形帧未解析：${i}`);
    const n = Math.max(
      0,
      Math.floor(
        (t - Math.round(graphic.start * doc.fps) / doc.fps - (sequence.timeOffset ?? 0)) * (sequence.fps ?? doc.fps) +
          1e-6,
      ),
    );
    if (sequence.stream) {
      const raw = sequence.stream,
        data = await raw.readFrame(n);
      if (data.length !== raw.width * raw.height * 4) throw Error("图形源帧不完整");
      return raw.width === width && raw.height === height
        ? data
        : sharp(data, { raw: { width: raw.width, height: raw.height, channels: 4 } })
            .resize(width, height)
            .raw()
            .toBuffer();
    }
    if (sequence.raw) {
      let handle = graphicHandles.get(i);
      if (!handle) {
        handle = await fs.open(sequence.raw.file, "r");
        graphicHandles.set(i, handle);
      }
      const raw = sequence.raw,
        size = raw.width * raw.height * 4,
        count = Math.floor((await handle.stat()).size / size);
      if (!count) throw Error("图形序列没有可读取的帧");
      const data = Buffer.allocUnsafe(size);
      if ((await handle.read(data, 0, size, Math.min(n, count - 1) * size)).bytesRead !== size)
        throw Error("图形源帧不完整");
      return raw.width === width && raw.height === height
        ? data
        : sharp(data, { raw: { width: raw.width, height: raw.height, channels: 4 } })
            .resize(width, height)
            .raw()
            .toBuffer();
    }
    const file = path.join(sequence.dir, `${String(n + (sequence.startFrame ?? 0)).padStart(5, "0")}.png`);
    const png = await fs.readFile(file).catch(error => {
      if (error.code === "ENOENT") return undefined;
      throw error;
    });
    if (png) {
      const rgba = await sharp(png).ensureAlpha().resize(width, height).raw().toBuffer();
      graphicLast.set(i, rgba);
      return rgba;
    }
    const rgba = graphicLast.get(i);
    if (!rgba) throw Error("图形序列没有可读取的帧");
    return rgba;
  };
  let wantMatte = false,
    renderMattePixels = false;
  const layerMattes = new Map<number, Buffer>(),
    matteCache = new Map<string, { data: Buffer; width: number; height: number }>();
  const loadReader = async (index: number) => {
    let reader = readers.get(index);
    if (reader) return reader;
    const shot = doc.shots[index],
      file = options.assets[shot.assetId];
    const probe = JSON.parse(
      await runMedia(
        "ffprobe",
        [
          "-v",
          "error",
          "-select_streams",
          "v:0",
          "-show_entries",
          "stream=width,height,avg_frame_rate,r_frame_rate,nb_frames,duration,color_space,color_transfer,color_primaries,color_range:format=duration",
          "-of",
          "json",
          file,
        ],
        { signal },
      ),
    );
    const meta = probe.streams?.[0];
    if (!meta?.width || !meta.height) throw Error(`合成素材没有视频：${shot.assetId}`);
    const rate = String(meta.avg_frame_rate === "0/0" ? meta.r_frame_rate : meta.avg_frame_rate)
        .split("/")
        .map(Number),
      sourceFps = rate[0] / (rate[1] || 1);
    if (!Number.isFinite(sourceFps) || sourceFps <= 0) throw Error(`合成素材帧率无效：${shot.assetId}`);
    const sourceFrames = Math.max(
      1,
      Number(meta.nb_frames) || Math.round(Number(meta.duration ?? probe.format?.duration) * sourceFps) || 1,
    );
    // Include the full authored map, including reverse/hold segments and
    // transition handles, rather than assuming source time is monotonic.
    let minimum = Infinity,
      maximum = -Infinity;
    const handle = doc.shots.reduce((m, s) => Math.max(m, (transition(s).duration ?? 0) / 2), 0) + 1 / fps;
    const from = (options.startTime ?? 0) - handle - shot.start + (shot.offset ?? 0),
      to = (options.startTime ?? 0) + frames / fps + handle - shot.start + (shot.offset ?? 0);
    const needed = [
      interpolate(maps[index], from),
      interpolate(maps[index], to),
      ...maps[index].filter(([u]) => u >= from && u <= to).map(([, s]) => s),
    ];
    for (const s of needed) {
      minimum = Math.min(minimum, s);
      maximum = Math.max(maximum, s);
    }
    const first = Math.max(0, Math.min(sourceFrames - 1, Math.floor(minimum * sourceFps + 1e-4)));
    const last = Math.max(first, Math.min(sourceFrames - 1, Math.ceil(maximum * sourceFps + 1e-4)));
    const raw = path.join(options.dir, `source-${index}.rgb`);
    await assertCompositionSpace(options.dir, (last - first + 1) * meta.width * meta.height * 3);
    await timedAsync(options.profile, "source.decode", () =>
      runMedia(
        "ffmpeg",
        [
          "-v",
          "error",
          "-nostdin",
          "-n",
          "-threads",
          "1",
          "-filter_threads",
          "1",
          "-protocol_whitelist",
          "file,pipe",
          "-ss",
          String(first / sourceFps),
          "-i",
          file,
          "-map",
          "0:v:0",
          "-an",
          "-frames:v",
          String(last - first + 1),
          "-vf",
          `${compositionSourceColor(meta)},scale=in_color_matrix=bt709:in_range=tv:flags=bicubic,format=rgb24`,
          "-fps_mode",
          "passthrough",
          "-pix_fmt",
          "rgb24",
          "-f",
          "rawvideo",
          raw,
        ],
        { signal, timeoutMs: 0 },
      ),
    );
    const count = (await fs.stat(raw)).size / (meta.width * meta.height * 3);
    if (!Number.isSafeInteger(count) || count < 1) throw Error(`合成素材没有可解码帧：${shot.assetId}`);
    reader = {
      file: raw,
      handle: await fs.open(raw, "r"),
      width: meta.width,
      height: meta.height,
      fps: sourceFps,
      first,
      count,
    };
    readers.set(index, reader);
    return reader;
  };
  const layer = async (index: number, t: number, extraTx = 0, replicate = false) => {
    const shot = doc.shots[index],
      reader = await loadReader(index),
      u = t + (doc.timeOffset ?? 0) - (shot.start - (shot.offset ?? 0) + (doc.timeOffset ?? 0));
    const frame = clamp(
      Math.floor(interpolate(maps[index], u) * reader.fps + 1e-4) - reader.first,
      0,
      reader.count - 1,
    );
    if (reader.cachedIndex !== frame) {
      reader.cached = Buffer.allocUnsafe(reader.width * reader.height * 3);
      const result = await reader.handle.read(reader.cached, 0, reader.cached.length, frame * reader.cached.length);
      if (result.bytesRead !== reader.cached.length) throw Error("合成源帧不完整");
      reader.cachedIndex = frame;
    }
    const analysis = shot.subjectAnalysis ? options.subjects?.[shot.subjectAnalysis.nodeId] : undefined;
    const sourceSeconds = (reader.first + frame) / reader.fps;
    const cam = compositionCamera(doc, shot, t, scale, analysis, sourceSeconds);
    cam.tx += extraTx;
    layerMattes.delete(index);
    const matteStarted = performance.now();
    if (wantMatte) {
      if (!analysis) throw Error(`behind requires subjectAnalysis for shot ${shot.id ?? index}`);
      const sample = analysis.samples.reduce<SubjectAnalysis["samples"][number] | undefined>(
        (best, s) => (!best || Math.abs(s.seconds - sourceSeconds) < Math.abs(best.seconds - sourceSeconds) ? s : best),
        undefined,
      );
      if (!sample?.matte || Math.abs(sample.seconds - sourceSeconds) > 1 / analysis.sampleFps + 1e-6)
        throw Error(
          `Missing person matte at source ${sourceSeconds} (${shot.id ?? index}); analyze this range with matte:true`,
        );
      const key = `${shot.subjectAnalysis!.nodeId}:${sample.seconds}`;
      let decoded = matteCache.get(key);
      if (!decoded) {
        const bytes = Buffer.from(sample.matte.png, "base64");
        if (!bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])))
          throw Error("Person matte must contain PNG pixels");
        const { data, info } = await sharp(bytes, { limitInputPixels: 512 * 512 })
          .removeAlpha()
          .toColourspace("srgb")
          .raw()
          .toBuffer({ resolveWithObject: true });
        if (info.width !== sample.matte.width || info.height !== sample.matte.height)
          throw Error("Person matte dimensions do not match analysis");
        decoded = { data, width: info.width, height: info.height };
        matteCache.set(key, decoded);
        if (matteCache.size > 4) matteCache.delete(matteCache.keys().next().value!);
      }
      const next = doc.shots[index + 1];
      if (renderMattePixels || (next && next.start > shot.end))
        layerMattes.set(index, warp(decoded.data, decoded.width, decoded.height, width, height, cam, false, true));
    }
    if (wantMatte) options.profile?.("subject.matte", performance.now() - matteStarted);
    const baseGrade = shot.look ? doc.looks?.[shot.look]?.grade : undefined;
    const grade = {
      ...baseGrade,
      ...shot.grade,
      ...(baseGrade?.curves || shot.grade?.curves ? { curves: { ...baseGrade?.curves, ...shot.grade?.curves } } : {}),
    };
    let cube: Cube | undefined;
    if (grade.lutAssetId) {
      cube = cubes.get(grade.lutAssetId);
      if (!cube) {
        const file = options.assets[grade.lutAssetId];
        if (!file || path.extname(file).toLowerCase() !== ".cube") throw Error("LUT 只能引用项目 .cube 素材");
        cube = parseCube(await fs.readFile(file, "utf8"));
        cubes.set(grade.lutAssetId, cube);
      }
    }
    const warped = timed(options.profile, "pixels.warp", () => warpFrame(reader, cam, replicate));
    return timed(options.profile, "pixels.grade", () => gradePixels(warped, grade, cube));
  };
  // Kept outside the frame loop to avoid closures over multi-megabyte buffers.
  const warpFrame = (
    reader: Reader,
    cam: Parameters<typeof import("./composition-pixels").warp>[5],
    replicate: boolean,
  ) => warp(reader.cached!, reader.width, reader.height, width, height, cam, replicate);
  try {
    let current = 0;
    for (let f = 0; f < frames; f++) {
      signal?.throwIfAborted();
      const t = (options.clock?.start ?? options.startTime ?? 0) + ((options.clock?.offset ?? 0) + f) / fps,
        documentFrame = Math.round(t * doc.fps);
      while (current + 1 < doc.shots.length && Math.round(doc.shots[current + 1].start * doc.fps) <= documentFrame)
        current++;
      const shot = doc.shots[current],
        active =
          shot && documentFrame >= Math.round(shot.start * doc.fps) && documentFrame < Math.round(shot.end * doc.fps),
        es = effectsFor(doc, active ? shot : undefined);
      const graphicStarted = performance.now();
      // Independent surfaces retain serial glyph history. Load ahead of the
      // footage so transparent behind planes can avoid an unused full-size warp.
      const activeGraphics = await Promise.all(
        doc.graphics.flatMap((graphic, i) =>
          documentFrame >= Math.round(graphic.start * doc.fps) && documentFrame < Math.round(graphic.end * doc.fps)
            ? [
                (async () => {
                  const rgba = await graphicFrame(i, t);
                  return { i, graphic, rgba, hasAlpha: rgbaHasAlpha(rgba) };
                })(),
              ]
            : [],
        ),
      );
      options.profile?.("graphics.read", performance.now() - graphicStarted);
      let img: Buffer | undefined, matte: Buffer | undefined;
      wantMatte = doc.graphics.some(g => g.behind && t >= g.start && t < g.end);
      // Still validate and decode the required analysis/matte above. This skips
      // only its unused output warp, preserving missing/corrupt-matte errors.
      renderMattePixels = wantMatte && activeGraphics.some(g => g.graphic.behind && g.hasAlpha);
      // Transitions are centred on the authored cut, with outgoing/incoming
      // source handles. They never shorten the document or move song cut points.
      for (const j of [current + 1, current]) {
        if (j < 1 || j >= doc.shots.length) continue;
        const next = doc.shots[j],
          previous = doc.shots[j - 1],
          tr = transition(next);
        const length = tr.duration ?? 0;
        if (!length || (tr.kind !== "whip" && tr.kind !== "dither") || Math.abs(previous.end - next.start) > 1 / fps)
          continue;
        const cut = next.start - (next.offset ?? 0) + (doc.timeOffset ?? 0),
          p = (t + (doc.timeOffset ?? 0) - cut + length / 2) / length;
        if (p < 0 || p >= 1) continue;
        if (tr.kind === "whip") {
          const direction = tr.direction === "left" ? -1 : 1,
            x = smooth(p) * width;
          const a = await layer(j - 1, t, -direction * x, true),
            b = await layer(j, t, direction * (width - x), true);
          img = pixel.whip(a, b, p, direction, tr.blur ?? 0, doc.fps, length, tr.maxBlur);
          if (renderMattePixels)
            matte = pixel.whip(
              layerMattes.get(j - 1)!,
              layerMattes.get(j)!,
              p,
              direction,
              tr.blur ?? 0,
              doc.fps,
              length,
              tr.maxBlur,
            );
        } else {
          img = pixel.dither(await layer(j - 1, t), await layer(j, t), p, tr.bitmap, tr.ditherCell);
          if (renderMattePixels)
            matte = pixel.dither(layerMattes.get(j - 1)!, layerMattes.get(j)!, p, undefined, tr.ditherCell);
        }
        break;
      }
      if (!img) {
        img = active ? await layer(current, t) : Buffer.alloc(width * height * 3);
        matte = layerMattes.get(current);
      }
      const bloom = effect(es, "bloom") ?? doc.finish.bloom;
      if (bloom) {
        const input = img;
        img = await timedAsync(options.profile, "pixels.bloom", () =>
          pixel.bloom(input, bloom.amount, bloom.sigma, bloom.threshold),
        );
      }
      const print = effect(es, "print") ?? doc.finish.print;
      if (print) {
        const preset =
          print.preset && doc.printPresets && Object.hasOwn(doc.printPresets, print.preset)
            ? doc.printPresets[print.preset]
            : undefined;
        if (print.preset && !preset)
          throw Error(
            `Undefined print preset: ${print.preset}; supply printPresets or resolve it with the originating style Skill`,
          );
        const input = img;
        img = timed(options.profile, "pixels.print", () =>
          pixel.print(input, { ...preset, ...print, preset: undefined }),
        );
      }
      for (const { graphic, rgba, hasAlpha } of activeGraphics) {
        if (!hasAlpha) continue;
        const compositeStarted = performance.now();
        let occlusion = graphic.behind ? matte : undefined;
        if (occlusion && graphic.behindOptions?.coverageLimit !== undefined) {
          let sum = 0;
          for (let p = 0; p < occlusion.length; p += 3) sum += occlusion[p];
          if (sum / (width * height * 255) > graphic.behindOptions.coverageLimit) occlusion = undefined;
        }
        if (occlusion && (graphic.behindOptions?.featherPixels ?? 0) > 0) {
          const sigma = graphic.behindOptions!.featherPixels! * scale;
          if (sigma >= 0.3)
            occlusion = await sharp(occlusion, { raw: { width, height, channels: 3 } })
              .blur(sigma)
              .raw()
              .toBuffer();
        }
        const native = compositionKernels(img.length);
        if (native) img = native.run(5, [img, rgba, occlusion ?? Buffer.alloc(0)], []);
        else
          for (let p = 0, r = 0; p < img.length; p += 3, r += 4) {
            const alpha = (rgba[r + 3] / 255) * (occlusion ? 1 - occlusion[p] / 255 : 1);
            for (let c = 0; c < 3; c++) img[p + c] = Math.round(img[p + c] * (1 - alpha) + rgba[r + c] * alpha);
          }
        options.profile?.("graphics.composite", performance.now() - compositeStarted);
      }
      const ch = effect(es, "chroma") ?? doc.finish.chroma;
      let chroma = ch?.shift ?? 0;
      for (const hit of doc.hits ?? []) {
        const c = hit.chroma;
        if (!c) continue;
        const dt = t + (doc.timeOffset ?? 0) - (hit.time + (doc.timeOffset ?? 0)),
          decay = c.decay ?? 1 / doc.fps;
        if (dt < (c.delayFrames ?? 0) / doc.fps || dt >= (c.duration ?? decay * 10)) continue;
        const amp = c.amount + (c.energyAmount ?? 0) * energy(doc, t);
        chroma = Math.max(chroma, amp * Math.exp(-(dt - Math.ceil(c.delayFrames ?? 0) / doc.fps) / decay));
      }
      for (const j of [current, current + 1]) {
        const s = doc.shots[j];
        if (!s) continue;
        const tr = transition(s),
          length = tr.duration ?? 0;
        if (length && (tr.kind === "whip" || tr.kind === "dither")) {
          const p =
            (t + (doc.timeOffset ?? 0) - (s.start - (s.offset ?? 0) + (doc.timeOffset ?? 0)) + length / 2) / length;
          if (p >= 0 && p < 1) chroma = Math.max(chroma, (tr.chroma ?? 0) * (1 - Math.abs(2 * p - 1)));
        }
      }
      if (chroma > (doc.effectSettings?.chromaMinimum ?? 0)) {
        const input = img;
        img = timed(options.profile, "pixels.chroma", () =>
          pixel.split(
            input,
            chroma * scale,
            ch?.scale ?? (chroma / doc.width) * (doc.effectSettings?.chromaScale ?? 0),
            (ch?.dy ?? chroma * (doc.effectSettings?.chromaY ?? 0)) * scale,
          ),
        );
      }
      const gr = effect(es, "grain") ?? doc.finish.grain,
        vi = effect(es, "vignette") ?? doc.finish.vignette;
      const grain = typeof gr === "number" ? { amount: gr } : gr;
      const finishStarted = performance.now();
      img = await pixel.finish(img, {
        time: t + (doc.timeOffset ?? 0),
        grain: grain
          ? {
              ...grain,
              refreshHz: grain.refreshHz ?? doc.fps,
              amount:
                grain.amount *
                (grain.energyMultiplier
                  ? grain.energyMultiplier.offset + grain.energyMultiplier.scale * energy(doc, t)
                  : 1),
            }
          : undefined,
        vignette: typeof vi === "object" ? vi : undefined,
        flashAppearance: doc.effectSettings?.flashAppearance,
        ...flashAt(events, t, doc.fps),
      });
      options.profile?.("pixels.finish", performance.now() - finishStarted);
      if (options.writeFrame) await options.writeFrame(img);
      else await output!.writeFile(img);
      options.onProgress?.(f + 1);
      // Only active transition handles survive; generated temporary files are
      // private to this render and cannot be user assets.
      for (const [i, reader] of readers)
        if (doc.shots[i].end + 0.5 < t) {
          await reader.handle.close();
          await fs.rm(reader.file);
          readers.delete(i);
        }
    }
  } finally {
    await output?.close();
    await Promise.all(
      [...readers.values()].map(async r => {
        await r.handle.close();
        await fs.rm(r.file, { force: true });
      }),
    );
    await Promise.all([...graphicHandles.values()].map(h => h.close()));
  }
}
