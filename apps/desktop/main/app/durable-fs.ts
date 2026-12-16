import { promises as fs } from "node:fs";

/** fsync a file's contents. Windows FlushFileBuffers needs a writable handle, so open it r+. */
export async function syncFile(file: string): Promise<void> {
  const handle = await fs.open(file, "r+");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/** fsync a directory entry after a create or rename. Windows has no directory fsync
 * (a directory handle cannot be flushed; NTFS journals the metadata change itself). */
export async function syncDirectory(directory: string): Promise<void> {
  if (process.platform === "win32") return;
  const handle = await fs.open(directory, "r");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}
