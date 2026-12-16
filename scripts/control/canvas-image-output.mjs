import { mkdir, mkdtemp, writeFile, rm, realpath } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
import { ControlError } from './canvas-control-setup.mjs';

const extensions = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };
const maxBytes = 32 * 1024 * 1024;
const failure = () =>
  new ControlError(
    'IMAGE_OUTPUT_FAILED',
    'Could not save CLI images (supported: PNG/JPEG/WebP/GIF; at most 32 images and 32 MiB per result).',
    'Check --images-dir and available disk space. A tool may already have completed: recover writes by their original operationId; do not rerun an uncertain operation. No base64 was printed.',
  );

// Opt-in CLI presentation only. Never modify the MCP result or overwrite files.
// Preflight before the tool call; keep only a completely saved result directory.
export async function createImageOutput(directory) {
  let folder,
    keep = false;
  try {
    await mkdir(resolve(directory), { recursive: true, mode: 0o700 });
    folder = await mkdtemp(join(await realpath(resolve(directory)), 'openkino-images-'));
  } catch {
    throw failure();
  }
  return {
    async save(result) {
      try {
        const blocks = result.content ?? [];
        const images = blocks.filter(block => block.type === 'image');
        if (!images.length) return result;
        if (images.length > 32) throw failure();
        let total = 0;
        const decoded = images.map(block => {
          if (
            !Object.hasOwn(extensions, block.mimeType) ||
            typeof block.data !== 'string' ||
            !block.data.length ||
            block.data.length % 4 ||
            block.data.length > Math.ceil(maxBytes / 3) * 4 ||
            !/^[A-Za-z0-9+/]*={0,2}$/.test(block.data)
          )
            throw failure();
          const bytes = Buffer.from(block.data, 'base64');
          total += bytes.length;
          if (total > maxBytes || bytes.toString('base64') !== block.data) throw failure();
          return bytes;
        });
        let index = 0;
        const content = [];
        for (const block of blocks) {
          if (block.type !== 'image') {
            content.push(block);
            continue;
          }
          const bytes = decoded[index++];
          const path = join(folder, `${index}.${extensions[block.mimeType]}`);
          await writeFile(path, bytes, { flag: 'wx', mode: 0o600 });
          const { data, type, ...metadata } = block;
          content.push({
            ...metadata,
            type: 'image_file',
            path,
            bytes: bytes.length,
            sha256: createHash('sha256').update(bytes).digest('hex'),
          });
        }
        keep = true;
        return { ...result, content };
      } catch {
        throw failure();
      }
    },
    async close() {
      if (!keep) await rm(folder, { recursive: true, force: true });
    },
  };
}
