import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { CanvasNode } from '../../../../packages/shared/ipc/types';

export const ANALYSIS_INLINE_BYTES = 1_000_000;
const referenceSchema = z
  .object({
    kind: z.literal('openkino-analysis-reference'),
    schemaVersion: z.literal(1),
    file: z
      .string()
      .max(4096)
      .refine(
        file =>
          !path.isAbsolute(file) &&
          !file.includes('\\') &&
          !file.includes('\0') &&
          !file.includes(':') &&
          file.split('/').every(part => part !== '.' && part !== '..' && part.length > 0) &&
          file.endsWith('.analysis.json'),
        'Invalid analysis sidecar path',
      ),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    bytes: z.number().int().nonnegative(),
    summary: z.record(z.string(), z.unknown()),
  })
  .strict();
const digest = (text: string) => createHash('sha256').update(text).digest('hex');

export function analysisReference(text: string | undefined) {
  if (!text || !text.includes('"openkino-analysis-reference"')) return;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return;
  }
  if ((value as { kind?: string } | null)?.kind !== 'openkino-analysis-reference') return;
  return referenceSchema.parse(value);
}

/** Existing analysis sidecars are immutable. Only the compact, hash-bound
 * reference is placed in the editable text node; replacing text detaches it. */
export async function compactAnalysisText(file: string, text: string, assetDirectory: string) {
  if (Buffer.byteLength(text) <= ANALYSIS_INLINE_BYTES) return text;
  const root = await fs.realpath(assetDirectory),
    actual = await fs.realpath(file);
  if (path.dirname(actual) !== root || !(await fs.stat(actual)).isFile())
    throw Error('Analysis sidecar must be a project-owned file');
  const sha256 = digest(text);
  if (digest(await fs.readFile(actual, 'utf8')) !== sha256)
    throw Error('Analysis sidecar content changed before commit');
  const value = JSON.parse(text);
  const summary: Record<string, unknown> = { characters: text.length };
  // Bounded descriptive data only: never copy samples, curves, masks or metrics.
  for (const key of ['kind', 'schemaVersion', 'method', 'verdict', 'start', 'end', 'sampleFps']) {
    if (['string', 'number', 'boolean'].includes(typeof value[key]))
      summary[key] = typeof value[key] === 'string' ? value[key].slice(0, 200) : value[key];
  }
  if (Array.isArray(value.samples)) summary.samples = value.samples.length;
  // Keep only dependency identities for the existing synchronous live-status
  // check. Per-frame measurements and violation evidence stay in the sidecar.
  if (value.kind === 'openkino-quality-report') summary.binding = value.binding;
  const ref = referenceSchema.parse({
    kind: 'openkino-analysis-reference',
    schemaVersion: 1,
    file: path.basename(actual),
    sha256,
    bytes: Buffer.byteLength(text),
    summary,
  });
  return JSON.stringify(ref, null, 2);
}

/** Fail closed on missing, relocated or modified evidence, never use summary
 * JSON as analysis. Legacy inline nodes remain readable without migration. */
export async function readAnalysisText(
  node: Pick<CanvasNode, 'text'>,
  assetDirectory: string,
): Promise<string | undefined> {
  const ref = analysisReference(node.text);
  if (!ref) return node.text;
  const root = await fs.realpath(assetDirectory),
    file = await fs.realpath(path.join(root, ref.file));
  if (!file.startsWith(root + path.sep)) throw Error('Analysis sidecar escapes project assets');
  const stat = await fs.stat(file);
  if (!stat.isFile() || stat.size !== ref.bytes)
    throw Error('Analysis sidecar size changed; restore the original evidence');
  const text = await fs.readFile(file, 'utf8');
  if (digest(text) !== ref.sha256) throw Error('Analysis sidecar hash changed; restore the original evidence');
  return text;
}
