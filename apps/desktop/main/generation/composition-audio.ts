import { syncFile } from "../app/durable-fs";
import path from "node:path";
import fs from "node:fs/promises";
import { randomUUID } from "node:crypto";
import type { CompositionDocument } from "../../../../packages/shared/media/composition/document";
import { compositionDuration } from "../../../../packages/shared/media/composition/document";
import { runMedia } from "../media/media";
import { contentHash, fileHash } from "./composition-contract";
import { assertCompositionSpace } from "./composition-resources";
import { compositionCache } from "./composition-cache";

export function compositionAudioMix(doc: CompositionDocument, assets: Readonly<Record<string, string>>) {
  const duration = Math.round(compositionDuration(doc) * doc.fps) / doc.fps,
    args: string[] = [],
    filters = [`anullsrc=r=48000:cl=stereo:d=${duration}[silence]`],
    labels = ["[silence]"];
  doc.audio.forEach((a, i) => {
    const length = Math.min(
      duration - a.start,
      (a.end ?? duration) - a.start,
      a.srcOut === undefined ? Infinity : a.srcOut - (a.srcIn ?? 0),
    );
    if (length <= 0) return;
    args.push(
      "-protocol_whitelist",
      "file,pipe",
      "-ss",
      String(a.srcIn ?? 0),
      "-t",
      String(length),
      "-i",
      assets[a.assetId],
    );
    const chain = [
      `[${labels.length - 1}:a:0]asetpts=PTS-STARTPTS`,
      "aresample=48000",
      "aformat=channel_layouts=stereo",
      `atrim=duration=${length}`,
      `volume=${a.gain ?? 1}`,
    ];
    if (a.fadeIn) chain.push(`afade=t=in:st=0:d=${a.fadeIn}`);
    if (a.fadeOut) chain.push(`afade=t=out:st=${Math.max(0, length - a.fadeOut)}:d=${a.fadeOut}`);
    chain.push(`adelay=${Math.round(a.start * 48000)}S:all=1`);
    filters.push(`${chain.join(",")}[a${i}]`);
    labels.push(`[a${i}]`);
  });
  filters.push(
    `${labels.join("")}amix=inputs=${labels.length}:duration=longest:normalize=0,atrim=duration=${duration},aresample=48000[mix]`,
  );
  return { args, filterGraph: filters.join(";"), duration };
}
export async function measureCompositionAudio(
  file: string,
  signal?: AbortSignal,
  target = { lufs: -24, truePeak: 0, lra: 50 },
) {
  let stderr = "";
  await runMedia(
    "ffmpeg",
    [
      "-hide_banner",
      "-nostdin",
      "-i",
      file,
      "-vn",
      "-af",
      `loudnorm=I=${target.lufs}:TP=${target.truePeak}:LRA=${target.lra}:print_format=json`,
      "-f",
      "null",
      "-",
    ],
    {
      signal,
      timeoutMs: 0,
      onStderr: b => {
        stderr = (stderr + b.toString()).slice(-10000);
      },
    },
  );
  const raw = JSON.parse(stderr.match(/\{\s*"input_i"[\s\S]*?\}/)?.[0] ?? "{}");
  const finite = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : null);
  return {
    lufs: finite(raw.input_i),
    truePeak: finite(raw.input_tp),
    lra: finite(raw.input_lra),
    threshold: finite(raw.input_thresh),
    offset: finite(raw.target_offset),
  };
}
/** A full-film PCM master is shared by every preview interval, never measured per crop. */
export async function prepareCompositionAudio(
  doc: CompositionDocument,
  assets: Readonly<Record<string, string>>,
  dir: string,
  cacheDir?: string,
  signal?: AbortSignal,
  assetHashes?: unknown,
  cacheMaxBytes?: number,
) {
  const mastering =
    doc.finish.audioMastering ??
    (doc.finish.loudness ? { mode: "normalize" as const, ...doc.finish.loudness } : { mode: "preserve" as const });
  const mix = compositionAudioMix(doc, assets),
    key = contentHash({
      audio: doc.audio,
      duration: mix.duration,
      mastering,
      assetHashes,
      version: 4,
    });
  const cache = cacheDir ? path.join(cacheDir, "audio", key) : undefined;
  if (cache) {
    try {
      const receipt = JSON.parse(await fs.readFile(cache + ".json", "utf8"));
      const privateMaster = path.join(dir, "cached-master.wav");
      // A private hard link survives LRU eviction by a concurrent render; fall back to copy across Windows drives/exFAT.
      try {
        await fs.link(cache + ".wav", privateMaster);
      } catch (linkError) {
        const code = (linkError as NodeJS.ErrnoException).code;
        if (code === "EXDEV" || code === "EPERM" || code === "ENOTSUP") {
          await fs.copyFile(cache + ".wav", privateMaster);
        } else {
          throw linkError;
        }
      }
      if ((await fileHash(privateMaster)) !== receipt.masterSha256)
        throw Error("音频母带缓存校验失败；使用 cacheMode=bypass 重新渲染，未覆盖缓存");
      await compositionCache(cacheDir!).touch(path.relative(cacheDir!, cache));
      return { ...receipt, file: privateMaster, cacheHit: true };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  const pcmBytes = Math.ceil(mix.duration * 48000) * 2 * 4 + 4096;
  await assertCompositionSpace(
    dir,
    pcmBytes * (mastering.mode === "normalize" || ("limiter" in mastering && mastering.limiter) ? 2 : 1),
  );
  if (cacheDir) await assertCompositionSpace(cacheDir, pcmBytes);
  const bed = path.join(dir, "mix.wav");
  await runMedia(
    "ffmpeg",
    [
      "-v",
      "error",
      "-nostdin",
      "-n",
      ...mix.args,
      "-filter_complex",
      mix.filterGraph,
      "-map",
      "[mix]",
      "-c:a",
      "pcm_f32le",
      bed,
    ],
    { signal, timeoutMs: 0 },
  );
  const target = {
      // Measurement-only target does not change preserve-mode audio. Explicit
      // normalize requests must supply delivery targets in the shared schema.
      lufs: mastering.lufs ?? -24,
      truePeak: mastering.truePeak ?? 0,
      lra: "lra" in mastering ? (mastering.lra ?? 50) : 50,
    },
    measurement = await measureCompositionAudio(bed, signal, target);
  let parameters: string | undefined;
  if (mastering.mode === "normalize" && measurement.lufs !== null) {
    parameters = `loudnorm=I=${target.lufs}:TP=${target.truePeak}:LRA=${target.lra}:measured_I=${measurement.lufs}:measured_TP=${measurement.truePeak}:measured_LRA=${measurement.lra}:measured_thresh=${measurement.threshold}:offset=${measurement.offset}:linear=true:print_format=json`;
  }
  const limiter = (
    mastering.mode === "normalize"
      ? !("limiter" in mastering) || mastering.limiter !== false
      : "limiter" in mastering && mastering.limiter
  )
    ? // AAC can add inter-sample peaks after the PCM limiter. Limit at -1.5
      // dBTP (or the stricter authored target) after 4x oversampling so the
      // encoded delivery remains below the -1 dBTP commercial ceiling.
      `aresample=192000,alimiter=limit=${10 ** (Math.min(target.truePeak, -1.5) / 20)}:level=0:latency=1,aresample=48000`
    : undefined;
  let file = bed,
    secondPass = "";
  if (parameters || limiter) {
    file = path.join(dir, "master.wav");
    await runMedia(
      "ffmpeg",
      [
        "-hide_banner",
        "-nostdin",
        "-n",
        "-i",
        bed,
        "-af",
        [parameters, limiter, "aresample=48000"].filter(Boolean).join(","),
        "-c:a",
        "pcm_f32le",
        file,
      ],
      {
        signal,
        timeoutMs: 0,
        onStderr: b => {
          secondPass = (secondPass + b.toString()).slice(-10000);
        },
      },
    );
  }
  const normalization = parameters
    ? JSON.parse(secondPass.match(/\{\s*"input_i"[\s\S]*?\}/)?.[0] ?? "{}").normalization_type
    : mastering.mode === "normalize"
      ? "silence_bypass"
      : "bypass";
  const receipt = {
    mode: mastering.mode,
    measurement,
    target,
    parameters,
    normalization,
    limiter: !!limiter,
    key,
    masterSha256: await fileHash(file),
    cacheHit: false,
  };
  if (cache) {
    await compositionCache(cacheDir!).publish(
      path.relative(cacheDir!, cache),
      [path.relative(cacheDir!, cache + ".wav"), path.relative(cacheDir!, cache + ".json")],
      (await fs.stat(file)).size + Buffer.byteLength(JSON.stringify(receipt)),
      cacheMaxBytes,
      async () => {
        await fs.mkdir(path.dirname(cache), { recursive: true });
        const wav = cache + "." + randomUUID() + ".wav.tmp",
          json = cache + "." + randomUUID() + ".json.tmp";
        let linkedWav = false,
          linkedJson = false;
        try {
          await fs.copyFile(file, wav, 1);
          await syncFile(wav);
          await fs
            .link(wav, cache + ".wav")
            .then(() => {
              linkedWav = true;
            })
            .catch(e => {
              if (e.code !== "EEXIST") throw e;
            });
          if ((await fileHash(cache + ".wav")) !== receipt.masterSha256)
            throw Error("音频母带缓存校验失败；使用 cacheMode=bypass 重新渲染，未覆盖缓存");
          await fs.writeFile(json, JSON.stringify(receipt), {
            flag: "wx",
            mode: 0o600,
          });
          await fs
            .link(json, cache + ".json")
            .then(() => {
              linkedJson = true;
            })
            .catch(e => {
              if (e.code !== "EEXIST") throw e;
            });
        } catch (error) {
          if (linkedWav && !linkedJson) await fs.rm(cache + ".wav", { force: true });
          throw error;
        } finally {
          await fs.rm(wav, { force: true });
          await fs.rm(json, { force: true });
        }
      },
    );
  }
  return { ...receipt, file };
}
