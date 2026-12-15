// Adapted from Orca. Copyright (c) 2026 Lovecast Inc. MIT; see third_party/orca/LICENSE.
import { copyFileSync, existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

function state(path: string) {
  if (!existsSync(path)) return null;
  const s = statSync(path, { bigint: true });
  return [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(":");
}

export function createSnapshot(source: string) {
  const dir = mkdtempSync(join(tmpdir(), "openkino-cookie-import-"));
  const databasePath = join(dir, "Cookies");
  let ready = false;
  try {
    const before = state(source);
    const wal = state(`${source}-wal`);
    if (!before) throw new Error("Chromium cookies database does not exist");
    copyFileSync(source, databasePath);
    if (wal) copyFileSync(`${source}-wal`, `${databasePath}-wal`);
    if (before !== state(source) || wal !== state(`${source}-wal`)) {
      throw new Error("Chromium cookies database changed while creating a snapshot");
    }
    if (
      statSync(source).size !== statSync(databasePath).size ||
      (wal && statSync(`${source}-wal`).size !== statSync(`${databasePath}-wal`).size)
    ) {
      throw new Error("Chromium cookies database changed while creating a snapshot");
    }
    ready = true;
    return { databasePath, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
  } finally {
    if (!ready) rmSync(dir, { recursive: true, force: true });
  }
}
