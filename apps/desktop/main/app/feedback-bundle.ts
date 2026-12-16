import { createWriteStream, promises as fs } from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { Readable } from 'node:stream';
import { ZipFile } from 'yazl';

export type FeedbackBundleRequest = {
  description: string;
  contact?: string;
  screenshots: string[];
  logDirectories: string[];
  includeLogs?: boolean;
  environment: Record<string, string>;
  outputDirectory: string;
  now: Date;
  activeSecrets?: Iterable<string>;
};

const MAX_LOG_FILE_BYTES = 1024 * 1024;
const MAX_TOTAL_LOG_BYTES = 4 * 1024 * 1024;
const ALLOWED_IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);

/** Transparently strips local usernames, home paths, and API credentials before packaging logs. */
export function redactFeedbackText(input: string, activeSecrets?: Iterable<string>): string {
  let result = input;
  if (activeSecrets) {
    const candidates = new Set<string>();
    for (const secret of activeSecrets) {
      if (typeof secret !== 'string') continue;
      if (secret.length >= 6) candidates.add(secret);
      const trimmed = secret.trim();
      if (trimmed.length >= 6) candidates.add(trimmed);
    }
    const sorted = [...candidates].sort((a, b) => b.length - a.length);
    for (const secret of sorted) {
      result = result.split(secret).join('[REDACTED]');
    }
  }
  return result
    .replace(/(?:\/Users\/|\/home\/)[^/\s"'`]+/g, '~')
    .replace(/[A-Za-z]:\\Users\\[^\\\s"'`]+/g, '%USERPROFILE%')
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1[REDACTED]')
    .replace(/(\bKey\s+)[A-Za-z0-9_-]{4,}:[A-Za-z0-9_-]{4,}/gi, '$1[REDACTED]')
    .replace(/\b(?:sk-[A-Za-z0-9_-]{12,}|gh[pou]_[A-Za-z0-9]{20,}|AIza[A-Za-z0-9_-]{20,})\b/g, '[REDACTED]')
    .replace(
      /((?:api[_-]?key|access[_-]?token|refresh[_-]?token|secret|password|authorization)["']?\s*[:=]\s*["']?)(?!Bearer\b|Key\b)[^\s"',}&]+/gi,
      '$1[REDACTED]',
    );
}

async function logFiles(directory: string): Promise<string[]> {
  const entries = await fs.readdir(directory, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const files = await Promise.all(
    entries.map(async entry => {
      const full = path.join(directory, entry.name);
      return entry.isDirectory() ? logFiles(full) : entry.isFile() ? [full] : [];
    }),
  );
  return files.flat();
}

/** Validates user-chosen screenshot paths (regular files with allowed image extensions only). */
export async function validFeedbackScreenshots(files: string[]): Promise<string[]> {
  const valid: string[] = [];
  for (const file of files.slice(0, 5)) {
    const ext = path.extname(file).toLowerCase();
    if (!ALLOWED_IMAGE_EXTS.has(ext)) continue;
    const info = await fs.lstat(file).catch(() => undefined);
    if (info?.isFile() && !info.isSymbolicLink() && info.size <= 5 * 1024 * 1024) {
      valid.push(file);
    }
  }
  return valid;
}

/** Writes the problem description, environment, chosen screenshots and redacted local logs into one ZIP. */
export async function writeFeedbackBundle(request: FeedbackBundleRequest): Promise<string> {
  const stamp = request.now.toISOString().replace(/[:.]/g, '-');
  await fs.mkdir(request.outputDirectory, { recursive: true });
  const target = path.join(request.outputDirectory, `openkino-feedback-${stamp}.zip`);
  const zip = new ZipFile();
  const header = request.contact?.trim() ? `Contact: ${request.contact.trim()}\n\n` : '';
  zip.addBuffer(
    Buffer.from(redactFeedbackText(`${header}${request.description}`, request.activeSecrets), 'utf8'),
    'description.txt',
  );
  zip.addBuffer(Buffer.from(JSON.stringify(request.environment, null, 2)), 'environment.json');
  for (const [index, file] of (await validFeedbackScreenshots(request.screenshots)).entries()) {
    zip.addFile(file, `screenshots/${index + 1}-${path.basename(file)}`);
  }
  if (request.includeLogs !== false) {
    let budget = MAX_TOTAL_LOG_BYTES;
    for (const [index, directory] of request.logDirectories.entries()) {
      for (const file of await logFiles(directory)) {
        if (budget <= 0) break;
        const info = await fs.lstat(file).catch(() => undefined);
        if (!info?.isFile() || info.isSymbolicLink()) continue;
        const sliceSize = Math.min(info.size, MAX_LOG_FILE_BYTES, budget);
        if (sliceSize <= 0) continue;
        const handle = await fs.open(file, 'r');
        try {
          const buf = Buffer.alloc(sliceSize);
          // Read tail of oversized log files so the most recent errors are preserved.
          const offset = Math.max(0, info.size - sliceSize);
          const { bytesRead } = await handle.read(buf, 0, sliceSize, offset);
          const redacted = Buffer.from(
            redactFeedbackText(buf.subarray(0, bytesRead).toString('utf8'), request.activeSecrets),
            'utf8',
          );
          const relZipPath = path.relative(directory, file).replaceAll('\\', '/');
          zip.addBuffer(redacted, `logs/${index + 1}-${path.basename(directory)}/${relZipPath}`);
          budget -= bytesRead;
        } finally {
          await handle.close();
        }
      }
    }
  }
  const writing = pipeline(zip.outputStream as Readable, createWriteStream(target, { mode: 0o600 }));
  zip.end();
  await writing;
  return target;
}
