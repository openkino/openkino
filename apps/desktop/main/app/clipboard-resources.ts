import { ClipboardItem, clipboard } from 'electron';
import { mkdir, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { assetCopier } from '../media/media';

export type ClipboardResource =
  | { kind: 'nodes' }
  | { kind: 'files'; paths: string[] }
  | { kind: 'image'; mime: string; data: Buffer }
  | { kind: 'text'; text: string }
  | { kind: 'empty' };

const fileNamesType = 'electron application/osclipboard;format="NSFilenamesPboardType"';
export const canvasNodesClipboardType = 'web application/x-canvas-studio-nodes';

// Asset files are stored under opaque ids; Finder should paste them under the names users see on the canvas.
// Each copy stages into its own folder and drops older ones; APFS clones keep this free of extra disk use.
export async function stageClipboardFiles(
  root: string,
  sequence: number,
  files: { path: string; name: string }[],
): Promise<string[]> {
  const directory = path.join(root, String(sequence));
  await mkdir(directory, { recursive: true });
  for (const entry of await readdir(root))
    if (entry !== String(sequence)) await rm(path.join(root, entry), { recursive: true, force: true });
  const used = new Set<string>();
  const staged: string[] = [];
  for (const file of files) {
    const ext = path.extname(file.path);
    // Node titles are free text: "Scene 1.5" keeps its dot, only a matching file extension is dropped.
    // Sanitize all Windows-illegal filename chars (e.g. ":" in "16:9" or "00:12") and trailing dots/spaces.
    const label = file.name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '-').replace(/[. ]+$/, '');
    const base =
      (label.toLowerCase().endsWith(ext.toLowerCase()) ? label.slice(0, label.length - ext.length) : label) ||
      'untitled';
    let name = base + ext;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base} (${n})${ext}`;
    used.add(name.toLowerCase());
    const target = path.join(directory, name);
    await assetCopier.copy(file.path, target);
    staged.push(target);
  }
  return staged;
}

export async function writeClipboardResource(sequence: number, files: string[], text?: string): Promise<void> {
  const data: Record<string, Blob> = {
    [canvasNodesClipboardType]: new Blob([String(sequence)], { type: canvasNodesClipboardType }),
  };
  if (files.length) {
    // macOS: Electron expands text/uri-list into one public.file-url pasteboard item per file
    // (plus NSFilenamesPboardType), which is what Finder pastes as real files.
    const urls = files.map(file => pathToFileURL(file).href).join('\r\n') + '\r\n';
    data['text/uri-list'] = new Blob([urls], { type: 'text/uri-list' });
  } else if (text !== undefined) {
    data['text/plain'] = new Blob([text], { type: 'text/plain' });
  }
  await clipboard.write([new ClipboardItem(data) as unknown as Electron.ClipboardItem]);
}

function filePathsFromUriList(value: string) {
  return value
    .split(/\r?\n/)
    .filter(line => line && !line.startsWith('#'))
    .map(line => new URL(line))
    .filter(url => url.protocol === 'file:')
    .map(url => fileURLToPath(url));
}

function filePathsFromNames(value: string) {
  return [...value.matchAll(/<string>(.*?)<\/string>/gs)].map(match =>
    match[1]
      .replaceAll('&amp;', '&')
      .replaceAll('&lt;', '<')
      .replaceAll('&gt;', '>')
      .replaceAll('&quot;', '"')
      .replaceAll('&apos;', "'"),
  );
}

export async function readClipboardResource(hasCanvasNodes: () => Promise<boolean>): Promise<ClipboardResource> {
  if (await hasCanvasNodes()) return { kind: 'nodes' };

  const items = await clipboard.read();
  const files = [] as string[];
  for (const item of items) {
    if (item.types.includes('text/uri-list')) {
      files.push(...filePathsFromUriList(await ((await item.getType('text/uri-list')) as Blob).text()));
    }
    if (item.types.includes(fileNamesType)) {
      files.push(...filePathsFromNames(await ((await item.getType(fileNamesType)) as Blob).text()));
    }
  }
  if (files.length) return { kind: 'files', paths: [...new Set(files)] };

  for (const item of items) {
    const mime = item.types.find(type => type.startsWith('image/'));
    if (mime)
      return { kind: 'image', mime, data: Buffer.from(await ((await item.getType(mime)) as Blob).arrayBuffer()) };
  }

  for (const item of items) {
    if (item.types.includes('text/plain'))
      return { kind: 'text', text: await ((await item.getType('text/plain')) as Blob).text() };
  }
  return { kind: 'empty' };
}
