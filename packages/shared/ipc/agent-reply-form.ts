import { z } from "zod";

export const replyFormFileTypes = {
  ".png": { kind: "image", mime: "image/png" },
  ".jpg": { kind: "image", mime: "image/jpeg" },
  ".jpeg": { kind: "image", mime: "image/jpeg" },
  ".webp": { kind: "image", mime: "image/webp" },
  ".gif": { kind: "image", mime: "image/gif" },
  ".heic": { kind: "image", mime: "image/heic" },
  ".mp4": { kind: "video", mime: "video/mp4" },
  ".mov": { kind: "video", mime: "video/quicktime" },
  ".webm": { kind: "video", mime: "video/webm" },
  ".mp3": { kind: "audio", mime: "audio/mpeg" },
  ".wav": { kind: "audio", mime: "audio/wav" },
  ".m4a": { kind: "audio", mime: "audio/mp4" },
  ".pdf": { kind: "document", mime: "application/pdf" },
  ".txt": { kind: "document", mime: "text/plain" },
  ".md": { kind: "document", mime: "text/markdown" },
  ".json": { kind: "document", mime: "application/json" },
  ".csv": { kind: "document", mime: "text/csv" },
} as const;

export function replyFormExtensions(accept: ReadonlyArray<string>) {
  return Object.entries(replyFormFileTypes)
    .filter(([, type]) => accept.includes(type.kind))
    .map(([extension]) => extension);
}

const source = z.union([
  z.object({ nodeId: z.string().min(1) }).strict(),
  z.object({ assetId: z.string().min(1) }).strict(),
]);
const field = {
  key: z
    .string()
    .min(1)
    .refine(key => key !== "__proto__", "Form field key __proto__ is reserved"),
  title: z.string().min(1),
  multiple: z.boolean(),
};
export const agentReplyFormSchema = z
  .object({
    message: z.string().min(1),
    fields: z
      .array(
        z.discriminatedUnion("type", [
          z.object({ ...field, type: z.literal("preview"), options: z.array(source).min(1) }).strict(),
          z
            .object({
              ...field,
              type: z.literal("files"),
              accept: z.array(z.enum(["image", "video", "audio", "document"])).min(1),
            })
            .strict(),
        ]),
      )
      .min(1),
    timeoutSeconds: z.number().int().min(1).max(3600).optional(),
  })
  .strict()
  .refine(
    input => new Set(input.fields.map(f => f.key)).size === input.fields.length,
    "Form field keys must be unique",
  );
export type AgentReplyFormRequest = z.infer<typeof agentReplyFormSchema>;
export type AgentReplyFormItem =
  | { kind: "node"; nodeId: string; assetId: string; path: string }
  | { kind: "asset"; assetId: string; path: string }
  | { kind: "file"; name: string; mimeType: string; path: string };
export type AgentReplyFormResult =
  | { action: "accept"; content: Record<string, AgentReplyFormItem | AgentReplyFormItem[]> }
  | { action: "cancel" | "decline" };
