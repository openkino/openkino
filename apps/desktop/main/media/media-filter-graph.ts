// A positive capability grammar: no arbitrary filesystem/network I/O. LUT and
// curve inputs require project bindings, resolved separately to private copies.
// Unknown filters fail closed, including future FFmpeg additions.
const safeFilters = new Set(
  `aformat afade afftdn afir anull anoisesrc anullsrc apad aperms arealtime aresample areverse asetnsamples asetpts asetrate asettb ashowinfo asplit astats atrim atempo bandpass bandreject bass biquad channelmap channelsplit chorus compand concat crop crossfeed crystalizer dynaudnorm earwax equalizer exposure extractplanes fade format fps framestep gblur gradfun hflip highpass hue join limiter loudnorm lowpass lut lutrgb lutyuv negate noise null nullsrc overlay pad pan perspective premultiply realtime reverse rgbashift rotate scale scale2ref select separatefields setdar setfield setparams setpts setsar settb sharpness showinfo shuffleplanes sidechaincompress sidechaingate signalstats silencedetect silenceremove sine smartblur split stereo3d stereotools stereowiden super2xsai swapuv tblend thumbnail tile tinterlace tpad transpose treble tremolo trim unpremultiply unsharp vflip vibrance vignette volume volumedetect xfade yadif zoompan color drawbox drawgrid testsrc testsrc2 amix amerge acrossfade acompressor agate alimiter adelay adynamicsmooth axcorrelate`.split(
    /\s+/,
  ),
);
// afir can load impulse responses only through explicit asset streams; no file option.
for (const name of ["ebur128", "blackdetect", "freezedetect", "curves", "blend", "geq", "lut3d"]) safeFilters.add(name);
export const safeMediaFilters = [...safeFilters].sort();
export function parseMediaFilterGraph(graph: string): { outputs: string[]; filters: string[]; bindings: string[] } {
  if (!graph.trim() || /[\0\r\n\\]/.test(graph)) throw Error("滤镜图包含无效字符或转义");
  // A binding token is data, never a caller-supplied filename. Resolve only
  // after parsing to an app-created copy, outside this public grammar.
  const check = graph.replace(/\b(?:file|psfile)=@[A-Za-z][A-Za-z0-9_-]*/g, "bound=asset");
  if (
    /(?:\b[a-z][a-z0-9+.-]*\s*:\s*\/|\b(?:file|concat|http|https|pipe|tcp|udp|unix|ftp|srt|rtmp|data|crypto)\s*:|(?:^|[=:'"\s])(?:\/|~\/|[a-z]:\\)|\b(?:file|psfile|plot|filename|fontfile|textfile|commands|command|script|url|uri|path|dir)\s*=)/i.test(
      check,
    )
  )
    throw Error("滤镜图禁止文件路径、协议或文件参数；LUT/曲线文件请绑定项目资产");
  const parts: string[] = [];
  let quote = false,
    bracket = false,
    start = 0;
  for (let i = 0; i < graph.length; i++) {
    const c = graph[i];
    if (c === "'") quote = !quote;
    if (!quote) {
      if (c === "[") bracket = true;
      if (c === "]") bracket = false;
    }
    if (!quote && !bracket && (c === "," || c === ";")) {
      parts.push(graph.slice(start, i));
      start = i + 1;
    }
  }
  if (quote || bracket) throw Error("滤镜图引号或标签不完整");
  parts.push(graph.slice(start));
  const consumed = new Set<string>(),
    produced: string[] = [],
    filters: string[] = [],
    bindings: string[] = [];
  for (const part of parts) {
    const match =
      /^\s*((?:\[[A-Za-z0-9_:]+\]\s*)*)([a-zA-Z0-9_]+)(?:@[A-Za-z0-9_]+)?(?:=([\s\S]*?))?\s*((?:\[[A-Za-z0-9_]+\]\s*)*)$/.exec(
        part,
      );
    if (!match || !safeFilters.has(match[2])) throw Error("滤镜不在无文件访问的安全集合内");
    const name = match[2],
      options = match[3] ?? "";
    filters.push(name);
    if (name === "curves" || name === "lut3d") {
      // Named options only: positional curves options can reach psfile/plot.
      const allowed =
        name === "curves"
          ? ["preset", "master", "m", "red", "r", "green", "g", "blue", "b", "all", "psfile", "interp", "enable"]
          : ["file", "clut", "interp", "enable"];
      const fields = options.split(/:(?=(?:[^']*'[^']*')*[^']*$)/);
      for (const field of fields) {
        const option = /^([a-z]+)=(.*)$/.exec(field.trim());
        if (!option || !allowed.includes(option[1]))
          throw Error(`${name} 仅支持允许的具名参数；禁止文件输出与位置参数`);
        if (["file", "psfile"].includes(option[1])) {
          if (!/^@[A-Za-z][A-Za-z0-9_-]*$/.test(option[2]))
            throw Error("LUT/曲线文件只能通过 filterAssets 绑定项目资产");
          bindings.push(option[2].slice(1));
        }
      }
      if (name === "lut3d" && !fields.some(field => field.startsWith("file=")))
        throw Error("lut3d 需要 file=@alias 项目资产绑定");
    } else if (/\b(?:file|psfile)=@/.test(options)) throw Error("此滤镜不支持文件绑定");
    for (const label of match[1].matchAll(/\[([^\]]+)\]/g)) consumed.add(label[1]);
    for (const label of match[4].matchAll(/\[([^\]]+)\]/g)) produced.push(label[1]);
    // FFmpeg supports /option=path loading for every filter option.
    if (/(?:^|:)\s*\//.test(match[3] ?? "")) throw Error("禁止从文件加载滤镜参数");
  }
  return {
    outputs: produced.filter(label => !consumed.has(label)),
    filters: [...new Set(filters)],
    bindings: [...new Set(bindings)],
  };
}
