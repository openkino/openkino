import { readdir, readFile, unlink, link, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Run only on generated resources, before signing. Leave every public path intact.
export async function deduplicatePackagedFonts(resources) {
  const files = [];

  async function walk(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) await walk(file);
      else if (entry.isFile() && /\.(ttf|otf|ttc|woff2?)$/i.test(entry.name)) files.push(file);
    }
  }

  await walk(resources);
  const priority = file =>
    file.startsWith(path.join(resources, 'film/assets') + path.sep)
      ? 0
      : file.startsWith(path.join(resources, 'assets/fonts') + path.sep)
        ? 1
        : 2;
  files.sort((a, b) => priority(a) - priority(b) || a.localeCompare(b));
  const originals = new Map(),
    links = [];
  for (const file of files) {
    const bytes = await readFile(file);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const original = originals.get(sha256);
    if (!original) {
      originals.set(sha256, file);
      continue;
    }
    const currentStat = await stat(file),
      originalStat = await stat(original);
    if (currentStat.dev === originalStat.dev && currentStat.ino === originalStat.ino) continue;
    const target = path.relative(path.dirname(file), original);
    await unlink(file);
    // Regular files preserve Skill containment and the managed native font-home.
    await link(original, file);
    links.push({ file: path.relative(resources, file), target, bytes: bytes.length, sha256 });
  }
  return {
    fonts: files.length,
    unique: originals.size,
    savedBytes: links.reduce((sum, link) => sum + link.bytes, 0),
    links,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(await deduplicatePackagedFonts(path.resolve(process.argv[2]))));
}
