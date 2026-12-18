// Create portable synthetic data through the real disk stores. Both projects
// intentionally have the same name, chat title and reference IDs.
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { board } from './marquee-check.mjs';
import { spec } from './desktop.mjs';
export async function seed(root, profile, scenario) {
  const { ProjectStore, ChatStore, createNode, defaultConfig } = createRequire(import.meta.url)(
    join(root, 'head/agent.cjs'),
  );
  const store = new ProjectStore(profile),
    chats = new ChatStore(profile);
  const f = spec.fixtures,
    files = JSON.parse(readFileSync(join(root, 'samples.json')));
  mkdirSync(join(profile, 'settings'), { recursive: true });
  writeFileSync(join(profile, 'settings', 'desktop-language.json'), JSON.stringify(spec.environment.locale));
  const [a, b] = f.引用.nodeIds;
  const primary = (await store.initialize('Twin')).id,
    other = (await store.create('Twin')).id;
  const layout = board(
    { ...spec.cases.find(c => c.id === 'R04-R14A'), params: { zoom: scenario === 'BUSY' ? 0.1 : 0.14, holdMs: 2050 } },
    'real',
    f.选区,
    spec.environment.viewportCssPx,
  );
  const ids = { primary, other, layout };
  for (const pid of [primary, other]) {
    const second = pid === other;
    const cid = (await chats.createChat(pid, 'codex-local', 'offline')).sessionId;
    ids[pid] = cid;
    await chats.rename(pid, cid, 'Twin chat');
    await chats.setNativeSession(pid, cid, 'codex-local', 'offline');
    const node = (kind, id, title, x, y, data) => ({ ...createNode(kind, x, y), id, title, ...data });
    const image = randomUUID(),
      video = randomUUID();
    const asset = (id, kind, file, width, height) => ({
      id,
      kind,
      name: file,
      path: join(store.assetDirectory, file),
      width,
      height,
      source: 'import',
      createdAt: new Date().toISOString(),
      url: 'studio-media://asset/' + id,
    });
    const picture = asset(image, 'image', image + '.png', 64, 64);
    const clip = { ...asset(video, 'video', video + '.mp4', 640, 360), duration: f.视频.durationSec };
    writeFileSync(picture.path, Buffer.from(files[+second].data, 'base64'));
    copyFileSync(join(root, 'clock.mp4'), clip.path);
    await store.update(pid, p => {
      p = structuredClone(p);
      p.name = 'Twin';
      p.viewport = { x: 0, y: 0, zoom: 1 };
      const [, gy, gw, gh] = f.绘制.groupWorldRect;
      p.nodes = [
        node('text', a, f.引用.sameLabel, 900, 90, { text: (second ? 'Other' : 'Main') + ' A', width: 190 }),
        node('text', b, f.引用.sameLabel, 900, 350, { text: (second ? 'Other' : 'Main') + ' B', width: 190 }),
        node('group', 'group', 'Large group', -gw + 42, gy, { width: gw, height: gh }),
        node('text', 'legacy', 'Legacy', 280, 112, {
          width: 450,
          height: 112,
          config: { ...defaultConfig('text'), provider: 'mock', model: 'Mock Text' },
          prompt: 'Keep this prompt',
          text: 'Keep original body',
        }),
        node('image', 'picture', 'History picture', -1300, 200, { assetId: image }),
        node('video', 'source', 'Source video', 260, 445, { assetId: video, width: 500, height: 281.25 }),
        ...[0, 1].map(j =>
          node('video', 'edit' + j, '剪辑 ' + (j + 1), -2100 - j * 1200, 160, {
            width: 640,
            height: 360,
            edit: { sources: ['source'], owner: 'edit' + j, projectId: randomUUID() },
          }),
        ),
        ...layout.nodes.map(r => node('text', r.id, r.id, r.x, r.y, { ...r, text: r.id })),
      ];
      p.edges = [
        { id: 'picture-edge', source: 'picture', target: 'legacy', role: 'reference' },
        { id: 'text-edge', source: a, target: 'legacy', role: 'reference' },
      ];
      p.assets = { [image]: picture, [video]: clip };
      p.revision++;
      return p;
    });
    const t = Date.now() - 500000;
    const append = (id, role, parts, extra = {}) =>
      chats.appendMessage(pid, cid, { id, role, parts, createdAt: t, ...extra });
    const text = (text, id = 'body') => ({ type: 'text', text, id });
    for (let n = 0; n < f.绘制.messageCount - 2; n++)
      await append('line' + n, n % 2 ? 'assistant' : 'user', [
        text((second ? 'Beta ' : 'Alpha ') + n + ' ' + '分镜和字幕的校验。'.repeat(5)),
      ]);
    const saved = await chats.saveAttachments(pid, cid, [files[+second]]);
    await append('legacy-user', 'user', [text(second ? 'B history' : 'A history')], {
      attachments: saved.map(({ path, mimeType, name }) => ({ path, mimeType, name })),
      references: [{ nodeId: a, label: f.引用.sameLabel }],
    });
    await append('old-reply', 'assistant', [
      text('History process', 'preface'),
      ...Array.from({ length: f.轮次.oldFailureCount }, (_, i) => ({
        id: 'failed-' + i,
        type: 'tool',
        status: 'error',
        name: 'read',
        input: { filePath: 'demo.txt' },
        output: 'offline failure ' + i,
        startedAt: t + 1000,
        endedAt: t + 2100,
      })),
      { ...text('Legacy answer'), endedAt: t + 1000 * f.轮次.oldDurationSec },
    ]);
  }
  await store.select(primary);
  await store.flush();
  return ids;
}
