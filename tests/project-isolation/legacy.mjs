// Supplement the portable protocol tests with actual clients and servers
// built from the local Git baseline. This check requires the baseline object.
import { build } from 'esbuild';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

const baseline = '71a5843d2ca39bfe5a388342a726d2ecf6542b03';
export async function verifyLegacy(root, run, spec) {
  const oldServer = spec.id === 'T08-oldServer';
  const version = path.join(root, 'v1');
  await mkdir(version);
  const archive = path.join(root, 'baseline.tar');
  execFileSync('git', [
    'archive',
    '-o',
    archive,
    baseline,
    'apps/desktop/main',
    'packages/shared',
    'scripts/control',
    'scripts/build/creative-skill-files.mjs',
    'skills/registry.json',
    'package.json',
    'tsconfig.json',
  ]);
  execFileSync('tar', ['xf', archive, '-C', version]);
  const outfile = path.join(version, oldServer ? 'main.cjs' : 'canvas-control.cjs');
  await build({
    absWorkingDir: version,
    entryPoints: [oldServer ? 'apps/desktop/main/index.ts' : 'scripts/control/canvas-control.mjs'],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    outfile,
    minifySyntax: true,
    define: { 'import.meta.env.DEV': 'false', __OPENKINO_DISTRIBUTION__: 'false', __STUDIO_NATIVE_BUILD__: '{}' },
    external: ['electron', 'sharp', 'draco3dgltf', '@anthropic-ai/claude-agent-sdk', 'pdfjs-dist', '@napi-rs/canvas'],
  });
  await run(
    root,
    false,
    async ({ page, events, pid, port, call }) => {
      const inventory = await call('list_projects', {});
      const surface = await page.evaluate(() => ({
        supported: window.studio.projectActivity,
        visible: !!document.querySelector('[data-testid="task-center-toggle"]'),
      }));
      assert.deepEqual(surface, { supported: !oldServer, visible: !oldServer });
      assert.equal(inventory.capabilities?.targetProjectNavigation === true, !oldServer);
      const [{ projectId, windowId }] = inventory.windows;
      const cli = oldServer ? 'dist-electron/canvas-control.cjs' : outfile;
      const invoke = async (name, args) => {
        const { stdout } = await promisify(execFile)(process.execPath, [cli, 'call', name, JSON.stringify(args)], {
          timeout: 30000,
          env: { HOME: root, USERPROFILE: root, TMPDIR: root, STUDIO_DATA_DIR: root, PATH: '/usr/bin:/bin' },
        }).catch(error => {
          if (error.code === 1 && error.stdout) return error;
          throw error;
        });
        const reply = JSON.parse(stdout);
        return reply.structuredContent ?? JSON.parse(reply.content[0].text);
      };
      const y = await page.evaluate(() => window.studio.newProject('B'));
      const denied = await invoke('target_project', { projectId, access: 'read' });
      assert.equal(denied.code, 'PROJECT_NOT_OPEN');
      assert.equal(await page.evaluate(async () => (await window.studio.loadProject()).id), y.id);
      await page.evaluate(id => window.studio.selectProject(id), projectId);
      const { bindingId } = await invoke('target_project', { windowId, projectId, access: 'read' });
      assert.ok(bindingId);
      const result = await invoke('canvas_get_context', { bindingId, overview: true });
      const all = await events();
      const selection = all.filter(e => e.type === 'selection').map(e => e.projectId);
      assert.deepEqual(selection, [projectId, y.id, projectId]);
      const facts = { implicitOpens: selection.length - 3, matchedRead: result.projectId === projectId };
      assert.deepEqual(facts, spec.expect);
      assert.ok(!all.some(e => ['commit', 'createRequest', 'nativeFocus', 'show', 'showInactive'].includes(e.type)));
      console.log(JSON.stringify({ id: spec.id, baseline, pid, port, surface, facts, all }));
    },
    oldServer,
  );
}
