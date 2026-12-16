import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, mkdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DesktopRegistry } from '../apps/desktop/main/app/desktops';
import { desktopColors } from '../packages/shared/ipc/desktops';

describe('DesktopRegistry single-desktop storage', () => {
  it('merges a legacy 3-desktop desktops.json into 1 entry pointing at the most recent valid project while preserving sibling project/asset/chat files', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'openkino-single-desktop-'));
    try {
      // Seed sibling directories to verify upgrade never touches projects, assets, or chats.
      mkdirSync(path.join(root, 'projects'), { recursive: true });
      mkdirSync(path.join(root, 'assets'), { recursive: true });
      mkdirSync(path.join(root, 'agent', 'chats'), { recursive: true });
      writeFileSync(path.join(root, 'projects', 'proj-a.json'), '{"id":"proj-a"}');
      writeFileSync(path.join(root, 'projects', 'proj-b.json'), '{"id":"proj-b"}');
      writeFileSync(path.join(root, 'assets', 'asset-1.png'), 'png-bytes');
      writeFileSync(path.join(root, 'agent', 'chats', 'chat-1.json'), '{"id":"chat-1"}');

      const id1 = randomUUID();
      const id2 = randomUUID();
      const id3 = randomUUID();
      writeFileSync(
        path.join(root, 'desktops.json'),
        JSON.stringify({
          version: 2,
          desktops: [
            { id: id1, number: 1, name: '桌面 01', color: desktopColors[0], projectId: 'proj-deleted' },
            { id: id2, number: 2, name: '桌面 02', color: desktopColors[1], projectId: 'proj-older' },
            { id: id3, number: 3, name: '剪辑台', color: desktopColors[2], projectId: 'proj-newest' },
          ],
        }),
      );

      const registry = new DesktopRegistry(root);
      await registry.initialize();
      const merged = await registry.reconcileSingle(['proj-newest', 'proj-older'], 'proj-fallback');

      expect(merged).toEqual({
        id: id3,
        number: 1,
        name: '剪辑台',
        color: desktopColors[2],
        projectId: 'proj-newest',
      });
      expect(registry.all()).toHaveLength(1);
      expect(registry.primary()).toEqual(merged);

      // Persisted desktops.json has strictly 1 entry.
      const saved = JSON.parse(readFileSync(path.join(root, 'desktops.json'), 'utf8'));
      expect(saved.version).toBe(2);
      expect(saved.desktops).toHaveLength(1);
      expect(saved.desktops[0]).toEqual(merged);

      // Sibling project, asset, and chat files remain untouched.
      expect(existsSync(path.join(root, 'projects', 'proj-a.json'))).toBe(true);
      expect(existsSync(path.join(root, 'projects', 'proj-b.json'))).toBe(true);
      expect(existsSync(path.join(root, 'assets', 'asset-1.png'))).toBe(true);
      expect(existsSync(path.join(root, 'agent', 'chats', 'chat-1.json'))).toBe(true);

      // Simulate restart after switching to proj-older.
      await registry.update(merged.id, { projectId: 'proj-older' });
      const restarted = new DesktopRegistry(root);
      await restarted.initialize();
      const recovered = await restarted.reconcileSingle(['proj-newest', 'proj-older'], 'proj-fallback');
      expect(recovered.id).toBe(id3);
      expect(recovered.number).toBe(1);
      expect(recovered.projectId).toBe('proj-older');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('normalizes default multi-desktop name (桌面 02 -> 桌面 01) and falls back when all legacy projects are gone', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'openkino-single-desktop-fallback-'));
    try {
      const id2 = randomUUID();
      writeFileSync(
        path.join(root, 'desktops.json'),
        JSON.stringify({
          version: 2,
          desktops: [
            { id: id2, number: 2, name: '桌面 02', color: desktopColors[1], projectId: 'gone-1' },
            { id: randomUUID(), number: 3, name: '桌面 03', color: desktopColors[2], projectId: 'gone-2' },
          ],
        }),
      );

      const registry = new DesktopRegistry(root);
      await registry.initialize();
      const merged = await registry.reconcileSingle(['proj-home'], 'proj-home');
      expect(merged).toEqual({
        id: id2,
        number: 1,
        name: '桌面 01',
        color: desktopColors[1],
        projectId: 'proj-home',
      });

      // ensurePrimary stays strictly 1 entry across repeated calls.
      const updated = await registry.ensurePrimary('proj-next');
      expect(updated.id).toBe(id2);
      expect(updated.projectId).toBe('proj-next');
      expect(registry.all()).toHaveLength(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
