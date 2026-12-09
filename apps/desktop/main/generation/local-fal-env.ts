import { constants, closeSync, fstatSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { parseEnv } from "node:util";
import type { SettingsStore } from "./providers";

export function attachLocalFalEnv(settings: SettingsStore, file: string): void {
  const original = {
    load: settings.load.bind(settings),
    save: settings.save.bind(settings),
    get: settings.get.bind(settings),
    key: settings.key.bind(settings),
    version: settings.credentialVersion.bind(settings),
  };
  let enabled = false;
  let key: string | undefined;
  let revision = 0;
  const validate = (value: string) => {
    if (value.length > 4096 || /[\r\n\0"'\\]/.test(value) || /\s/.test(value.trim())) throw new Error("无效 fal API Key");
    return value.trim() || undefined;
  };
  const persist = (value: string | undefined) => {
    const temporary = `${file}.${randomUUID()}.tmp`;
    try {
      writeFileSync(temporary, `FAL_KEY=${JSON.stringify(value ?? "")}\n`, { flag: "wx", mode: 0o600 });
      renameSync(temporary, file);
    } finally {
      try { unlinkSync(temporary); } catch {}
    }
    if (key !== value) revision++;
    key = value;
  };
  settings.get = () => ({ ...original.get(), hasFalKey: enabled ? Boolean(key) : original.get().hasFalKey });
  settings.key = () => enabled ? key : original.key();
  settings.credentialVersion = (provider) => original.version(provider) + (!provider || provider === "fal" ? revision : 0);
  settings.load = async () => {
    let descriptor: number | undefined;
    let migrate = false;
    try {
      descriptor = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW);
      const stat = fstatSync(descriptor);
      if (!stat.isFile() || stat.size > 16384 || (process.platform !== "win32" && (stat.mode & 0o077) !== 0))
        throw new Error("fal.env 必须是仅当前用户可读写的普通文件（权限 600）");
      const values = parseEnv(readFileSync(descriptor, "utf8"));
      const next = validate(values.FAL_KEY ?? "");
      if (!enabled || next !== key) revision++;
      enabled = true;
      key = next;
      migrate = values.CANVAS_MIGRATE_FAL_KEY === "1" && !key;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw new Error("无法读取本机 fal.env，请检查文件格式和权限");
      if (enabled) revision++;
      enabled = false;
      key = undefined;
    } finally {
      if (descriptor !== undefined) closeSync(descriptor);
    }
    await original.load();
    if (migrate) {
      try {
        const previous = original.key();
        if (previous) persist(validate(previous));
      } catch {}
    }
    return settings.get();
  };
  settings.save = async (input) => {
    if (!enabled || input.falKey === undefined) return original.save(input);
    if (typeof input.falKey !== "string") throw new Error("无效 fal API Key");
    const next = validate(input.falKey);
    const { falKey: omitted, ...rest } = input;
    await original.save(rest);
    persist(next);
    return settings.get();
  };
}
