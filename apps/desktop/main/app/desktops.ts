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

/** Small native-owned registry of the desktops that are open (and, after a
 * quit, the ones to reopen); never written into project documents or secrets.
 * Version 1 kept every desktop ever opened; only its first entry, the one the
 * app used to reopen, survives the upgrade. */
export class DesktopRegistry {
  private entries: DesktopIdentity[] = [];
  private queue: Promise<unknown> = Promise.resolve();
  private file: string;
  constructor(root: string) { this.file = path.join(root, "desktops.json"); }
  async initialize() {
    try {
      const data = z.object({ version: z.union([z.literal(1), z.literal(2)]), desktops: z.array(identity).max(500) }).strict().parse(JSON.parse(await fs.readFile(this.file, "utf8")));
      if (new Set(data.desktops.map(entry => entry.id)).size !== data.desktops.length || new Set(data.desktops.map(entry => entry.number)).size !== data.desktops.length) throw new Error("桌面标识重复");
      this.entries = data.version === 1 ? data.desktops.slice(0, 1) : data.desktops;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  all() { return this.entries.map(entry => ({ ...entry })); }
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
  create(projectId: string) {
    return this.change(entries => {
      if (entries.length >= 500) throw new Error("已达到桌面数量上限");
      // Smallest free number: closing 02 and opening another gives 02 again.
      const used = new Set(entries.map(entry => entry.number));
      let number = 1; while (used.has(number)) number++;
      const entry = { id: randomUUID(), number, name: `桌面 ${String(number).padStart(2, "0")}`, color: desktopColors[(number - 1) % desktopColors.length], projectId };
      entries.push(entry); return { ...entry };
    });
  }
  remove(id: string) {
    return this.change(entries => {
      const index = entries.findIndex(entry => entry.id === id);
      if (index >= 0) entries.splice(index, 1);
    });
  }
  update(id: string, patch: { name?: string; color?: string; projectId?: string }) {
    const parsed = identity.partial().pick({ name: true, color: true, projectId: true }).strict().parse(patch);
    return this.change(entries => {
      const entry = entries.find(entry => entry.id === id); if (!entry) throw new Error("桌面不存在");
      Object.assign(entry, parsed); return { ...entry };
    });
  }
}
