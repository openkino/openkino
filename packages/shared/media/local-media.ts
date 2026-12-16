import { z } from "zod";
import { loudnessEditSchema } from "./media-loudness";

export const localMediaEditSchema = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("reframe_video"), aspectRatio: z.enum(["9:16", "1:1", "4:5"]) }).strict(),
  z
    .object({
      operation: z.literal("person_cutout_video"),
      background: z.enum(["transparent", "green"]).default("transparent"),
    })
    .strict(),
  z.object({ operation: z.literal("denoise") }).strict(),
  loudnessEditSchema,
  z.object({ operation: z.literal("interpolate_video_local") }).strict(),
]);
const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/);
export const desktopLocalMediaSchema = z
  .object({
    projectId: id,
    nodeId: id,
    assetId: id,
    expectedVersion: z.string().length(64),
    operationId: id,
    edit: localMediaEditSchema,
  })
  .strict();
export type DesktopLocalMediaRequest = z.infer<typeof desktopLocalMediaSchema>;
export type LocalMediaEdit = z.infer<typeof localMediaEditSchema>;
export interface DesktopLocalMediaResult {
  state: "completed" | "failed" | "uncertain" | "pending" | "not_found";
  nodeIds?: string[];
  message?: string;
  localProcessing?: unknown;
}
