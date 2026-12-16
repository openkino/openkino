import { promises as fs } from 'node:fs';
import path from 'node:path';

/** A client the user paired by running setup for it (written only by scripts/canvas-control-setup.mjs setPaired)
 *  edits without a per-connection prompt. The name is self-reported: the trust boundary is this Mac's user. */
export async function isPairedClient(dataRoot: string, clientName?: string): Promise<boolean> {
  if (!clientName) return false;
  let clients: string[];
  try {
    ({ clients } = JSON.parse(
      await fs.readFile(path.join(dataRoot, 'desktop-control', 'paired-clients.json'), 'utf8'),
    ));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
  // The client's own name leads with its id: "Codex", "claude-code"; Antigravity's agy calls itself "antigravity".
  const id = clientName.toLowerCase().split(/[^a-z0-9]+/)[0];
  return clients.includes(id === 'antigravity' ? 'agy' : id);
}
