import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { applyCommand, createNode } from '../packages/shared/domain/domain';
import { ProjectStore } from '../apps/desktop/main/canvas/storage';
import { GenerationService } from '../apps/desktop/main/generation/providers';
import { CloudError } from '../apps/desktop/main/generation/cloud-transport';
import {
  CONTENT_REJECTED,
  STATUS_ROUTE,
  cloudFailureCategory,
  isContentRejection,
  labelCloudFailure,
} from '../apps/desktop/main/generation/cloud-failure';
import {
  OpenkinoMediaClient,
  openkinoResumeHandle,
  openkinoStatusFallbackUrl,
  openkinoStatusUrl,
  openkinoTaskStatusUrl,
} from '../apps/desktop/main/generation/openkino-cloud-client';
import { OPENKINO_MODEL_SPECS } from '../packages/shared/models/openkino-models';

const BASE = 'https://desktop.openkino.app/v1';

/** The wire mode each composer mode sends (generation-ui.ts buildOpenkinoMediaInput). */
const WIRE_MODE: Record<string, Record<string, unknown>> = {
  全能参考: { omni_reference_task_type: 'reference', image_urls: ['https://media.openkino.app/ref.png'] },
  标准: {},
  首尾帧: {
    first_frame_image: 'https://media.openkino.app/a.png',
    last_frame_image: 'https://media.openkino.app/b.png',
  },
  首帧: { first_frame_image: 'https://media.openkino.app/a.png' },
  关键帧: { first_frame_image: 'https://media.openkino.app/a.png', image_urls: ['https://media.openkino.app/k.png'] },
  视频编辑: { omni_reference_task_type: 'edit', video_urls: ['https://media.openkino.app/src.mp4'], duration: 6 },
  视频续写: { omni_reference_task_type: 'extend', video_urls: ['https://media.openkino.app/src.mp4'], duration: 6 },
  视频配音: { video_urls: ['https://media.openkino.app/src.mp4'], target_language: 'en' },
};

const cases = Object.entries(OPENKINO_MODEL_SPECS).flatMap(([model, spec]) =>
  spec.modes.map(mode => ({ model, kind: spec.kind, mode })),
);

type Gateway = { calls: string[]; fetchImpl: typeof fetch };

/**
 * A gateway that issues `ok_task_<n>` ids. `kindRouteReads` decides whether the kind-specific status route can read a
 * task; when it cannot, it answers like the real gateway did for Kling 4.0 video edit (404 Invalid URL + hint).
 */
function gateway(kindRouteReads: (taskId: string) => boolean, kind: 'image' | 'video' | 'audio'): Gateway {
  const calls: string[] = [];
  let n = 0;
  const media =
    kind === 'video'
      ? { video_url: 'https://cdn.openkino.app/out.mp4' }
      : kind === 'audio'
        ? { audio_url: 'https://cdn.openkino.app/out.mp3' }
        : { url: 'https://cdn.openkino.app/out.png' };
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    calls.push(`${method} ${url}`);
    if (method === 'POST') {
      n += 1;
      return Response.json({ task_id: `ok_task_${n}`, status: 'submitted' }, { status: 202 });
    }
    const taskId = decodeURIComponent(url.split('/').pop()!);
    const generic = url === openkinoTaskStatusUrl(BASE, taskId);
    if (!generic && !kindRouteReads(taskId)) {
      const path = new URL(url).pathname;
      return Response.json(
        {
          error: {
            message: `Invalid URL (GET ${path}) To query an async task, use GET /v1/tasks/${taskId} instead.`,
            type: 'invalid_request_error',
          },
        },
        { status: 404 },
      );
    }
    return Response.json({ id: taskId, status: 'succeeded', data: [media] });
  }) as typeof fetch;
  return { calls, fetchImpl };
}

describe('OpenKino Cloud task status routes', () => {
  it('covers every catalog model and mode', () => {
    expect(cases.length).toBeGreaterThan(30);
    expect(cases).toEqual(
      expect.arrayContaining([
        { model: 'openkino/kling-4.0', kind: 'video', mode: '视频编辑' },
        { model: 'openkino/kling-4.0', kind: 'video', mode: '视频续写' },
        { model: 'openkino/kling-4.0-flash', kind: 'video', mode: '视频编辑' },
        { model: 'openkino/magi-2', kind: 'video', mode: '全能参考' },
      ]),
    );
    for (const { mode, kind } of cases) if (kind === 'video') expect(WIRE_MODE).toHaveProperty(mode);
  });

  it.each(cases)('$model · $mode polls the kind route, else the generic task route', async ({ model, kind, mode }) => {
    // The kind route cannot read the task (as for Kling 4.0 video edit): the poll must move to /v1/tasks/:id.
    const { calls, fetchImpl } = gateway(() => false, kind);
    const client = new OpenkinoMediaClient('tok_test_session', { fetchImpl });
    const input = { _kind: kind, prompt: 'a test prompt', ...(kind === 'video' ? WIRE_MODE[mode] : {}) };
    const handle = await client.submit(model, input);
    expect(handle.requestId).toBe('ok_task_1');
    expect(handle.statusUrl).toBe(openkinoStatusUrl(BASE, kind, 'ok_task_1'));

    await expect(client.status(handle)).resolves.toEqual({ status: 'COMPLETED' });
    const gets = calls.filter(call => call.startsWith('GET '));
    if (kind === 'image') {
      // Image tasks already live on the generic route.
      expect(gets).toEqual([`GET ${BASE}/tasks/ok_task_1`]);
    } else {
      expect(gets).toEqual([`GET ${openkinoStatusUrl(BASE, kind, 'ok_task_1')}`, `GET ${BASE}/tasks/ok_task_1`]);
    }
    expect(handle.statusUrl).toBe(`${BASE}/tasks/ok_task_1`);
  });

  it('keeps polling the kind route while it reads the task (MAGI-2 reference)', async () => {
    const { calls, fetchImpl } = gateway(() => true, 'video');
    const client = new OpenkinoMediaClient('tok_test_session', { fetchImpl });
    const handle = await client.submit('openkino/magi-2', { _kind: 'video', prompt: 'x', ...WIRE_MODE['全能参考'] });
    await expect(client.status(handle)).resolves.toEqual({ status: 'COMPLETED' });
    expect(calls.filter(call => call.startsWith('GET '))).toEqual([`GET ${BASE}/videos/generations/ok_task_1`]);
    expect(handle.statusUrl).toBe(`${BASE}/videos/generations/ok_task_1`);
  });

  it('remembers the working route for later polls of the same task', async () => {
    const calls: string[] = [];
    let polls = 0;
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push(`${init?.method ?? 'GET'} ${url}`);
      if (init?.method === 'POST') return Response.json({ task_id: 'ok_task_edit' }, { status: 202 });
      if (url.includes('/videos/generations/'))
        return Response.json({ error: { message: 'Invalid URL' } }, { status: 404 });
      polls += 1;
      return polls === 1
        ? Response.json({ status: 'running' })
        : Response.json({ status: 'succeeded', data: [{ url: 'https://cdn.openkino.app/v.mp4' }] });
    }) as typeof fetch;
    const client = new OpenkinoMediaClient('tok_test_session', { fetchImpl });
    const handle = await client.submit('openkino/kling-4.0', { _kind: 'video', prompt: 'x', ...WIRE_MODE['视频编辑'] });
    await expect(client.status(handle)).resolves.toEqual({ status: 'IN_PROGRESS' });
    await expect(client.status(handle)).resolves.toEqual({ status: 'COMPLETED' });
    expect(calls.filter(call => call.startsWith('GET '))).toEqual([
      `GET ${BASE}/videos/generations/ok_task_edit`,
      `GET ${BASE}/tasks/ok_task_edit`,
      `GET ${BASE}/tasks/ok_task_edit`,
    ]);
  });

  it('recovers a resumed (persisted) Kling edit task through the generic route', async () => {
    const { calls, fetchImpl } = gateway(() => false, 'video');
    const client = new OpenkinoMediaClient('tok_test_session', { fetchImpl });
    const id = 'ok_task_91c22a66-7420-4a40-b687-f32cc947cde3';
    const handle = openkinoResumeHandle(id, 'video', 'openkino/kling-4.0');
    expect(handle.statusUrl).toBe(`${BASE}/videos/generations/${id}`);
    await expect(client.status(handle)).resolves.toEqual({ status: 'COMPLETED' });
    expect(calls).toEqual([`GET ${BASE}/videos/generations/${id}`, `GET ${BASE}/tasks/${id}`]);
  });

  it('encodes task ids in every route', () => {
    expect(openkinoStatusUrl(`${BASE}/`, 'video', 'ok:1.0')).toBe(`${BASE}/videos/generations/ok%3A1.0`);
    expect(openkinoStatusUrl(BASE, 'audio', 'ok:1.0')).toBe(`${BASE}/music/tasks/ok%3A1.0`);
    expect(openkinoStatusUrl(BASE, 'image', 'ok:1.0')).toBe(`${BASE}/tasks/ok%3A1.0`);
    expect(openkinoTaskStatusUrl(`${BASE}/`, 'ok:1.0')).toBe(`${BASE}/tasks/ok%3A1.0`);
  });

  it('falls back only for a route miss on a non-generic route', () => {
    const miss = new CloudError('Invalid URL', 'HTTP_404');
    expect(openkinoStatusFallbackUrl(miss, `${BASE}/videos/generations/t`, BASE, 't')).toBe(`${BASE}/tasks/t`);
    expect(openkinoStatusFallbackUrl(new CloudError('x', 'HTTP_405'), `${BASE}/music/tasks/t`, BASE, 't')).toBe(
      `${BASE}/tasks/t`,
    );
    expect(openkinoStatusFallbackUrl(miss, `${BASE}/tasks/t`, BASE, 't')).toBeUndefined();
    expect(
      openkinoStatusFallbackUrl(new CloudError('busy', 'HTTP_503'), `${BASE}/videos/generations/t`, BASE, 't'),
    ).toBeUndefined();
    expect(openkinoStatusFallbackUrl(new Error('x'), `${BASE}/videos/generations/t`, BASE, 't')).toBeUndefined();
  });

  it('reports a status route that cannot read the task as an OpenKino API fault, not a content issue', async () => {
    const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) =>
      init?.method === 'POST'
        ? Response.json({ task_id: 'ok_task_lost' }, { status: 202 })
        : Response.json({ error: { message: 'Invalid URL' } }, { status: 404 })) as typeof fetch;
    const client = new OpenkinoMediaClient('tok_test_session', { fetchImpl });
    const handle = await client.submit('openkino/kling-4.0', { _kind: 'video', prompt: 'x', ...WIRE_MODE['视频编辑'] });
    const error = await client.status(handle).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CloudError);
    expect((error as CloudError).code).toBe(STATUS_ROUTE);
    expect(cloudFailureCategory(error)).toBe('service');
    expect(labelCloudFailure(error, (error as CloudError).message)).toMatch(/^OpenKino 工具\/接口故障（不是内容问题/);
  });

  it('tells a content refusal from a generic upstream failure', async () => {
    const respond = (body: Record<string, unknown>) =>
      (async (_input: RequestInfo | URL, init?: RequestInit) =>
        init?.method === 'POST'
          ? Response.json({ task_id: 'ok_task_x' }, { status: 202 })
          : Response.json(body)) as typeof fetch;
    const poll = async (body: Record<string, unknown>) => {
      const client = new OpenkinoMediaClient('tok_test_session', { fetchImpl: respond(body) });
      const handle = await client.submit('openkino/kling-4.0', {
        _kind: 'video',
        prompt: 'x',
        ...WIRE_MODE['视频编辑'],
      });
      return client.status(handle).catch((e: unknown) => e as CloudError);
    };
    const refused = await poll({ status: 'failed', error: { message: 'The input video failed content moderation.' } });
    expect((refused as CloudError).code).toBe(CONTENT_REJECTED);
    expect(labelCloudFailure(refused, 'm')).toMatch(/^内容被拒/);
    const refusedZh = await poll({ status: 'failed', error: '提示词包含敏感内容，审核未通过' });
    expect((refusedZh as CloudError).code).toBe(CONTENT_REJECTED);
    const plain = await poll({ status: 'failed', error: { message: 'Upstream timeout while rendering' } });
    expect((plain as CloudError).code).toBe('PROVIDER');
    expect(labelCloudFailure(plain, 'm')).toBe('m');
  });

  it('marks a submit refused on content grounds as content-rejected', async () => {
    const fetchImpl = (async () =>
      Response.json(
        { error: { message: 'Prompt violates our content policy', code: 'content_policy_violation' } },
        { status: 400 },
      )) as typeof fetch;
    const client = new OpenkinoMediaClient('tok_test_session', { fetchImpl });
    const error = await client.submit('openkino/kling-4.0', { _kind: 'video', prompt: 'x' }).catch((e: unknown) => e);
    expect((error as CloudError).code).toBe(CONTENT_REJECTED);
    const balance = await new OpenkinoMediaClient('tok_test_session', {
      fetchImpl: async () => Response.json({ error: { message: 'Insufficient account balance.' } }, { status: 402 }),
    })
      .submit('openkino/kling-4.0', { _kind: 'video', prompt: 'x' })
      .catch((e: unknown) => e);
    expect((balance as CloudError).code).toBe('PROVIDER');
    expect(cloudFailureCategory(balance)).toBe('other');
  });

  it('classifies failures', () => {
    expect(isContentRejection('Invalid URL (GET /v1/videos/generations/x)')).toBe(false);
    expect(isContentRejection('NSFW content detected')).toBe(true);
    expect(cloudFailureCategory(new CloudError('x', 'HTTP_502'))).toBe('service');
    expect(cloudFailureCategory(new CloudError('x', 'PROTOCOL'))).toBe('service');
    expect(cloudFailureCategory(new TypeError('fetch failed'))).toBe('service');
    expect(cloudFailureCategory(new CloudError('x', 'HTTP_422'))).toBe('other');
    expect(cloudFailureCategory(new Error('x'))).toBe('other');
  });
});

describe('generation task errors say whose fault a failure is', () => {
  const roots: string[] = [];
  const services: GenerationService[] = [];
  afterEach(async () => {
    for (const service of services.splice(0)) await service.dispose();
    for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
  });

  async function runImageTask(poll: () => Response) {
    const root = await mkdtemp(path.join(os.tmpdir(), 'ok-status-label-'));
    roots.push(root);
    const store = new ProjectStore(root);
    await store.initialize();
    const node = createNode('image');
    node.prompt = 'a lighthouse at dusk';
    node.config = {
      provider: 'openkino',
      model: 'openkino/nano-banana-3',
      mode: '标准',
      ratio: '1:1',
      resolution: '1K',
      duration: 0,
      count: 1,
    };
    await store.updateDocument(store.current.id, p => applyCommand(p, { type: 'create_node', node }));
    const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) =>
      init?.method === 'POST' ? Response.json({ task_id: 'ok_task_label' }, { status: 202 }) : poll()) as typeof fetch;
    const service = new GenerationService(store, root, {
      openkinoSessionToken: () => 'tok_label',
      openkinoClientFactory: token => new OpenkinoMediaClient(token, { fetchImpl }),
      pollIntervalMs: 1,
    });
    services.push(service);
    const task = await service.generate(node.id, true);
    return service.waitForTask(task.id, store.current.id);
  }

  it('labels a content refusal and fails the task for good', async () => {
    const task = await runImageTask(() =>
      Response.json({ status: 'failed', error: { message: 'Image rejected by safety system' } }),
    );
    expect(task.status).toBe('failed');
    expect(task.error).toMatch(/^内容被拒（平台审核未通过/);
    expect(task.error).toContain('Image rejected by safety system');
  });

  it('labels a status route fault as an OpenKino tooling/API fault and keeps the task recoverable', async () => {
    const task = await runImageTask(() => Response.json({ error: { message: 'Invalid URL' } }, { status: 404 }));
    expect(task.status).toBe('interrupted');
    expect(task.providerRequestId).toBe('ok_task_label');
    expect(task.error).toMatch(/^OpenKino 工具\/接口故障（不是内容问题/);
    expect(task.error).not.toContain('内容被拒');
  });
});
