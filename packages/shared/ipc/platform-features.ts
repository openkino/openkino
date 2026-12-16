/**
 * The one place that says which desktop capabilities exist on a platform.
 * The 剪辑台 is Studio (packages/film), on every platform. Windows ships canvas, Agent, cloud generation, account and
 * local CLIs too. Every layer hides what its platform lacks
 * (docs/agent-integration/WINDOWS-HIDE-UNSUPPORTED-20261202.md); the editor page gets this list from its preload.
 */
export interface PlatformFeatures {
  /** 剪辑台: Studio (packages/film), the same on every platform. */
  videoEditor: boolean;
  /** Bundled offline ASR and the downloadable local runtimes (upscale, denoise, Codex, yt-dlp): macOS binaries only. */
  localRuntimes: boolean;
  /** macOS window chrome: traffic lights inside the content (hiddenInset) and the app menu's Services/Hide roles.
   *  Elsewhere the window keeps its native frame and controls. */
  macChrome: boolean;
  /** Apple Vision face/person analysis: the editor's face and person-segmentation effects, canvas face-follow reframe. */
  faceInference: boolean;
  /** Installed VST3 audio effects in the 剪辑台. */
  vst3: boolean;
  /** HDR (Rec.2100 HLG) video export. */
  hdrExport: boolean;
  /** HEIC/HEIF image import (converted with sips). */
  heicImport: boolean;
  /** 剪映/CapCut draft detection and export. */
  jianying: boolean;
  /** The browser canvas tab's project zip download/upload (ditto). */
  webProjectPack: boolean;
  /** VideoToolbox frame interpolation on the canvas. */
  localInterpolation: boolean;
  /** Apple Vision person cutout video on the canvas. */
  localPersonMatte: boolean;
}

export function platformFeatures(platform: string): PlatformFeatures {
  const mac = platform === 'darwin';
  const intelMac = mac && typeof process !== 'undefined' && process.arch === 'x64';
  const nativeMac = mac && !intelMac;
  return {
    videoEditor: true,
    localRuntimes: nativeMac,
    macChrome: mac,
    faceInference: nativeMac,
    vst3: nativeMac,
    hdrExport: nativeMac,
    heicImport: mac,
    jianying: mac,
    webProjectPack: mac,
    localInterpolation: nativeMac,
    localPersonMatte: nativeMac,
  };
}

/** Canvas media operations that need a platform feature; elsewhere they are neither offered nor listed to Agents. */
const canvasOperationFeature = {
  reframe_video: 'faceInference',
  person_cutout_video: 'localPersonMatte',
  interpolate_video_local: 'localInterpolation',
} as const satisfies Record<string, keyof PlatformFeatures>;

export function unsupportedCanvasOperations(features: PlatformFeatures): string[] {
  return Object.entries(canvasOperationFeature)
    .filter(([, feature]) => !features[feature])
    .map(([operation]) => operation);
}
