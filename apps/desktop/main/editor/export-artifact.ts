// The Studio render, file copies and streaming hashes all run outside the
// project writer. Only identity checks on already verified bytes run at CAS.
import { createHash } from 'node:crypto';
import { constants, createReadStream, lstatSync, promises as fs } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { ToolRecoveryError } from '../../../../packages/shared/ipc/agent-tool-errors';
import { syncDirectory, syncFile } from '../app/durable-fs';
import { probe, runMedia } from '../media/media';
import type { FilmRead } from './film-host';

export const sha = (value: string) => createHash('sha256').update(value).digest('hex');
export const artifactSchema = z
  .object({
    ext: z.enum(['.mp4', '.mov', '.webm']),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    size: z.number().int().positive(),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    duration: z.number().positive(),
  })
  .strict();
export type Artifact = z.infer<typeof artifactSchema>;
export class InvalidArtifact extends Error {}
export const stale = (message: string) => new ToolRecoveryError('VERSION_CONFLICT', message);

function identity(file: string) {
  const s = lstatSync(file, { bigint: true });
  if (!s.isFile()) throw Error('Expected a regular file.');
  return [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join('/');
}

async function fingerprint(file: string) {
  const id = identity(file);
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  if (identity(file) !== id) throw Error('File changed during verification.');
  return { id, sha256: hash.digest('hex') };
}

const copy = async (from: string, to: string) => {
  // Canvas media may itself be a hard link. The render must own its bytes.
  await fs.mkdir(path.dirname(to), { recursive: true });
  await fs.copyFile(from, to, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
};

function references(doc: FilmRead['doc']) {
  const paths = new Set(['film.html']);
  for (const track of (doc as { tracks: { clips: { src: string }[]; captions?: { src: string } }[] }).tracks) {
    for (const clip of track.clips) paths.add(clip.src);
    if (track.captions?.src) paths.add(track.captions.src);
  }
  return paths;
}

/** Copy only timeline inputs for simple clips. HTML can name additional
 * local resources at runtime, so its snapshot includes the supporting tree. */
export async function filmSnapshot(dir: string, film: FilmRead, destination?: string) {
  const names = references(film.doc);
  // Page scripts, style URLs and LUT filters can reference files beyond
  // the clip and caption paths. Freeze their supporting tree as well.
  const supportingFiles =
    /url\s*\(/i.test(film.text) || [...names].some(name => name !== 'film.html' && /\.html?$/i.test(name));
  const files: [string, string][] = [];
  const checks = new Map<string, string>();
  const root = await fs.realpath(dir);
  if (!(await fs.lstat(dir)).isDirectory()) throw stale('A local film folder is required.');
  const visit = async (folder: string) => {
    for (const entry of await fs.readdir(path.join(dir, folder), { withFileTypes: true })) {
      if (entry.name === '.film' || (!folder && entry.name === 'exports') || entry.name.endsWith('.tmp')) continue;
      const name = path.join(folder, entry.name);
      if (entry.isDirectory()) await visit(name);
      else names.add(name.split(path.sep).join('/'));
    }
  };
  if (supportingFiles) await visit('');
  for (const name of [...names].sort()) {
    if (
      !name ||
      name.includes('\\') ||
      name.includes(':') ||
      name.split('/').some(p => !p || p === '..' || p === '.' || p === '.film')
    )
      throw stale('The film contains an unsupported media reference.');
    const file = path.join(dir, name);
    if ((await fs.realpath(file)) !== path.join(root, name))
      throw stale('Copy linked media into the project before exporting.');
    const id = identity(file);
    const target = destination ? path.join(destination, name) : file;
    if (destination) await copy(file, target);
    const info = await fingerprint(target);
    checks.set(file, id);
    files.push([name, info.sha256]);
    if (name === 'film.html' && info.sha256 !== sha(film.text))
      throw stale('The timeline changed while taking the snapshot.');
  }
  const validate = () => {
    for (const [file, id] of checks) {
      try {
        if (identity(file) === id) continue;
      } catch {
        /* A deleted file invalidates the snapshot as well. */
      }
      throw stale('The timeline or its media changed during export.');
    }
  };
  validate();
  return { digest: sha(JSON.stringify(files)), validate };
}

export async function registerArtifact(directory: string, source: string): Promise<Artifact> {
  const ext = artifactSchema.shape.ext.parse(path.extname(source).toLowerCase());
  const file = path.join(directory, 'artifact' + ext);
  const id = identity(source);
  await copy(source, file);
  if (identity(source) !== id) throw new InvalidArtifact('The exported video changed during import.');
  const stamp = identity(file);
  const { width, height, duration } = await probe(file);
  // A truncated video can still have a valid header. Decode before claiming a
  // recoverable artifact, then bind the proof to those exact bytes.
  await runMedia(
    'ffmpeg',
    ['-nostdin', '-v', 'error', '-xerror', '-i', file, '-map', '0:v:0', '-map', '0:a?', '-f', 'null', '-'],
    { timeoutMs: 0 },
  );
  const info = await fingerprint(file);
  if (info.id !== stamp) throw new InvalidArtifact('The exported video changed during verification.');
  const artifact = artifactSchema.parse({
    ext,
    sha256: info.sha256,
    size: (await fs.stat(file)).size,
    width,
    height,
    duration,
  });
  await syncFile(file);
  await syncDirectory(directory);
  return artifact;
}

export async function verifyArtifact(file: string, artifact: Artifact) {
  const invalid = () =>
    new InvalidArtifact('The verified export is missing or changed. Inspect it before starting a new export.');
  const info = await fingerprint(file).catch(() => {
    throw invalid();
  });
  if (info.sha256 !== artifact.sha256 || (await fs.stat(file)).size !== artifact.size) throw invalid();
  return () => {
    try {
      if (identity(file) === info.id) return;
    } catch {
      /* a removed file is invalid too */
    }
    throw invalid();
  };
}
