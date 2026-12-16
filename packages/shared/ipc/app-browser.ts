import { z } from "zod";

/** The built-in browser's tabs as one project's panel draws them; every field is read by the main process from the tab. */
export type ShownAddress = { text: string; host: string; state: "secure" | "local" | "insecure" | "none" };

export type AppBrowserTab = {
  id: string;
  title: string;
  favicon: string | null;
  loading: boolean;
  crashed: boolean;
  address: ShownAddress;
  failed: { code: number | "refused"; text: string; address: string } | null;
  back: boolean;
  forward: boolean;
  /** The Agent driving it now, by the name the person knows it by. */
  driver: string | null;
  /** The person took it over: the Agent's actions on it are refused until handed back. */
  held: boolean;
};

export type AppBrowserDownload = {
  id: string;
  name: string;
  state: "progressing" | "completed" | "cancelled" | "interrupted" | "imported" | "failed";
  received: number;
  total: number;
  path: string | null;
  /** Canvas nodes the download became (media files only). */
  nodeIds?: string[];
  error?: string;
};

export type AppBrowserState = {
  projectId: string;
  active: string | null;
  tabs: AppBrowserTab[];
  downloads: AppBrowserDownload[];
};

export type AppBrowserBounds = { x: number; y: number; width: number; height: number };

const bounds = z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }).strict();
const tabId = z.string().min(1).max(100);

/** Renderer → main; the project is always the calling window's selected project, never taken from the request. */
export const appBrowserRequestSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("state") }).strict(),
  z.object({ action: z.literal("open"), text: z.string().max(8192).optional() }).strict(),
  z.object({ action: z.literal("close"), tabId }).strict(),
  z.object({ action: z.literal("select"), tabId }).strict(),
  z.object({ action: z.literal("reorder"), tabId, toIndex: z.number().int().min(0).max(50) }).strict(),
  z.object({ action: z.literal("go"), tabId: tabId.optional(), text: z.string().max(8192) }).strict(),
  z.object({ action: z.enum(["back", "forward", "reload", "stop"]), tabId: tabId.optional() }).strict(),
  z.object({ action: z.literal("focus") }).strict(),
  /** Where the panel's page area is in the window (null: hidden or covered). */
  z
    .object({
      action: z.literal("place"),
      bounds: bounds.nullable(),
      raise: z.boolean().optional(),
      floatingAgentDock: z.boolean().optional(),
    })
    .strict(),
  /** Capture a fast JPEG snapshot of the currently shown tab before hiding it behind an overlapping menu/popover. */
  z.object({ action: z.literal("snapshot") }).strict(),
  /** Whether host keyboard focus is currently inside the Agent sidebar (so browser shortcuts yield). */
  z.object({ action: z.literal("focus_scope"), scope: z.enum(["browser", "agent"]) }).strict(),
  /** The ⋯ menu, drawn natively so it shows above the page. */
  z.object({ action: z.literal("menu"), x: z.number(), y: z.number() }).strict(),
  /** The address-bar profile avatar menu, drawn natively above the page. */
  z.object({ action: z.literal("profile_menu"), x: z.number(), y: z.number() }).strict(),
  z.object({ action: z.literal("take_over"), tabId, held: z.boolean() }).strict(),
  z.object({ action: z.literal("reveal_download"), downloadId: z.string().min(1).max(100) }).strict(),
]);
export type AppBrowserRequest = z.infer<typeof appBrowserRequestSchema>;
