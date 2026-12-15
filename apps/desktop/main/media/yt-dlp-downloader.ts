import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdir, readFile, readdir, rm, stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import path from "node:path";
import { bundledNodeExecutable } from "../app/bundled-node";
import { writeNetscapeCookies } from "../agent/agent-browser";
import { h264EncoderArgs, probe, mediaRuntimeInfo, runMedia } from "./media";

export type DownloadUrlInput = {
  url: string;
  mediaType?: "video" | "audio" | "best";
  quality?: "best" | "1080p" | "720p" | "audio";
  start?: number;
  end?: number;
  browserState?: string;
  workDir: string;
};

export function buildYtDlpArgs(
  input: DownloadUrlInput,
  output: string,
  ffmpegDir: string,
  nodeRuntime?: string,
  cookies?: string,
): string[] {
  const audio = input.mediaType === "audio" || input.quality === "audio";
  const height = input.quality === "720p" ? "720" : "1080";
  // The bundled LGPL FFmpeg has no MP3 encoder; AAC/M4A is what it can always produce.
  // Resolution must sort first (a muxed 360p h264+aac format otherwise outranks 1080p video-only
  // streams); "best" prefers up to 1080p so YouTube does not hand back multi-GB 4K VP9.
  // `res` is the smaller dimension and only a preference, so portrait 720x1280 TikToks still match 720p.
  // Progressive-only sites (archive.org) may rank an .ogv above the mp4; prefer containers the canvas can import.
  const format = audio
    ? ["-x", "--audio-format", "m4a"]
    : [
        "-f",
        "bv*+ba/b[ext=mp4]/b[ext=webm]/b",
        "-S",
        `res:${height},vcodec:h264,acodec:aac`,
        "--merge-output-format",
        "mp4",
      ];
  // YouTube needs a JS runtime for its signature challenges; without one only ~360p formats are offered.
  const js = nodeRuntime ? ["--js-runtimes", `node:${nodeRuntime}`] : [];
  return [
    "--no-playlist",
    "--newline",
    "--no-progress",
    ...js,
    ...(cookies ? ["--cookies", cookies] : []),
    ...format,
    "--ffmpeg-location",
    ffmpegDir,
    "-o",
    output,
    input.url,
  ];
}

let ensureYtDlp: ((signal?: AbortSignal) => Promise<string>) | undefined;
/** yt-dlp is a downloaded runtime component; its first use installs the pinned upstream build. */
export function configureYtDlpResource(ensure: (signal?: AbortSignal) => Promise<string>) {
  ensureYtDlp = ensure;
}

export async function resolveYtDlpExecutable(signal?: AbortSignal): Promise<string> {
  const override = process.env.OPENKINO_YTDLP_PATH;
  if (override) return override;
  if (!ensureYtDlp) throw new Error("yt-dlp 组件服务尚未初始化");
  return path.join(await ensureYtDlp(signal), process.platform === "win32" ? "yt-dlp.exe" : "yt-dlp_macos");
}

/** Cookie header for `url` from a saved browser state, matched as browsers do (RFC 6265 §5.1.3–5.1.4, §5.4). */
export async function cookieHeader(stateFile: string, url: URL): Promise<string> {
  const state = JSON.parse(await readFile(stateFile, "utf8")) as {
    cookies: { name: string; value: string; domain: string; path: string; expires: number; secure: boolean }[];
  };
  const now = Date.now() / 1000;
  return state.cookies
    .filter(c => {
      // A leading dot marks a domain cookie; without it the cookie belongs to that exact host only.
      const domain = c.domain.startsWith(".")
        ? url.hostname === c.domain.slice(1) || url.hostname.endsWith(c.domain)
        : url.hostname === c.domain;
      const pathMatch =
        url.pathname === c.path || url.pathname.startsWith(c.path.endsWith("/") ? c.path : `${c.path}/`);
      return domain && pathMatch && (!c.secure || url.protocol === "https:") && !(c.expires > 0 && c.expires < now);
    })
    .map(c => `${c.name}=${c.value}`)
    .join("; ");
}

type MediaKind = "image" | "video" | "audio";
const typeExtensions: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/avif": ".avif",
  "image/heic": ".heic",
  "video/mp4": ".mp4",
  "video/quicktime": ".mov",
  "video/webm": ".webm",
  "audio/mpeg": ".mp3",
  "audio/wav": ".wav",
  "audio/x-wav": ".wav",
  "audio/mp4": ".m4a",
  "audio/x-m4a": ".m4a",
  "audio/ogg": ".ogg",
};
const extensionKinds: Record<string, MediaKind> = {
  ".jpg": "image",
  ".jpeg": "image",
  ".png": "image",
  ".webp": "image",
  ".gif": "image",
  ".avif": "image",
  ".heic": "image",
  ".mp4": "video",
  ".mov": "video",
  ".webm": "video",
  ".mp3": "audio",
  ".wav": "audio",
  ".m4a": "audio",
  ".ogg": "audio",
};

/** A response is a direct media file when its content type says so, or it is a generic binary whose file name has a media extension. */
function directMedia(response: Response, url: URL): { name: string; kind: MediaKind } | undefined {
  const type = (response.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
  const disposition = response.headers.get("content-disposition") ?? "";
  const encoded = /filename\*=(?:UTF-8'')?([^;]+)/i.exec(disposition)?.[1],
    plain = /filename="?([^";]+)"?/i.exec(disposition)?.[1];
  const raw = path.basename(
    encoded ? decodeURIComponent(encoded.trim()) : (plain ?? decodeURIComponent(path.posix.basename(url.pathname))),
  );
  const ext = path.extname(raw).toLowerCase();
  const kind = /^(image|video|audio)\//.test(type)
    ? (type.split("/")[0] as MediaKind)
    : ["application/octet-stream", "binary/octet-stream", ""].includes(type)
      ? extensionKinds[ext]
      : undefined;
  if (!kind) return undefined;
  const fallbackExt = typeExtensions[type] ?? ext;
  // Sanitize Windows-illegal chars, trailing dots/spaces, and DOS device names; cap UTF-8 bytes under 255.
  let stem = raw.replace(/[\x00-\x1f<>:"/\\|?*]/g, "_").replace(/[. ]+$/, "");
  const keep = path.extname(stem);
  const baseStem = path.basename(stem, keep).replace(/[. ]+$/, "");
  if (/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(baseStem)) stem = `_${baseStem}${keep}`;
  else stem = `${baseStem}${keep}`;
  while (Buffer.byteLength(stem) > 200) stem = `${[...path.basename(stem, keep)].slice(0, -1).join("")}${keep}`;
  // ".." or ".jpg" as a name would escape the work dir or lose the stem.
  // A typed media response whose name carries another extension (download.bin) is saved under its type's extension,
  // which the canvas and the editor's push_asset read the media type from.
  const typed = typeExtensions[type];
  const name =
    !stem || stem.startsWith(".")
      ? `download${fallbackExt}`
      : typed && extensionKinds[path.extname(stem).toLowerCase()] !== kind
        ? `${path.basename(stem, path.extname(stem))}${typed}`
        : path.extname(stem)
          ? stem
          : `${stem}${fallbackExt}`;
  return { name, kind };
}

/** Direct media URLs (an image, mp4 or audio file) are fetched as-is; pages return a note and go to yt-dlp. */
async function downloadDirect(
  url: URL,
  input: DownloadUrlInput,
  signal?: AbortSignal,
): Promise<{ file?: string; kind?: MediaKind; note?: string }> {
  const cookie = input.browserState ? await cookieHeader(input.browserState, url) : "";
  let response: Response;
  try {
    response = await fetch(url, { headers: cookie ? { cookie } : {}, signal });
  } catch (error) {
    if (signal?.aborted) throw new Error("下载已取消");
    // yt-dlp has its own network stack and site extractors; keep the reason for its error message.
    return {
      note: `直接请求该网址失败：${error instanceof Error ? (error.cause instanceof Error ? error.cause.message : error.message) : String(error)}`,
    };
  }
  const media = response.ok ? directMedia(response, url) : undefined;
  const audioOnly = input.mediaType === "audio" || input.quality === "audio";
  if (!media || (audioOnly && media.kind === "video")) {
    await response.body?.cancel();
    return response.ok ? {} : { note: `直接请求该网址返回 HTTP ${response.status}` };
  }
  const file = path.join(input.workDir, media.name);
  await pipeline(Readable.fromWeb(response.body as never), createWriteStream(file), { signal });
  return { file, kind: media.kind };
}

export async function downloadUrlMedia(input: DownloadUrlInput, signal?: AbortSignal): Promise<string> {
  let url: URL;
  try {
    url = new URL(input.url);
  } catch {
    throw new Error("URL 无效");
  }
  if (!/^https?:$/.test(url.protocol)) throw new Error("只支持 HTTP/HTTPS URL");
  if (signal?.aborted) throw new Error("下载已取消");
  await mkdir(input.workDir, { recursive: true });
  const direct = await downloadDirect(url, input, signal);
  if (direct.file) {
    if (!(await stat(direct.file)).size) throw new Error("下载文件为空");
    // Images are validated by the canvas import; ffprobe is only needed to trim audio/video.
    if (direct.kind === "image" || (input.start === undefined && input.end === undefined)) return direct.file;
    return trimDownloaded(direct.file, await probe(direct.file, signal), input.start ?? 0, input.end, signal);
  }
  const output = path.join(input.workDir, "%(title).180B.%(ext)s");
  const { ffmpeg } = await mediaRuntimeInfo();
  const executable = await resolveYtDlpExecutable(signal);
  // Sites that need fresh cookies use the state the user saved from the browser login window.
  const cookies = input.browserState ? path.join(input.workDir, ".cookies.txt") : undefined;
  if (cookies) await writeNetscapeCookies(input.browserState!, cookies);
  await new Promise<void>((resolve, reject) => {
    const child = spawn(
      executable,
      buildYtDlpArgs(input, output, path.dirname(ffmpeg), bundledNodeExecutable(), cookies),
      { cwd: input.workDir, env: process.env, shell: false, windowsHide: true, stdio: ["ignore", "ignore", "pipe"] },
    );
    let stderr = "";
    child.stderr?.on("data", chunk => {
      stderr = (stderr + String(chunk)).slice(-4000);
    });
    const abort = () => {
      child.kill("SIGTERM");
      reject(new Error("下载已取消"));
    };
    signal?.addEventListener("abort", abort, { once: true });
    child.once("error", reject);
    // Why the plain request failed (e.g. a WAF 403) explains a yt-dlp failure better than "Unsupported URL".
    const note = direct.note ? `\n${direct.note}` : "";
    child.once("exit", code =>
      code === 0 ? resolve() : reject(new Error(`${stderr || `yt-dlp 退出码 ${code ?? "unknown"}`}${note}`)),
    );
  });
  const produced = (await readdir(input.workDir)).filter(
    name => !name.startsWith(".") && !/\.(part|ytdl)$/i.test(name),
  );
  const files = produced.filter(name => /\.(mp4|mov|webm|mp3|wav|m4a|ogg)$/i.test(name));
  if (!files.length)
    throw new Error(
      produced.length
        ? `下载得到 ${produced.map(name => path.extname(name) || name).join("、")} 文件，画布只支持 MP4/MOV/WebM 视频或 MP3/WAV/M4A/OGG 音频`
        : "yt-dlp 未生成媒体文件",
    );
  const file = path.join(input.workDir, files[0]!);
  if (!(await stat(file)).size) throw new Error("下载文件为空");
  const media = await probe(file, signal);
  if (input.start === undefined && input.end === undefined) return file;
  return trimDownloaded(file, media, input.start ?? 0, input.end, signal);
}

// The bundled FFmpeg has no https protocol, so yt-dlp --download-sections cannot stream a range;
// the whole file is downloaded and the range is re-encoded locally for frame-accurate cuts.
async function trimDownloaded(
  file: string,
  media: Awaited<ReturnType<typeof probe>>,
  start: number,
  end: number | undefined,
  signal?: AbortSignal,
): Promise<string> {
  if (end !== undefined && end <= start) throw new Error(`end (${end}) 必须大于 start (${start})`);
  if (start >= media.duration!) throw new Error(`start (${start}s) 超出视频时长 ${media.duration!.toFixed(2)}s`);
  const ext = path.extname(file).toLowerCase();
  const audioOnly = !media.width;
  const output = path.join(
    path.dirname(file),
    `${path.basename(file, ext)}-${start}-${end ?? "end"}${audioOnly ? ".m4a" : ".mp4"}`,
  );
  const codec = audioOnly
    ? ["-vn", "-c:a", "aac", "-b:a", "192k"]
    : [
        ...(await h264EncoderArgs({ crf: 18, pixFmt: "yuv420p" })),
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        "-movflags",
        "+faststart",
      ];
  await runMedia(
    "ffmpeg",
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-ss",
      String(start),
      "-i",
      file,
      ...(end === undefined ? [] : ["-t", String(end - start)]),
      "-map",
      "0:v:0?",
      "-map",
      "0:a:0?",
      ...codec,
      output,
    ],
    { signal },
  );
  await rm(file);
  await probe(output, signal);
  return output;
}
