import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { atomicWrite } from "../canvas/storage";
import { desktopColors, type DesktopIdentity } from "../../../../packages/shared/ipc/desktops";

const name = z.string().trim().min(1).max(40).refine(value => !/[\x00-\x1f\x7f]/.test(value), "桌面名称不能包含控制字符");
export const desktopPatch = z.object({ name: name.optional(), color: z.enum(desktopColors).optional() }).strict();
export const desktopOpen = z.object({ desktopId: z.string().uuid().optional(), projectId: z.string().regex(/^[A-Za-z0-9_-]{1,160}$/).optional() }).strict();
const identity = z.object({ id: z.string().uuid(), number: z.number().int().positive(), name, color: z.enum(desktopColors), projectId: z.string().min(1).max(160) }).strict();

/** Sole native-owned writer for desktops.json. Single-desktop mode persists at most
 * one primary desktop entry so restarts reopen the most recent valid project. */
export class DesktopRegistry {
  private entries: DesktopIdentity[] = [];
  private queue: Promise<unknown> = Promise.resolve();
  private file: string;
  constructor(root: string) { this.file = path.join(root, "desktops.json"); }
  async initialize() {
    try {
      const data = z.object({ version: z.union([z.literal(1), z.literal(2)]), desktops: z.array(identity).max(500) }).strict().parse(JSON.parse(await fs.readFile(this.file, "utf8")));
      if (new Set(data.desktops.map(entry => entry.id)).size !== data.desktops.length || new Set(data.desktops.map(entry => entry.number)).size !== data.desktops.length) throw new Error("桌面标识重复");
      this.entries = data.desktops;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  all() { return this.entries.map(entry => ({ ...entry })); }
  primary() { return this.entries[0] ? { ...this.entries[0] } : undefined; }
  get(id: string) { const entry = this.entries.find(entry => entry.id === id); if (!entry) throw new Error("桌面不存在"); return { ...entry }; }
  private change<T>(action: (entries: DesktopIdentity[]) => T): Promise<T> {
    const result = this.queue.then(async () => {
      const entries = this.all();
      const value = action(entries);
      await atomicWrite(this.file, { version: 2, desktops: entries });
      this.entries = entries;
      return value;
    });
    this.queue = result.catch(() => {});
    return result;
  }
  /** Collapse any legacy multi-desktop state into a single primary desktop pointing at the
   * most recently updated valid project, or fallbackProjectId if none remain valid. */
  reconcileSingle(recentProjectIds: readonly string[], fallbackProjectId: string): Promise<DesktopIdentity> {
    return this.change(entries => {
      const byProject = new Map(entries.map(entry => [entry.projectId, entry]));
      const chosen = recentProjectIds.map(id => byProject.get(id)).find(Boolean);
      const base = chosen ?? entries[0];
      const normalizedName = !base || base.name === `桌面 ${String(base.number).padStart(2, "0")}` ? "桌面 01" : base.name;
      const single: DesktopIdentity = {
        id: base?.id ?? randomUUID(),
        number: 1,
        name: normalizedName,
        color: base?.color ?? desktopColors[0],
        projectId: chosen ? chosen.projectId : fallbackProjectId,
      };
      entries.splice(0, entries.length, single);
      return { ...single };
    });
  }
  ensurePrimary(projectId: string): Promise<DesktopIdentity> {
    return this.reconcileSingle([], projectId);
  }
  update(id: string, patch: { name?: string; color?: string; projectId?: string }) {
    const parsed = identity.partial().pick({ name: true, color: true, projectId: true }).strict().parse(patch);
    return this.change(entries => {
      const entry = entries.find(entry => entry.id === id); if (!entry) throw new Error("桌面不存在");
      Object.assign(entry, parsed); return { ...entry };
    });
  }
}
