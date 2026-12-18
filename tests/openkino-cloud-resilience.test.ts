import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { applyCommand, createNode } from '../packages/shared/domain/domain';
import { generationModel, generationPreflightIssue } from '../packages/shared/models/generation-ui';
import { canvasGenerationWorkflowGuidance } from '../packages/shared/domain/canvas-agent-guidance';
import { nodeActions } from '../packages/shared/domain/canvas-node-actions';
import { defaultCanvasGrant } from '../packages/shared/domain/canvas-agent';
import { CanvasAgentTools } from '../apps/desktop/main/agent/canvas-agent-tools';
import { openkinoAgentPrompt } from '../apps/desktop/main/agent/system-prompt';
import { SKILL_MANIFEST, syncSkills, type SkillFiles } from '../apps/desktop/main/agent/skill-install';
import { HistoryService } from '../apps/desktop/main/canvas/history';
import { ProjectStore } from '../apps/desktop/main/canvas/storage';
import { EditNodes } from '../apps/desktop/main/editor/edit-nodes';
import {
  editorToolCatalog,
  runEditorTool,
  type VideoEditorToolHost,
} from '../apps/desktop/main/editor/video-editor-tool';
import { OpenkinoMediaClient, StagedMediaCache } from '../apps/desktop/main/generation/openkino-cloud-client';
import { requestOpenkinoQuote } from '../apps/desktop/main/generation/openkino-quote';
import { GenerationService } from '../apps/desktop/main/generation/providers';
import { importAsset, runMedia } from '../apps/desktop/main/media/media';

const roots: string[] = [];
const services: GenerationService[] = [];
let sampleVideo: Buffer;
let sampleImage: Buffer;
let largePng: Buffer;

beforeAll(async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'openkino-resilience-fixture-'));
  try {
    const file = path.join(dir, 'clip.mp4');
    await runMedia('ffmpeg', [
      '-f',
      'lavfi',
      '-i',
      'color=c=navy:s=64x64:d=0.2',
      '-an',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      file,
    ]);
    sampleVideo = await readFile(file);
    sampleImage = await sharp({
      create: { width: 128, height: 128, channels: 3, background: { r: 40, g: 90, b: 160 } },
    })
      .png()
      .toBuffer();
    largePng = await sharp({
      create: { width: 3000, height: 2000, channels: 3, background: { r: 22, g: 130, b: 185 } },
    })
      .png({ compressionLevel: 0 })
      .toBuffer();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

afterEach(async () => {
  for (const service of services.splice(0)) await service.dispose();
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function makeStore(prefix: string) {
  const root = await mkdtemp(path.join(os.tmpdir(), prefix));
  roots.push(root);
  const store = new ProjectStore(root);
  await store.initialize();
  return { root, store };
}

async function addImageRefNode(root: string, store: ProjectStore, bytes: Buffer, name: string) {
  const src = path.join(root, name);
  await writeFile(src, bytes);
  const asset = await importAsset(src, store.assetDirectory, 'import');
  const refNode = createNode('image');
  refNode.title = name;
  refNode.assetId = asset.id;
  await store.updateDocument(store.current.id, p =>
    applyCommand(p, {
      type: 'batch',
      commands: [
        { type: 'add_asset', asset },
        { type: 'create_node', node: refNode },
      ],
    }),
  );
  return { refNode, asset };
}

describe('OpenKino 0.1.5 cloud generation resilience', () => {
  it('#1 + #5: sends Idempotency-Key, retries transient poll 502/503, persists real ID, and resumes even after restart & node deletion', async () => {
    const { root, store } = await makeStore('ok-resume-');
    const node = createNode('video');
    node.prompt = 'dawn harbor';
    node.config = {
      provider: 'openkino',
      model: 'openkino/seedance-2.5',
      mode: '全能参考',
      ratio: '16:9',
      resolution: '720p',
      duration: 5,
      count: 1,
    };
    await store.updateDocument(store.current.id, p => applyCommand(p, { type: 'create_node', node }));

    const postHeaders: Array<string | null> = [];
    let pollCalls = 0;
    let allowComplete = false;
    const fetchImpl: typeof fetch = async (url, init) => {
      const target = String(url);
      if (target === 'https://desktop.openkino.app/v1/videos/generations' && init?.method === 'POST') {
        postHeaders.push(new Headers(init.headers).get('Idempotency-Key'));
        return Response.json(
          { id: 'ok_job_real_001', task_id: 'ok_job_real_001', status: 'submitted' },
          { status: 202 },
        );
      }
      if (target === 'https://desktop.openkino.app/v1/videos/generations/ok_job_real_001') {
        pollCalls += 1;
        if (!allowComplete) {
          // Transient 502 / 503 with processing payload from gateway
          if (pollCalls === 1) {
            return Response.json(
              { id: 'ok_job_real_001', status: 'processing', error: { message: 'upstream timeout' } },
              { status: 502 },
            );
          }
          if (pollCalls === 2) {
            throw new Error('net::ERR_HTTP2_PING_FAILED');
          }
          return Response.json({ id: 'ok_job_real_001', status: 'processing' }, { status: 503 });
        }
        return Response.json({
          id: 'ok_job_real_001',
          status: 'completed',
          data: [{ url: 'https://cdn.example.com/final.mp4' }],
        });
      }
      if (target === 'https://cdn.example.com/final.mp4') {
        return new Response(Uint8Array.from(sampleVideo), { headers: { 'Content-Type': 'video/mp4' } });
      }
      throw new Error(`Unexpected fetch: ${init?.method} ${target}`);
    };

    const walletRefreshes: number[] = [];
    const service1 = new GenerationService(store, root, {
      onWalletChanged: () => walletRefreshes.push(pollCalls),
      openkinoSessionToken: () => 'tok_session_1',
      openkinoClientFactory: (token, opts) =>
        new OpenkinoMediaClient(token, {
          dnsLookup: async () => ['93.184.216.34'],
          fetchImpl,
          stagedMediaCache: opts?.stagedMediaCache,
        }),
      pollIntervalMs: 5,
      maxTransientPollErrors: 2,
    });
    services.push(service1);

    const submitted = await service1.generate(node.id, true);
    const interrupted = await service1.waitForTask(submitted.id, store.current.id);
    // Transient retries happened (1 initial + 2 retries = 3 polls) before interrupting.
    expect(pollCalls).toBe(3);
    expect(postHeaders).toEqual([submitted.id]);
    expect(interrupted.status).toBe('interrupted');
    expect(interrupted.providerRequestId).toBe('ok_job_real_001');
    expect(walletRefreshes).toEqual([0, 3]);

    // Simulate deleting the canvas node and reopening the store from disk (app restart).
    await store.updateDocument(store.current.id, p => applyCommand(p, { type: 'delete_nodes', ids: [node.id] }));
    await store.flush();

    const reopened = new ProjectStore(root);
    await reopened.initialize();
    const history = new HistoryService(reopened);
    const page = await history.query({ scope: 'current', projectId: reopened.current.id });
    const card = page.items.find(item => item.taskId === submitted.id)!;
    expect(card.canResume).toBe(true);
    expect(card.canRetry).toBe(false);

    // Resume via a fresh GenerationService (zero in-memory pendingTasks) after remote finishes.
    allowComplete = true;
    const service2 = new GenerationService(reopened, root, {
      openkinoSessionToken: () => 'tok_session_1',
      openkinoClientFactory: (token, opts) =>
        new OpenkinoMediaClient(token, {
          dnsLookup: async () => ['93.184.216.34'],
          fetchImpl,
          stagedMediaCache: opts?.stagedMediaCache,
        }),
      pollIntervalMs: 5,
    });
    services.push(service2);

    await service2.checkCloudRecovery(false);
    expect(service2.liveTaskIds().size).toBe(0);
    await Promise.all([service2.checkCloudRecovery(true), service2.checkCloudRecovery(true)]);
    const recovered = await service2.waitForTask(submitted.id, reopened.current.id);
    expect(recovered.status).toBe('succeeded');
    expect(recovered.resultAssetIds).toHaveLength(1);
    expect(reopened.current.assets[recovered.resultAssetIds[0]]).toBeDefined();
    expect(pollCalls).toBe(4);
    // Never resubmitted a second paid POST.
    expect(postHeaders).toHaveLength(1);
  });

  it('#2: keeps real platform ID when synchronous submit completes but CDN download fails, marks pending fetch, and recovers cleanly', async () => {
    const { root, store } = await makeStore('ok-sync-dl-');
    const node = createNode('image');
    node.prompt = 'sunset portrait';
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

    let postCount = 0;
    let failDownload = true;
    let session = 'tok_sync';
    let checks = 0;
    const fetchImpl: typeof fetch = async (url, init) => {
      const target = String(url);
      if (target === 'https://desktop.openkino.app/v1/images/generations' && init?.method === 'POST') {
        postCount += 1;
        return Response.json({
          id: 'ok_img_sync_42',
          status: 'completed',
          data: [{ url: 'https://cdn.example.com/sync-out.png' }],
        });
      }
      if (target === 'https://desktop.openkino.app/v1/tasks/ok_img_sync_42') {
        checks++;
        if (session === 'expired') return new Response('Unauthorized', { status: 401 });
        return Response.json({
          id: 'ok_img_sync_42',
          status: 'completed',
          data: [{ url: 'https://cdn.example.com/sync-out.png' }],
        });
      }
      if (target === 'https://cdn.example.com/sync-out.png') {
        if (failDownload) return new Response('CDN 502', { status: 502 });
        return new Response(Uint8Array.from(sampleImage), { headers: { 'Content-Type': 'image/png' } });
      }
      throw new Error(`Unexpected fetch: ${target}`);
    };

    const service = new GenerationService(store, root, {
      openkinoSessionToken: () => session,
      openkinoClientFactory: token =>
        new OpenkinoMediaClient(token, {
          dnsLookup: async () => ['93.184.216.34'],
          fetchImpl,
        }),
    });
    services.push(service);

    const task = await service.generate(node.id, true);
    const failedDownload = await service.waitForTask(task.id, store.current.id);
    expect(failedDownload.status).toBe('interrupted');
    expect(failedDownload.providerRequestId).toBe('ok_img_sync_42');
    expect(failedDownload.error).toContain('远端已完成，待取回');
    expect(failedDownload.error).not.toContain('提交结果未知');
    expect(failedDownload.error).not.toContain('未发起');

    // A rejected status query is not proof the upstream task failed.
    session = 'expired';
    await service.checkCloudRecovery(true);
    expect((await service.waitForTask(task.id, store.current.id)).status).toBe('interrupted');
    expect(checks).toBe(1);
    session = 'tok_sync';
    await service.checkCloudRecovery(true);
    expect((await service.waitForTask(task.id, store.current.id)).status).toBe('interrupted');
    expect(checks).toBe(2);
    await service.checkCloudRecovery(false);
    failDownload = false;
    await service.checkCloudRecovery(true);
    const recovered = await service.waitForTask(task.id, store.current.id);
    expect(recovered.status).toBe('succeeded');
    expect(recovered.resultAssetIds).toHaveLength(1);
    expect(store.current.nodes.find(n => n.id === node.id)?.assetId).toBe(recovered.resultAssetIds[0]);
    expect(postCount).toBe(1);
    expect(checks).toBe(3);
  });

  it('leaves a stopped job alone on reconnect and accepts an explicit recovery without another POST', async () => {
    const { root, store } = await makeStore('ok-stopped-');
    const node = createNode('image');
    node.prompt = 'dawn';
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
    let posts = 0,
      polls = 0;
    const service = new GenerationService(store, root, {
      openkinoSessionToken: () => 'tok_stop',
      openkinoClientFactory: token =>
        new OpenkinoMediaClient(token, {
          dnsLookup: async () => ['93.184.216.34'],
          fetchImpl: async (url, init) => {
            if (init?.method === 'POST') {
              posts++;
              return Response.json({ task_id: 'ok_stopped', status: 'submitted' }, { status: 202 });
            }
            if (String(url).endsWith('/tasks/ok_stopped')) {
              polls++;
              return polls === 1
                ? Response.json({ status: 'processing' })
                : Response.json({ status: 'completed', data: [{ url: 'https://cdn.example.com/dawn.png' }] });
            }
            expect(String(url)).toBe('https://cdn.example.com/dawn.png');
            return new Response(Uint8Array.from(sampleImage), { headers: { 'Content-Type': 'image/png' } });
          },
        }),
      pollIntervalMs: 60_000,
    });
    services.push(service);
    const task = await service.generate(node.id, true);
    await expect.poll(() => polls).toBe(1);
    await service.cancel(task.id, store.current.id);
    await service.checkCloudRecovery(false);
    await service.checkCloudRecovery(true);
    expect(service.liveTaskIds().size).toBe(0);
    expect(polls).toBe(1);
    await service.resume(task.id, store.current.id);
    expect((await service.waitForTask(task.id, store.current.id)).status).toBe('succeeded');
    expect(posts).toBe(1);
    expect(polls).toBe(2);
  });

  it.each([false, true])('#3: recovers only the missing last frame (video node deleted: %s)', async deleted => {
    const { root, store } = await makeStore('ok-lastframe-fail-');
    const node = createNode('video');
    node.prompt = 'ocean waves';
    node.config = {
      provider: 'openkino',
      model: 'openkino/happywan',
      mode: '全能参考',
      ratio: '16:9',
      resolution: '720P',
      duration: 5,
      count: 1,
      parameters: { return_last_frame: true },
    };
    await store.updateDocument(store.current.id, p => applyCommand(p, { type: 'create_node', node }));

    let videoDownloads = 0;
    let failLastFrame = true;
    const fetchImpl: typeof fetch = async (url, init) => {
      const target = String(url);
      if (target === 'https://desktop.openkino.app/v1/videos/generations' && init?.method === 'POST') {
        return Response.json({ id: 'ok_vid_lf_9', status: 'submitted' }, { status: 202 });
      }
      if (target === 'https://desktop.openkino.app/v1/videos/generations/ok_vid_lf_9') {
        return Response.json({
          id: 'ok_vid_lf_9',
          status: 'completed',
          data: [{ url: 'https://cdn.example.com/main.mp4' }],
          last_frame_url: 'https://cdn.example.com/last.png',
        });
      }
      if (target === 'https://cdn.example.com/main.mp4') {
        videoDownloads += 1;
        return new Response(Uint8Array.from(sampleVideo), { headers: { 'Content-Type': 'video/mp4' } });
      }
      if (target === 'https://cdn.example.com/last.png') {
        if (failLastFrame) return new Response('Not Found', { status: 502 });
        return new Response(Uint8Array.from(sampleImage), { headers: { 'Content-Type': 'image/png' } });
      }
      throw new Error(`Unexpected fetch: ${target}`);
    };

    const service = new GenerationService(store, root, {
      openkinoSessionToken: () => 'tok_lf',
      openkinoClientFactory: token =>
        new OpenkinoMediaClient(token, {
          dnsLookup: async () => ['93.184.216.34'],
          fetchImpl,
        }),
      pollIntervalMs: 5,
    });
    services.push(service);

    const task = await service.generate(node.id, true);
    const done = await service.waitForTask(task.id, store.current.id);
    expect(done.status).toBe('succeeded');
    expect(done.missingLastFrame).toBe(true);
    expect(done.providerRequestId).toBe('ok_vid_lf_9');
    expect(done.resultAssetIds).toHaveLength(1);
    expect(store.current.nodes.find(n => n.id === node.id)?.assetId).toBe(done.resultAssetIds[0]);
    expect(store.current.nodes.filter(n => n.kind === 'image')).toHaveLength(0);

    // History card exposes missingLastFrame recovery without re-billing.
    const history = new HistoryService(store);
    const card = (await history.query({ scope: 'current', projectId: store.current.id })).items.find(
      item => item.taskId === task.id,
    )!;
    expect(card.canResume).toBe(true);
    expect(card.missingLastFrame).toBe(true);
    expect(card.statusNote).toEqual({ code: 'missingLastFrame' });

    // Recover only the missing last frame without re-downloading the primary video.
    failLastFrame = false;
    if (deleted)
      await store.updateDocument(store.current.id, p => applyCommand(p, { type: 'delete_nodes', ids: [node.id] }));
    await service.checkCloudRecovery(true);
    await expect.poll(() => service.liveTaskIds().size, { timeout: 10_000 }).toBe(0);
    const updated = store.current.tasks.find(t => t.id === task.id)!;
    expect(updated.status).toBe('succeeded');
    expect(updated.missingLastFrame).toBeUndefined();
    expect(updated.error).toBeUndefined();
    expect(videoDownloads).toBe(1);
    const lastFrameNodes = store.current.nodes.filter(n => n.kind === 'image' && n.title.includes('Last frame'));
    expect(lastFrameNodes).toHaveLength(deleted ? 0 : 1);
    const frameId = deleted ? store.current.library[0] : lastFrameNodes[0].assetId;
    expect(store.current.assets[frameId!]?.kind).toBe('image');
  });

  it('#4 + #6: compresses large reference images to <=2048 JPEG, reports indexed upload failure as unbilled, and aborts if node changes during upload', async () => {
    const { root, store } = await makeStore('ok-upload-');
    const ref1 = await addImageRefNode(root, store, largePng, 'ref1.png');
    const ref2 = await addImageRefNode(root, store, sampleImage, 'ref2.png');
    const target = createNode('image');
    target.prompt = 'original prompt';
    target.config = {
      provider: 'openkino',
      model: 'openkino/nano-banana-3',
      mode: '标准',
      ratio: '1:1',
      resolution: '1K',
      duration: 0,
      count: 1,
    };
    await store.updateDocument(store.current.id, p =>
      applyCommand(p, {
        type: 'batch',
        commands: [
          { type: 'create_node', node: target },
          { type: 'connect', edge: { id: 'e1', source: ref1.refNode.id, target: target.id, role: 'reference' } },
          { type: 'connect', edge: { id: 'e2', source: ref2.refNode.id, target: target.id, role: 'reference' } },
        ],
      }),
    );

    // Case A: 1st ref compresses to <=2048 JPEG; 2nd ref fails upload -> unbilled clear error, zero generation POST.
    let uploadAttempt = 0;
    let genPosts = 0;
    const uploadedMeta: Array<{ contentType: string | null; maxEdge: number; bytes: number }> = [];
    const fetchUploadFail: typeof fetch = async (url, init) => {
      const targetUrl = String(url);
      if (targetUrl.endsWith('/media/upload')) {
        uploadAttempt += 1;
        if (uploadAttempt === 1) {
          const buf = Buffer.from(init!.body as Uint8Array);
          const meta = await sharp(buf).metadata();
          uploadedMeta.push({
            contentType: new Headers(init?.headers).get('Content-Type'),
            maxEdge: Math.max(meta.width ?? 0, meta.height ?? 0),
            bytes: buf.length,
          });
          return Response.json({ url: 'https://media.example.com/ref-1.jpg' });
        }
        throw new Error('net::ERR_HTTP2_PROTOCOL_ERROR');
      }
      genPosts += 1;
      return Response.json({ id: 'should_not_run' });
    };

    const serviceA = new GenerationService(store, root, {
      openkinoSessionToken: () => 'tok_up_fail',
      openkinoClientFactory: token => new OpenkinoMediaClient(token, { fetchImpl: fetchUploadFail }),
    });
    services.push(serviceA);

    const tA = await serviceA.generate(target.id, true);
    const doneA = await serviceA.waitForTask(tA.id, store.current.id);
    expect(genPosts).toBe(0);
    expect(doneA.status).toBe('failed');
    expect(doneA.error).toContain('第 2 张参考图上传失败，未扣费，可重试');
    expect(uploadedMeta[0]).toMatchObject({ contentType: 'image/jpeg' });
    expect(uploadedMeta[0].maxEdge).toBeLessThanOrEqual(2048);
    expect(uploadedMeta[0].bytes).toBeLessThan(largePng.length);

    // Case B (#6): user edits node prompt while reference upload is in flight -> revalidation blocks paid POST.
    let mutateOnce = true;
    const fetchMutateDuringUpload: typeof fetch = async url => {
      const targetUrl = String(url);
      if (targetUrl.endsWith('/media/upload')) {
        if (mutateOnce) {
          mutateOnce = false;
          await store.updateDocument(store.current.id, p =>
            applyCommand(p, { type: 'patch_node', id: target.id, patch: { prompt: 'edited while uploading' } }),
          );
        }
        return Response.json({ url: 'https://media.example.com/ref-ok.jpg' });
      }
      genPosts += 1;
      return Response.json({ id: 'should_not_submit' });
    };

    const serviceB = new GenerationService(store, root, {
      openkinoSessionToken: () => 'tok_mutate',
      openkinoClientFactory: token => new OpenkinoMediaClient(token, { fetchImpl: fetchMutateDuringUpload }),
    });
    services.push(serviceB);

    const tB = await serviceB.generate(target.id, true);
    const doneB = await serviceB.waitForTask(tB.id, store.current.id);
    expect(genPosts).toBe(0);
    expect(doneB.status).toBe('failed');
    expect(doneB.error).toContain('未提交付费请求');
  });

  it('archives each reserved result with a conflict when the parent is locked during generation', async () => {
    const { root, store } = await makeStore('locked-video-batch-');
    const group = createNode('group');
    const node = createNode('video');
    node.parentId = group.id;
    node.prompt = 'Moving clouds';
    node.config = {
      provider: 'openkino',
      model: 'openkino/happywan',
      mode: '全能参考',
      ratio: '16:9',
      resolution: '720P',
      duration: 5,
      count: 2,
    };
    const projectId = store.current.id;
    await store.dispatch({ type: 'create_node', node: group }, projectId);
    await store.dispatch({ type: 'create_node', node }, projectId);
    let submissions = 0;
    let lock: Promise<unknown> | undefined;
    const client = new OpenkinoMediaClient('mock-session-token', {
      dnsLookup: async () => ['93.184.216.34'],
      fetchImpl: async (url, init) => {
        if (String(url).endsWith('/videos/generations') && init?.method === 'POST') {
          const id = ++submissions;
          // Lock on the first submission, before any result is delivered.
          lock ??= store.dispatch({ type: 'patch_node', id: group.id, patch: { locked: true } }, projectId);
          await lock;
          return Response.json({
            id: 'locked_batch_' + id,
            status: 'completed',
            data: [{ url: 'https://cdn.example.com/clip.mp4' }],
          });
        }
        if (String(url) === 'https://cdn.example.com/clip.mp4')
          return new Response(Uint8Array.from(sampleVideo), { headers: { 'Content-Type': 'video/mp4' } });
        throw new Error('Unexpected request');
      },
    });
    const service = new GenerationService(store, root, {
      openkinoSessionToken: () => 'mock-session-token',
      openkinoClientFactory: () => client,
    });
    services.push(service);
    await service.generate(node.id, true);
    await expect.poll(() => service.liveTaskIds().size, { timeout: 10_000 }).toBe(0);
    expect(submissions).toBe(2);
    await store.flush();
    const reopened = new ProjectStore(root);
    await reopened.initialize();
    const saved = reopened.get(projectId);
    expect(saved.nodes).toHaveLength(3);
    expect(saved.nodes.find(n => n.id === group.id)?.locked).toBe(true);
    expect(saved.tasks.map(task => task.batchSlot?.ordinal)).toEqual([1, 2]);
    for (const task of saved.tasks) {
      const slot = saved.nodes.find(n => n.id === (task.resultNodeId ?? task.nodeId));
      expect(slot?.parentId).toBe(group.id);
      expect(slot?.assetId).toBeUndefined();
      expect(task.resultAssetIds).toHaveLength(1);
      expect(saved.assets[task.resultAssetIds[0]].kind).toBe('video');
      expect(task).toMatchObject({ status: 'succeeded', writeConflict: 'VERSION_CONFLICT' });
    }
  });

  it('#11: shares staged reference uploads across quote and multi-clip batch generation (1 upload total instead of 1+N)', async () => {
    const { root, store } = await makeStore('ok-cache-');
    const ref = await addImageRefNode(root, store, sampleImage, 'char.png');
    const videoNode = createNode('video');
    videoNode.prompt = 'two takes of the character walking';
    videoNode.config = {
      provider: 'openkino',
      model: 'openkino/happywan',
      mode: '全能参考',
      ratio: '16:9',
      resolution: '720P',
      duration: 5,
      count: 2,
    };
    await store.updateDocument(store.current.id, p =>
      applyCommand(p, {
        type: 'batch',
        commands: [
          { type: 'create_node', node: videoNode },
          { type: 'connect', edge: { id: 'ev1', source: ref.refNode.id, target: videoNode.id, role: 'reference' } },
        ],
      }),
    );

    let uploadCalls = 0;
    let quoteCalls = 0;
    let videoPosts = 0;
    const fetchImpl: typeof fetch = async (url, init) => {
      const targetUrl = String(url);
      if (targetUrl.endsWith('/media/upload')) {
        uploadCalls += 1;
        return Response.json({ url: 'https://media.example.com/shared-char.jpg' });
      }
      if (targetUrl.endsWith('/quotes')) {
        quoteCalls += 1;
        return Response.json({
          credits: 10,
          breakdown: {
            unit_credits: 2,
            quantity: 5,
            input_seconds: 0,
            input_billing: 'input',
            reference_count: 1,
            reference_credits: 0,
            markup_bps: 10000,
            internal_units: 100000,
          },
        });
      }
      if (targetUrl.endsWith('/videos/generations') && init?.method === 'POST') {
        videoPosts += 1;
        return Response.json({
          id: `ok_batch_${videoPosts}`,
          status: 'completed',
          data: [{ url: 'https://cdn.example.com/clip.mp4' }],
        });
      }
      if (targetUrl === 'https://cdn.example.com/clip.mp4') {
        return new Response(Uint8Array.from(sampleVideo), { headers: { 'Content-Type': 'video/mp4' } });
      }
      throw new Error(`Unexpected fetch: ${targetUrl}`);
    };

    const sharedCache = new StagedMediaCache();
    const service = new GenerationService(store, root, {
      openkinoSessionToken: () => 'tok_batch_cache',
      stagedMediaCache: sharedCache,
      openkinoQuote: (token, body, signal, opts) =>
        requestOpenkinoQuote(token, body, signal, { fetchImpl, stagedMediaCache: opts?.stagedMediaCache }),
      openkinoClientFactory: (token, opts) =>
        new OpenkinoMediaClient(token, {
          dnsLookup: async () => ['93.184.216.34'],
          fetchImpl,
          stagedMediaCache: opts?.stagedMediaCache,
        }),
    });
    services.push(service);

    await service.quoteCanvasVideo(store.current.id, videoNode.id, new AbortController().signal);
    await service.generate(videoNode.id, true);
    await expect.poll(() => service.liveTaskIds().size, { timeout: 10_000 }).toBe(0);

    expect(quoteCalls).toBe(1);
    expect(videoPosts).toBe(2);
    expect(uploadCalls).toBe(1);
  });

  it('#7 + #8: unifies Agent video default duration, preserves same-model duration on update, supports cloud task recovery, and aligns guidance with actual catalog fields', async () => {
    const { root, store } = await makeStore('ok-agent-duration-');
    const recoveredTasks: string[] = [];
    const tools = new CanvasAgentTools({
      store,
      receiptRoot: path.join(root, 'receipts'),
      imageDefaults: () => ({
        provider: 'openkino',
        model: 'openkino/nano-banana-3',
        mode: '标准',
        ratio: '16:9',
        resolution: '1K',
        duration: 0,
        count: 1,
      }),
      videoDefaults: () => ({
        provider: 'openkino',
        model: 'openkino/magi-2',
        mode: '全能参考',
        ratio: '16:9',
        resolution: '1080p',
        duration: 5,
        count: 1,
      }),
      generate: async () => {
        throw new Error('not used');
      },
      recoverTask: async taskId => {
        recoveredTasks.push(taskId);
        return { taskId };
      },
    });
    const grant = defaultCanvasGrant(store.current.id);
    const bound = tools.bind(
      {
        id: 'sess-1',
        permissionMode: 'acceptEdits',
        canvasContext: {
          projectId: store.current.id,
          access: 'edit',
          selectedNodeIds: [],
          grant,
        },
      },
      { approve: async () => ({ allow: true }) },
      new AbortController().signal,
    );

    try {
      // Full context videoDefaults reports model max duration (30s for magi-2).
      const fullCtx = await bound.call('canvas_get_context', { detail: 'full' });
      expect(fullCtx.isError).toBeFalsy();
      expect((fullCtx.structuredContent as { videoDefaults: { duration: number } }).videoDefaults.duration).toBe(30);

      // Omitting config entirely on canvas_create_node also gets 30s (unified with passing config without duration).
      const createdOmitted = await bound.call('canvas_create_node', {
        operationId: 'op-create-1',
        kind: 'video',
        title: 'Omitted config',
        prompt: 'shot 1',
      });
      expect(createdOmitted.isError).toBeFalsy();
      const id1 = (createdOmitted.structuredContent as { nodeId: string }).nodeId;
      expect(store.current.nodes.find(n => n.id === id1)?.config?.duration).toBe(30);

      // Explicit 5s duration is respected; updating same model without duration preserves 5s (does NOT silently bump to 30s).
      const createdShort = await bound.call('canvas_create_node', {
        operationId: 'op-create-2',
        kind: 'video',
        title: 'Explicit 5s',
        prompt: 'short clip',
        config: {
          provider: 'openkino',
          model: 'openkino/magi-2',
          mode: '全能参考',
          ratio: '16:9',
          resolution: '1080p',
          duration: 5,
          count: 1,
        },
      });
      expect(createdShort.isError).toBeFalsy();
      const id2 = (createdShort.structuredContent as { nodeId: string }).nodeId;
      expect(store.current.nodes.find(n => n.id === id2)?.config?.duration).toBe(5);

      const updatedSame = await bound.call('canvas_update_node', {
        operationId: 'op-update-same',
        nodeId: id2,
        patch: {
          prompt: 'short clip refined',
          config: {
            provider: 'openkino',
            model: 'openkino/magi-2',
            mode: '全能参考',
            ratio: '16:9',
            resolution: '1080p',
            count: 1,
          },
        },
      });
      expect(updatedSame.isError).toBeFalsy();
      expect(store.current.nodes.find(n => n.id === id2)?.config?.duration).toBe(5);

      // Switching to another model without duration uses the new model's maximum (45s for happywan).
      const updatedSwitch = await bound.call('canvas_update_node', {
        operationId: 'op-update-switch',
        nodeId: id2,
        patch: {
          config: {
            provider: 'openkino',
            model: 'openkino/happywan',
            mode: '全能参考',
            ratio: '16:9',
            resolution: '720P',
            count: 1,
          },
        },
      });
      expect(updatedSwitch.isError).toBeFalsy();
      expect(store.current.nodes.find(n => n.id === id2)?.config?.duration).toBe(45);

      // Interrupted OpenKino cloud task with providerRequestId is exposed as recoverable to Agents via track_progress.
      const now = new Date().toISOString();
      await store.updateDocument(store.current.id, p =>
        applyCommand(p, {
          type: 'set_task',
          task: {
            id: 'cloud-int-1',
            nodeId: id2,
            kind: 'video',
            prompt: 'cloud task',
            config: {
              provider: 'openkino',
              model: 'openkino/happywan',
              mode: '全能参考',
              ratio: '16:9',
              resolution: '720P',
              duration: 45,
              count: 1,
            },
            referenceAssetIds: [],
            status: 'interrupted',
            progress: 30,
            createdAt: now,
            updatedAt: now,
            resultAssetIds: [],
            providerRequestId: 'ok_cloud_req_88',
          },
        }),
      );
      const listRes = await bound.call('track_progress', { taskId: 'cloud-int-1' });
      expect(listRes.isError).toBeFalsy();
      const listedTask = listRes.structuredContent as { id: string; recoverable: boolean; taskVersion: string };
      expect(listedTask.id).toBe('cloud-int-1');
      expect(listedTask.recoverable).toBe(true);
      const recoverRes = await bound.call('track_progress', {
        operationId: 'op-recover-cloud',
        action: 'recover',
        taskId: 'cloud-int-1',
        expectedTaskVersion: listedTask.taskVersion,
      });
      expect(recoverRes.isError).toBeFalsy();
      expect(recoveredTasks).toEqual(['cloud-int-1']);

      // Guidance no longer tells Agent to query a nonexistent multi-shot catalog flag and requires modes includes reference.
      expect(canvasGenerationWorkflowGuidance).not.toContain('查当前模型的最长时长、参考能力和多镜能力');
      expect(canvasGenerationWorkflowGuidance).toContain('capabilities.modes 包含 reference');
      expect(canvasGenerationWorkflowGuidance).toContain('Vidu');
    } finally {
      tools.disposeQueries();
    }
  });

  it('#10 + #13: pauses overwriting hand-edited skills without losing ownership, resumes upgrade after revert, and emits no unhandledRejection on failure', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'ok-skills-'));
    roots.push(root);
    const v1: SkillFiles = {
      'openkino-directing': { 'SKILL.md': Buffer.from('v1 content\n') },
    };
    const v2: SkillFiles = {
      'openkino-directing': { 'SKILL.md': Buffer.from('v2 upgraded\n') },
    };

    await syncSkills(root, v1);
    expect(await readFile(path.join(root, 'openkino-directing', 'SKILL.md'), 'utf8')).toBe('v1 content\n');

    // User manually edits the skill file; syncing v2 must pause overwriting AND retain the original hash in manifest.
    await writeFile(path.join(root, 'openkino-directing', 'SKILL.md'), 'user custom edit\n');
    const paused = await syncSkills(root, v2);
    expect(paused.written).toEqual([]);
    expect(await readFile(path.join(root, 'openkino-directing', 'SKILL.md'), 'utf8')).toBe('user custom edit\n');
    const manifestAfterEdit = JSON.parse(await readFile(path.join(root, SKILL_MANIFEST), 'utf8'));
    expect(manifestAfterEdit.skills['openkino-directing']).toBeTruthy();

    // User restores original v1 bytes; next sync automatically resumes management and upgrades to v2.
    await writeFile(path.join(root, 'openkino-directing', 'SKILL.md'), 'v1 content\n');
    const resumed = await syncSkills(root, v2);
    expect(resumed.written).toEqual(['openkino-directing']);
    expect(await readFile(path.join(root, 'openkino-directing', 'SKILL.md'), 'utf8')).toBe('v2 upgraded\n');

    // Sync failure (corrupt manifest) must reject cleanly to the caller with zero unhandledRejection events.
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);
    try {
      await writeFile(path.join(root, SKILL_MANIFEST), '{not-valid-json');
      await expect(syncSkills(root, v2)).rejects.toThrow();
      await new Promise(resolve => setTimeout(resolve, 30));
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('keeps canvas node toolbar labels concise in zh-CN and en', () => {
    const zhVideo = nodeActions(
      {
        kind: 'video',
        isUpload: false,
        hasMedia: true,
        hasAudio: true,
        locked: false,
        canPaste: false,
      },
      'zh-CN',
    );
    const zhLabels = Object.fromEntries(zhVideo.map(a => [a.id, a.label]));
    expect(zhLabels.trim).toBe('裁切');
    expect(zhLabels.reframe_video).toBe('改比例');
    expect(zhLabels.person_cutout_video).toBe('人像抠图');
    expect(zhLabels.denoise).toBe('人声降噪');
    expect(zhLabels.download).toBe('下载');
    for (const action of zhVideo.filter(a => a.group === 'primary')) {
      expect(action.label).not.toContain('本机免费');
      expect(action.label.length).toBeLessThanOrEqual(4);
    }

    const enVideo = nodeActions(
      {
        kind: 'video',
        isUpload: false,
        hasMedia: true,
        hasAudio: true,
        locked: false,
        canPaste: false,
      },
      'en',
    );
    const enLabels = Object.fromEntries(enVideo.map(a => [a.id, a.label]));
    expect(enLabels.trim).toBe('Trim');
    expect(enLabels.reframe_video).toBe('Reframe');
    expect(enLabels.person_cutout_video).toBe('Cutout');
    expect(enLabels.denoise).toBe('Denoise');
  });

  it('exposes built-in transparent editable timeline components (list_edit_library / add_edit_library_item) and guides Agents away from baking footage into code videos', async () => {
    const { store } = await makeStore('ok-edit-lib-');
    const editNode = createNode('video');
    editNode.title = 'Timeline Cut';
    delete editNode.config;
    editNode.edit = {
      projectId: randomUUID(),
      owner: editNode.id,
      sources: [],
    };
    await store.updateDocument(store.current.id, p => applyCommand(p, { type: 'create_node', node: editNode }));

    const takenCalls: Array<{ dir: string; itemPath: string }> = [];
    const editNodes = new EditNodes(
      store,
      {
        read: async () => ({ rev: '0123456789abcdef', doc: { tracks: [] }, text: '', value: {} }),
        edit: async () => ({ rev: 'fedcba9876543210', rebased: false, text: '', value: {}, doc: {} }),
        createCaptionTrack: async () => ({ src: 'captions/Captions.vtt' }),
        startExport: async () => ({ id: 'exp-1', status: 'done', outputs: [] }),
        finishExport: async () => [],
        listLibrary: async () => ({
          items: [
            {
              id: 'text/looks/bold-shadow',
              cat: 'text',
              kind: 'textstyle',
              group: 'looks',
              name: { en: 'Bold shadow' },
            },
            {
              id: 'text/lower-simple',
              cat: 'text',
              kind: 'page',
              group: 'lower',
              name: { en: 'Lower third', zh: '人物字卡' },
              about: 'Simple lower third',
            },
            { id: 'transitions/fade-black', cat: 'transition', kind: 'page', group: 'basic', name: { en: 'Fade' } },
            { id: 'audio/track-1', cat: 'audio', kind: 'file', group: 'music' },
          ],
        }),
        takeSaved: async (dir, itemPath) => {
          takenCalls.push({ dir, itemPath });
          return {
            clip: {
              src: 'saved/openfilm-text-lower-simple/lower-simple.html',
              time: [0, 3],
              attrs: {
                'data-props': JSON.stringify([
                  { name: 'Text', type: 'text', at: '.t > .x' },
                  { name: 'Color', type: 'var', var: '--color' },
                ]),
              },
            },
          };
        },
      },
      importAsset,
    );

    const host: VideoEditorToolHost = {
      openEditNode: () => editNode.id,
      listEdits: () => [{ nodeId: editNode.id, title: editNode.title, open: true, exports: 0 }],
      listLibrary: opts => editNodes.listLibrary(opts),
      addLibraryItem: (pid, eid, itemPath) => editNodes.addLibraryItem(pid, eid, itemPath),
      createFromNodes: async () => ({ nodeId: editNode.id, title: editNode.title }),
      addCanvasMedia: async () => ({ added: [], alreadyPresent: [], skipped: [] }),
      readFilm: async () => ({ rev: '0123456789abcdef', doc: { tracks: [] } }),
      applyOps: async () => ({ rev: 'fedcba9876543210', rebased: false }),
      exportFilm: async () => ({}),
      open: async () => undefined,
    };

    const listResult = await runEditorTool(
      host,
      store.current.id,
      'list_edit_library',
      { category: 'text' },
      new AbortController().signal,
    );
    // Excludes non-installable textstyle items (text/looks/*) so only saved/take bundles are returned.
    expect(listResult.structuredContent).toMatchObject({
      total: 1,
      items: [expect.objectContaining({ itemPath: 'openfilm/text/lower-simple', category: 'text' })],
    });
    const transitionsResult = await runEditorTool(
      host,
      store.current.id,
      'list_edit_library',
      { category: 'transitions' },
      new AbortController().signal,
    );
    expect(transitionsResult.structuredContent).toMatchObject({
      total: 1,
      items: [expect.objectContaining({ itemPath: 'openfilm/transitions/fade-black', category: 'transition' })],
    });

    const addResult = await runEditorTool(
      host,
      store.current.id,
      'add_edit_library_item',
      { editNodeId: editNode.id, itemPath: 'openfilm/text/lower-simple' },
      new AbortController().signal,
    );
    expect(takenCalls).toHaveLength(1);
    expect(takenCalls[0].itemPath).toBe('openfilm/text/lower-simple');
    expect(addResult.structuredContent).toMatchObject({
      itemPath: 'openfilm/text/lower-simple',
      clip: expect.objectContaining({ src: 'saved/openfilm-text-lower-simple/lower-simple.html' }),
      editableProps: [
        { name: 'Text', type: 'text', at: '.t > .x' },
        { name: 'Color', type: 'var', var: '--color' },
      ],
    });

    const catalog = editorToolCatalog();
    expect(catalog.some(tool => tool.name === 'list_edit_library')).toBe(true);
    expect(catalog.some(tool => tool.name === 'add_edit_library_item')).toBe(true);
    const renderTool = catalog.find(tool => tool.name === 'render_webpage_video')!;
    expect(renderTool.description).toContain('NEVER use this to composite or re-render footage');
    expect(openkinoAgentPrompt).toContain('list_edit_library');
    expect(openkinoAgentPrompt).toContain('never bake footage');
  });

  it('supports Seed Audio 1.5 seed-voice (audio+video refs staged via upload) and seed-stems (labeled multi-track stems)', async () => {
    const { root, store } = await makeStore('ok-seed-audio-');
    const wavPath = path.join(root, 'voice.wav');
    await runMedia('ffmpeg', [
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=2.5',
      '-ar',
      '16000',
      '-ac',
      '1',
      wavPath,
    ]);
    const wavAsset = await importAsset(wavPath, store.assetDirectory, 'import');
    const videoPath = path.join(root, 'clip.mp4');
    await writeFile(videoPath, sampleVideo);
    const videoAsset = await importAsset(videoPath, store.assetDirectory, 'import');

    const voiceRef = createNode('audio');
    voiceRef.title = 'Speaker Ref';
    voiceRef.assetId = wavAsset.id;
    const videoRef = createNode('video');
    videoRef.title = 'Source Clip';
    videoRef.assetId = videoAsset.id;
    const voiceTarget = createNode('audio');
    voiceTarget.title = 'Swapped Voice';
    voiceTarget.prompt = '用@音频1的声音说：大家好';
    voiceTarget.config = {
      provider: 'openkino',
      model: 'openkino/seed-voice',
      mode: '语音生成',
      ratio: '原声',
      resolution: 'mp3',
      duration: 0,
      count: 1,
    };
    const stemsTarget = createNode('audio');
    stemsTarget.title = 'Track Stems';
    stemsTarget.prompt = '';
    stemsTarget.config = {
      provider: 'openkino',
      model: 'openkino/seed-stems',
      mode: '音轨分离',
      ratio: '原声',
      resolution: 'wav',
      duration: 0,
      count: 1,
    };
    await store.updateDocument(store.current.id, p =>
      applyCommand(p, {
        type: 'batch',
        commands: [
          { type: 'add_asset', asset: wavAsset },
          { type: 'add_asset', asset: videoAsset },
          { type: 'create_node', node: voiceRef },
          { type: 'create_node', node: videoRef },
          { type: 'create_node', node: voiceTarget },
          { type: 'create_node', node: stemsTarget },
        ],
      }),
    );

    // Agent canvas_set_references allows BOTH audio + video refs on an audio node.
    const tools = new CanvasAgentTools({
      store,
      receiptRoot: path.join(root, 'receipts'),
      imageDefaults: () => ({
        provider: 'openkino',
        model: 'openkino/nano-banana-3',
        mode: '标准',
        ratio: '1:1',
        resolution: '1K',
        duration: 0,
        count: 1,
      }),
      generate: async () => {
        throw new Error('not used');
      },
    });
    const grant = defaultCanvasGrant(store.current.id);
    const bound = tools.bind(
      {
        id: 'session-seed-audio',
        permissionMode: 'acceptEdits',
        canvasContext: {
          projectId: store.current.id,
          access: 'edit',
          selectedNodeIds: [],
          grant,
        },
      },
      { approve: async () => ({ allow: true }) },
      new AbortController().signal,
    );
    const readRes = await bound.call('canvas_read_nodes', { nodeIds: [voiceTarget.id] });
    const voiceVersion = (readRes.structuredContent as { nodes: Array<{ version: string }> }).nodes[0].version;
    const linkRes = await bound.call('canvas_set_references', {
      operationId: randomUUID(),
      nodeId: voiceTarget.id,
      expectedVersion: voiceVersion,
      sourceNodeIds: [voiceRef.id, videoRef.id],
    });
    expect(linkRes.isError).toBeFalsy();
    await store.updateDocument(store.current.id, p =>
      applyCommand(p, {
        type: 'connect',
        edge: { id: randomUUID(), source: voiceRef.id, target: stemsTarget.id, role: 'reference' },
      }),
    );

    const stagedUploads: string[] = [];
    const postBodies: Array<{ path: string; body: Record<string, unknown> }> = [];
    const wavBytes = await readFile(wavPath);
    const fetchImpl: typeof fetch = async (url, init) => {
      const target = String(url);
      if (target === 'https://desktop.openkino.app/v1/media/upload' && init?.method === 'POST') {
        const mime = new Headers(init.headers).get('content-type') ?? '';
        stagedUploads.push(mime);
        return Response.json({ url: `https://desktop.openkino.app/v1/media/staged-${stagedUploads.length}` });
      }
      if (target === 'https://desktop.openkino.app/v1/audio/generations' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        postBodies.push({ path: '/audio/generations', body });
        return Response.json({ task_id: `ok_audio_${postBodies.length}`, status: 'submitted' }, { status: 202 });
      }
      if (target === 'https://desktop.openkino.app/v1/music/tasks/ok_audio_1') {
        return Response.json({
          status: 'completed',
          data: [{ url: 'https://cdn.example.com/swapped.wav', type: 'speaker' }],
        });
      }
      if (target === 'https://desktop.openkino.app/v1/music/tasks/ok_audio_2') {
        return Response.json({
          status: 'completed',
          data: [
            { url: 'https://cdn.example.com/stem-speaker.wav', type: 'speaker', description: 'speech' },
            { url: 'https://cdn.example.com/stem-bgm.wav', type: 'bgm', description: 'background music' },
          ],
        });
      }
      if (target.startsWith('https://cdn.example.com/')) {
        return new Response(Uint8Array.from(wavBytes), { headers: { 'Content-Type': 'audio/wav' } });
      }
      throw new Error(`Unexpected fetch: ${target}`);
    };

    const service = new GenerationService(store, root, {
      openkinoSessionToken: () => 'tok_seed_audio',
      openkinoClientFactory: (token, opts) =>
        new OpenkinoMediaClient(token, {
          dnsLookup: async () => ['93.184.216.34'],
          fetchImpl,
          stagedMediaCache: opts?.stagedMediaCache,
        }),
      pollIntervalMs: 5,
    });
    services.push(service);

    const voiceTask = await service.generate(voiceTarget.id, true);
    expect((await service.waitForTask(voiceTask.id, store.current.id)).status).toBe('succeeded');
    expect(postBodies[0].body).toMatchObject({
      model: 'seed-voice',
      video_urls: ['https://desktop.openkino.app/v1/media/staged-1'],
      audio_urls: ['https://desktop.openkino.app/v1/media/staged-2'],
      output_format: 'mp3',
    });

    // Shared model preset & preflight both allow empty prompt on seed-stems when 1 audio ref is connected.
    const stemsPreset = generationModel('audio', 'openkino/seed-stems');
    expect(stemsPreset && 'allowEmptyPromptWithMedia' in stemsPreset && stemsPreset.allowEmptyPromptWithMedia).toBe(
      true,
    );
    expect(
      generationPreflightIssue(
        'audio',
        stemsTarget.config,
        '',
        [{ edgeId: 'e-1', sourceNodeId: voiceRef.id, role: 'reference', assetId: wavAsset.id }],
        store.current.assets,
      ),
    ).toBeUndefined();

    const stemsTask = await service.generate(stemsTarget.id, true);
    const stemsDone = await service.waitForTask(stemsTask.id, store.current.id);
    expect(stemsDone.status).toBe('succeeded');
    expect(stemsDone.resultAssetIds).toHaveLength(2);
    // Empty prompt is cleanly omitted from wire request body for seed-stems.
    expect(postBodies[1].body).toEqual({
      model: 'seed-stems',
      audio_urls: ['https://desktop.openkino.app/v1/media/staged-2'],
      output_format: 'wav',
    });
    // Voice ref audio was reused from StagedMediaCache (still only 2 uploads total).
    expect(stagedUploads).toHaveLength(2);
    const primaryStemNode = store.current.nodes.find(n => n.id === stemsTarget.id);
    const derivedStemNode = store.current.nodes.find(
      n => stemsDone.resultNodeIds?.includes(n.id) && n.id !== stemsTarget.id,
    );
    expect(primaryStemNode?.title).toBe('Track Stems · 人声');
    expect(derivedStemNode?.title).toBe('Track Stems · 背景音乐');
  });

  it('preserves inpaint source image dimensions when mask_url is present and surfaces unknown task status as PROTOCOL', async () => {
    const uploadedSizes: number[] = [];
    let pollResponse: Record<string, unknown> = { status: 'mystery_state' };
    const fetchImpl: typeof fetch = async (url, init) => {
      const target = String(url);
      if (target === 'https://desktop.openkino.app/v1/media/upload' && init?.method === 'POST') {
        const body = init.body as Uint8Array;
        const meta = await sharp(Buffer.from(body)).metadata();
        uploadedSizes.push(meta.width ?? 0);
        return Response.json({ url: `https://desktop.openkino.app/v1/media/inpaint-${uploadedSizes.length}` });
      }
      if (target === 'https://desktop.openkino.app/v1/images/generations' && init?.method === 'POST') {
        return Response.json({ id: 'ok_inpaint:1.0', status: 'submitted' }, { status: 202 });
      }
      if (target === 'https://desktop.openkino.app/v1/tasks/ok_inpaint%3A1.0') {
        return Response.json(pollResponse);
      }
      throw new Error(`Unexpected fetch: ${target}`);
    };
    const client = new OpenkinoMediaClient('tok_inpaint', { fetchImpl });
    const largeDataUri = `data:image/png;base64,${largePng.toString('base64')}`;
    const distinctMask = await sharp({
      create: { width: 3000, height: 1500, channels: 3, background: { r: 255, g: 255, b: 255 } },
    })
      .png()
      .toBuffer();
    const maskDataUri = `data:image/png;base64,${distinctMask.toString('base64')}`;
    const prepared = await client.prepare('openkino/nano-banana-3', {
      _kind: 'image',
      prompt: 'fix object',
      image_urls: [largeDataUri],
      mask_url: maskDataUri,
    });
    // Both source image and mask preserve exact 3000px width instead of shrinking source to 2048px.
    expect(uploadedSizes).toEqual([3000, 3000]);
    const handle = await client.submit('openkino/nano-banana-3', prepared, undefined, { alreadyPrepared: true });
    // Exact remote task ID with ':' and '.' is preserved without lossy sanitization.
    expect(handle.requestId).toBe('ok_inpaint:1.0');
    await expect(client.status(handle)).rejects.toMatchObject({ code: 'PROTOCOL' });
    // When valid media is present, status() succeeds even if status string is non-standard.
    pollResponse = { status: 'finished', data: [{ url: 'https://cdn.example.com/out.png' }] };
    await expect(client.status(handle)).resolves.toEqual({ status: 'COMPLETED' });
  });
});
