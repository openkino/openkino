// Independent Node process. No network client, renderer or Electron instance.
import { promises as fs } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { ProjectStore } from '../../apps/desktop/main/canvas/storage';
import { manifest } from './runtime-manifest';

async function run() {
  const [, , root, projectId, mode] = process.argv;
  const offline = () => {
    throw Error('Unexpected request during cold read');
  };
  globalThis.fetch = offline;
  if (mode === 'interrupt') {
    const rename = fs.rename;
    fs.rename = async (from, to) => {
      if (to === path.join(root, 'projects', projectId + '.json')) {
        // Stop at the real commit boundary. The original must remain readable.
        const backup = await fs.readFile(to + '.pre-pop');
        if (!backup.equals(await fs.readFile(to))) throw Error('Primary already changed');
        await fs.writeFile(
          path.join(root, 'interrupt.json'),
          JSON.stringify({
            pid: process.pid,
            projectId,
            phase: 'beforePrimaryRename',
            backupHash: createHash('sha256').update(backup).digest('hex'),
            nextStatus: JSON.parse(await fs.readFile(from, 'utf8')).tasks[0].status,
          }),
        );
        process.exit(86);
      }
      return rename(from, to);
    };
  }
  const store = new ProjectStore(root);
  await store.initialize();
  if (mode === 'interrupt') throw Error('Upgrade never reached the primary rename');
  const reader = await store.runtimes.acquire(projectId, 'query');
  try {
    const result = await manifest(store, reader.read(), offline);
    console.log(JSON.stringify({ pid: process.pid, result }));
  } finally {
    reader.release();
    await store.runtimes.disposeIdle(projectId);
  }
}

void run();
