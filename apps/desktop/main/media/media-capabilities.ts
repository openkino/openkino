import { safeMediaFilters } from './media-filter-graph';

// Explicit container/encoder contracts. Presence in FFmpeg alone is not a safe
// output contract (e.g. experimental native Vorbis/Opus need extra consent).
const contracts = [
  { kind: 'audio', container: 'wav', codecs: ['pcm_s16le', 'pcm_s24le', 'pcm_f32le'], audio: [] },
  { kind: 'audio', container: 'm4a', muxer: 'ipod', codecs: ['aac_at', 'aac', 'alac'], audio: [] },
  { kind: 'audio', container: 'mp3', codecs: ['libmp3lame', 'libshine'], audio: [] },
  { kind: 'audio', container: 'ogg', codecs: ['libvorbis', 'libopus', 'flac'], audio: [] },
  {
    kind: 'video',
    container: 'mp4',
    codecs: [
      'h264_videotoolbox',
      'libx264',
      'h264_mf',
      'libopenh264',
      'mpeg4',
      'hevc_videotoolbox',
      'libx265',
      'hevc_mf',
    ],
    audio: ['aac_at', 'aac'],
  },
  {
    kind: 'video',
    container: 'mov',
    codecs: ['h264_videotoolbox', 'libx264', 'h264_mf', 'libopenh264', 'prores_ks', 'prores', 'mpeg4'],
    audio: ['aac_at', 'aac', 'pcm_s16le'],
  },
  {
    kind: 'video',
    container: 'webm',
    codecs: ['libvpx-vp9', 'libvpx', 'libaom-av1', 'libsvtav1'],
    audio: ['libopus', 'libvorbis'],
  },
] as const;
export interface InstalledMediaCapabilities {
  filters: string[];
  encoders: string[];
  decoders: string[];
  muxers: string[];
}
export class MediaCapabilityError extends Error {
  readonly code = 'MEDIA_CAPABILITY_UNAVAILABLE';

  constructor(
    message: string,
    readonly alternatives: { kind: string; container: string; codec: string | null }[],
  ) {
    super(message);
  }
}
export function processMediaCapabilities(installed: InstalledMediaCapabilities) {
  const outputs = contracts.map(c => {
    const muxer = 'muxer' in c ? c.muxer : c.container;
    const codecs = c.codecs.filter(name => installed.encoders.includes(name)),
      audioCodecs = c.audio.filter(name => installed.encoders.includes(name));
    return {
      kind: c.kind,
      container: c.container,
      muxer,
      codecs,
      audioCodecs,
      supported: installed.muxers.includes(muxer) && codecs.length > 0,
      audioSupported: c.kind === 'audio' || audioCodecs.length > 0,
      defaultCodec: codecs[0] ?? null,
      defaultAudioCodec: audioCodecs[0] ?? null,
    };
  });
  return {
    filters: safeMediaFilters.filter(name => installed.filters.includes(name)),
    allowedFilters: safeMediaFilters,
    encoders: [...new Set(outputs.flatMap(o => [...o.codecs, ...o.audioCodecs]))].sort(),
    decoders: installed.decoders,
    outputs,
    fileBindings:
      'Only lut3d file=@alias or curves psfile=@alias, resolved by filterAssets to project assets/versioned data. curves plot and all arbitrary paths are forbidden.',
    evidence:
      'Installed capabilities and validated container contracts; device/input-specific encoding errors can still occur. No provider calls or automatic installation.',
  };
}
export function preflightProcessMedia(
  installed: InstalledMediaCapabilities,
  filters: string[],
  output: { kind: 'audio' | 'video'; container?: string; codec?: string },
) {
  const available = processMediaCapabilities(installed),
    container = output.container ?? (output.kind === 'audio' ? 'm4a' : 'mp4');
  const alternatives = available.outputs
    .filter(o => o.kind === output.kind && o.supported)
    .map(o => ({ kind: o.kind, container: o.container, codec: o.defaultCodec }));
  const fail = (message: string): never => {
    throw new MediaCapabilityError(
      `${message}。可执行输出替代: ${JSON.stringify(alternatives)}；用 canvas_platform action=media_runtime 检查实际能力`,
      alternatives,
    );
  };
  for (const filter of filters)
    if (!available.filters.includes(filter))
      fail(`当前 FFmpeg 不支持允许的滤镜 ${filter}；请移除此滤镜或换用 processMedia.filters 中的滤镜`);
  const contract = available.outputs.find(o => o.kind === output.kind && o.container === container);
  if (!contract?.supported) fail(`当前运行时不支持 ${output.kind}/${container} 输出`);
  const selected = contract!;
  const codec = output.codec ?? selected.defaultCodec!;
  if (!(selected.codecs as readonly string[]).includes(codec))
    fail(`编码器 ${codec} 不可用或不支持容器 ${container}；此容器允许 ${selected.codecs.join(', ') || '无'}`);
  return { container, codec, audioCodec: selected.defaultAudioCodec, alternatives };
}
