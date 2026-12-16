import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { importCanvasFiles, importFilesSchema } from '../apps/desktop/main/canvas/canvas-import-files';
import { executable } from '../apps/desktop/main/media/media';
import { ProjectStore } from '../apps/desktop/main/canvas/storage';

it('marks an imported local video as an upload in the saved project', async () => {
  const root = await mkdtemp(join(tmpdir(), 'openkino-video-import-'));
  try {
    const path = join(root, 'clip.mp4');
    execFileSync(await executable('ffmpeg'), [
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=size=64x64:duration=1',
      '-c:v',
      'mpeg4',
      path,
    ]);
    const store = new ProjectStore(root);
    const project = await store.initialize();
    const input = importFilesSchema.parse({ operationId: 'video', paths: [path] });
    const { nodeIds } = await importCanvasFiles(store, project.id, input, 'video', () => {});
    const saved = await new ProjectStore(root).initialize();
    expect(saved.nodes.find(node => node.id === nodeIds[0])).toMatchObject({ kind: 'video', mediaOrigin: 'upload' });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
