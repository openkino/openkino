/** App adapter ID, never an upstream model/endpoint ID. */
export const BYTEPLUS_VIDEO_MODEL = "byteplus/seedance-2.5/reference-to-video";
export const BYTEPLUS_VIDEO_PRESET = {
  id: BYTEPLUS_VIDEO_MODEL, aliases: [] as string[],
  label: "Seedance 2.5 · BytePlus 人像资产库", kind: "video",
  ratios: ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"],
  resolutions: ["480p", "720p"], durations: Array.from({ length: 27 }, (_, i) => i + 4),
  defaultDuration: 5, counts: [1], modes: ["全能参考"], references: "images",
};
export interface PortraitAssetStatus {
  assetId: string;
  status: "Unregistered" | "Registering" | "Processing" | "Active" | "Failed" | "Uncertain";
  remoteId?: string;
}
