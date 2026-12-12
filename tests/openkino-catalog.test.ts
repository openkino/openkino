import { assertProject, createNode, createProject, normalizeProject } from '../packages/shared/domain/domain';
import { afterEach, expect, it } from 'vitest';
import { AGENT_SOURCE_OPTIONS } from '../packages/shared/ipc/agent-source-options';
import { openkinoCloud } from '../packages/shared/ipc/openkino-cloud';
import { buildOpenkinoMediaInput, configuredGeneration, generationModel, generationPreflightIssue } from '../packages/shared/models/generation-ui';
import { openkinoModelSpec } from '../packages/shared/models/openkino-models';
import snapshot from '../packages/shared/models/openkino-catalog.snapshot.json';
import { openkinoCatalog, setOpenkinoCatalog, type OpenkinoCatalog } from '../packages/shared/models/openkino-catalog';
import { fetchOpenkinoCatalog } from '../apps/desktop/main/generation/openkino-catalog';
afterEach(() => setOpenkinoCatalog(snapshot as OpenkinoCatalog));
it('ships gateway capabilities including NB3-ext and the audited duration ranges', () => {
  const models = openkinoCatalog().data;
  expect(models.find(m => m.id === 'nano-banana-3-ext')?.capabilities?.max_n).toBe(1);
  expect(models.find(m => m.id === 'magi-2')?.capabilities?.max_duration_sec).toBe(30);
  expect(models.find(m => m.id === 'happywan')?.capabilities?.max_duration_sec).toBe(45);
  expect(models.find(m => m.id === 'kling-4.0')?.capabilities?.supports_keyframes).toBe(true);
});
it('reads the gateway model contract and updates the shared source', async () => {
  const catalog = structuredClone(snapshot) as OpenkinoCatalog;
  catalog.data.find(m => m.id === 'magi-2')!.capabilities!.max_duration_sec = 29;
  catalog.data.find(m => m.id === 'magi-2')!.capabilities!.default_aspect_ratio = '4:3';
  catalog.data.find(m => m.kind === 'chat')!.name = 'Gateway renamed chat model';
  await fetchOpenkinoCatalog({ apiKey: 'mock-session', fetchImpl: (async (url, init) => {
    expect(url).toBe('https://desktop.openkino.app/v1/models');
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer mock-session');
    return Response.json(catalog);
  }) as typeof fetch });
  expect(openkinoCatalog()).toEqual(catalog);
  expect(configuredGeneration('video',{provider:'openkino',imageModel:'openkino/nano-banana-3',videoModel:'openkino/magi-2'}).ratio).toBe('4:3');
  expect(AGENT_SOURCE_OPTIONS[0].models[0].label).toBe("Gateway renamed chat model");
  expect(openkinoModelSpec('openkino/magi-2')!.durations.at(-1)).toBe(29);
  expect(generationModel('video','openkino/magi-2')!.durations.at(-1)).toBe(29);
  expect(openkinoCloud.defaultVideoModels!.find(m=>m.id==='openkino/magi-2')!.maxDuration).toBe(29);
});
it('surfaces gateway errors without substituting the bundled catalog', async () => {
  await expect(fetchOpenkinoCatalog({apiKey: 'mock-session', fetchImpl: (async () => new Response('catalog rejected', {status: 503})) as typeof fetch})).rejects.toThrow('catalog rejected');
});

it('uses refreshed reference limits for Agent presets, request preflight and keyframe guidance', () => {
  const catalog = structuredClone(snapshot) as OpenkinoCatalog;
  const nb = catalog.data.find(m => m.id === 'nano-banana-3-ext')!.capabilities!;
  nb.max_document_refs = 1;
  nb.max_video_refs = 1;
  catalog.data.find(m => m.id === 'kling-4.0')!.capabilities!.max_keyframes = 1;
  setOpenkinoCatalog(catalog);

  const config = {provider: 'openkino' as const, model: 'openkino/nano-banana-3-ext', mode: '标准', ratio: '1:1', resolution: '2K', duration: 0, count: 1};
  expect(generationModel('image', config.model)).toMatchObject({maxDocuments: 1, maxVideos: 1});
  const urls = ['https://example.org/a', 'https://example.org/b'];
  expect(generationPreflightIssue('image', {...config, parameters: {document_urls: urls}}, 'cover', [], {})).toContain('1 份参考文档');
  expect(generationPreflightIssue('image', {...config, parameters: {video_url: urls}}, 'cover', [], {})).toContain('1 段参考视频');
  expect(buildOpenkinoMediaInput('image', 'cover', {...config, parameters: {document_urls: [urls[0]]}}, [])).toMatchObject({document_urls: [urls[0]]});

  const kling = {...config, model: 'openkino/kling-4.0', mode: '关键帧', duration: 5, resolution: '720p'};
  const frames = ['first', 'middle', 'extra'].map(dataUri => ({kind: 'image' as const, dataUri}));
  expect(() => buildOpenkinoMediaInput('video', 'pan', kling, frames)).toThrow('至多 1 张中间帧');
});

it.each([['byok', 'openkino/nano-banana-3'], ['fal', 'fal-ai/flux/schnell']])('opens a saved %s project and blocks retired submissions', (provider, model) => {
  const project = createProject('Legacy');
  const node = createNode('image');
  project.nodes.push(node);
  const saved = JSON.parse(JSON.stringify(project));
  Object.assign(saved.nodes[0].config, { provider, model });
  const loaded = normalizeProject(saved);
  assertProject(loaded);
  expect(generationPreflightIssue('image', loaded.nodes[0].config!, 'test', [], {})).toBe('该模型来源已下线，请重新选择模型');
});
