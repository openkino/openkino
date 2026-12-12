import { afterEach, expect, it } from 'vitest';
import { AGENT_SOURCE_OPTIONS } from '../packages/shared/ipc/agent-source-options';
import { byokService } from '../packages/shared/ipc/byok';
import { configuredGeneration, generationModel } from '../packages/shared/models/generation-ui';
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
  expect(configuredGeneration('video',{provider:'fal',hasFalKey:false,imageModel:'openkino/nano-banana-3',videoModel:'openkino/magi-2'}).ratio).toBe('4:3');
  expect(AGENT_SOURCE_OPTIONS[0].models[0].label).toBe("Gateway renamed chat model");
  expect(openkinoModelSpec('openkino/magi-2')!.durations.at(-1)).toBe(29);
  expect(generationModel('video','openkino/magi-2')!.durations.at(-1)).toBe(29);
  expect(byokService('openkino').defaultVideoModels!.find(m=>m.id==='openkino/magi-2')!.maxDuration).toBe(29);
});
it('surfaces gateway errors without substituting the bundled catalog', async () => {
  await expect(fetchOpenkinoCatalog({apiKey: 'mock-session', fetchImpl: (async () => new Response('catalog rejected', {status: 503})) as typeof fetch})).rejects.toThrow('catalog rejected');
});
