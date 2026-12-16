import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  callPublicCanvasTool,
  canvasAgentInstructions,
  CanvasAgentTools,
  publicCanvasToolCatalog,
} from '../apps/desktop/main/agent/canvas-agent-tools';
import { createChatConfirmations } from '../apps/desktop/main/agent/chat-confirmations';
import {
  executeCanvasShareWebpage,
  SHARE_WEBPAGE_CONFIRM_MESSAGE,
} from '../apps/desktop/main/agent/canvas-share-webpage-tool';
import { openkinoAgentPrompt } from '../apps/desktop/main/agent/system-prompt';
import { editorToolCatalog } from '../apps/desktop/main/editor/video-editor-tool';
import type { ShareReceipt } from '../apps/desktop/main/canvas/canvas-share';
import { ProjectStore } from '../apps/desktop/main/canvas/storage';
import {
  extractHtmlDescription,
  extractHtmlSkillId,
  extractHtmlTitle,
} from '../apps/desktop/renderer/canvas/WebpageShareModal';
import { defaultCanvasGrant } from '../packages/shared/domain/canvas-agent';
import { createNode, createProject } from '../packages/shared/domain/domain';
import {
  runningToolLabel,
  settledToolLabel,
  toolIconKind,
  toolNameLabel,
} from '../packages/shared/ipc/agent-tool-activity';
import { readToolDirectory } from '../packages/shared/ipc/agent-tool-directory';
import { ToolRecoveryError } from '../packages/shared/ipc/agent-tool-errors';
import { hostedGenerationConfig } from '../packages/shared/ipc/platform-generation';

const tempDirs: string[] = [];
afterEach(async () => {
  while (tempDirs.length) {
    await rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function sampleProjectWithWebpage() {
  const project = createProject('Demo');
  project.assets['asset-video-1'] = {
    id: 'asset-video-1',
    name: 'interview.mp4',
    kind: 'video',
    path: '/tmp/interview.mp4',
    url: '',
    createdAt: project.createdAt,
    source: 'import',
  };
  const page = createNode('html');
  page.title = '微表情报告';
  page.html = {
    source:
      '<!doctype html><html><head><title>访谈波动分析</title><meta name="openkino-skill" content="openkino-video-report"></head><body><video src="/assets/video"></video></body></html>',
    assets: { video: 'asset-video-1' },
  };
  project.nodes.push(page);
  return { project, page };
}

describe('canvas_share_webpage confirm-gated tool', () => {
  it('blocks upload until desktop_confirm approves the exact public-share confirmationId', async () => {
    const { project, page } = sampleProjectWithWebpage();
    const confirmations = createChatConfirmations();
    const signal = new AbortController().signal;
    const sharePublish = vi.fn(
      async () =>
        ({
          id: 'share-xyz',
          projectId: project.id,
          title: '访谈波动分析',
          url: 'https://desktop.openkino.app/s/share-xyz',
          anonymous: true,
          viewMode: 'page' as const,
          coverHash: 'a'.repeat(64),
          skillId: 'openkino-video-report',
          manifestHash: 'b'.repeat(64),
          blobHashes: ['a'.repeat(64), 'b'.repeat(64)],
          createdAt: '2026-12-15T00:00:00.000Z',
        }) satisfies ShareReceipt,
    );

    const input = {
      nodeId: page.id,
      title: '访谈波动分析',
      description: 'AI 语气与微表情波动报告',
      skillId: 'openkino-video-report',
    };

    const run = () =>
      executeCanvasShareWebpage(input, {
        project,
        signal,
        confirm: ({ message, detail, label }) => confirmations.confirmInClient(message, detail, label, signal),
        sharePublish,
      });

    let caught: unknown;
    try {
      await run();
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(ToolRecoveryError);
    const recovery = caught as ToolRecoveryError;
    expect(recovery.code).toBe('CONFIRMATION_REQUIRED');
    expect(recovery.message).toContain(SHARE_WEBPAGE_CONFIRM_MESSAGE);
    expect(recovery.message).toContain('desktop.openkino.app');
    expect(recovery.message).toContain('1 个视频');
    expect(sharePublish).not.toHaveBeenCalled();

    const codeMatch = /确认码\s+([0-9a-f]{8})/.exec(recovery.message);
    expect(codeMatch?.[1]).toBeDefined();

    // User explicitly approves via desktop_confirm, then repeats the exact call.
    confirmations.approve(codeMatch![1]);
    const result = await run();

    expect(sharePublish).toHaveBeenCalledTimes(1);
    expect(sharePublish).toHaveBeenCalledWith({
      nodeIds: [page.id],
      title: '访谈波动分析',
      description: 'AI 语气与微表情波动报告',
      viewMode: 'page',
      skillId: 'openkino-video-report',
      signal,
    });
    expect(result).toEqual({
      shared: true,
      nodeId: page.id,
      shareId: 'share-xyz',
      url: 'https://desktop.openkino.app/s/share-xyz',
      title: '访谈波动分析',
      description: 'AI 语气与微表情波动报告',
      viewMode: 'page',
      coverHash: 'a'.repeat(64),
      skillId: 'openkino-video-report',
    });
  });

  it('uploads nothing and returns a clean refusal result when user declines confirmation', async () => {
    const { project, page } = sampleProjectWithWebpage();
    const confirm = vi.fn(async request => {
      expect(request.message).toBe(SHARE_WEBPAGE_CONFIRM_MESSAGE);
      expect(request.detail).toContain('desktop.openkino.app');
      return false;
    });
    const sharePublish = vi.fn();

    const result = await executeCanvasShareWebpage(
      { nodeId: page.id, title: '未确认分享' },
      { project, confirm, sharePublish },
    );

    expect(confirm).toHaveBeenCalledOnce();
    expect(sharePublish).not.toHaveBeenCalled();
    expect(result).toEqual({
      shared: false,
      cancelled: true,
      nodeId: page.id,
      message: '用户取消了公开分享，未上传任何内容。',
    });
  });

  it('rejects non-HTML nodes before requesting confirmation or uploading', async () => {
    const project = createProject('Text Only');
    const note = createNode('text');
    note.text = 'plain note';
    project.nodes.push(note);

    const confirm = vi.fn(async () => true);
    const sharePublish = vi.fn();

    await expect(
      executeCanvasShareWebpage({ nodeId: note.id, title: 'Not HTML' }, { project, confirm, sharePublish }),
    ).rejects.toThrow('只能分享包含正文的网页节点');
    expect(confirm).not.toHaveBeenCalled();
    expect(sharePublish).not.toHaveBeenCalled();
  });
});

describe('WebpageShareModal HTML metadata helpers', () => {
  it('extracts <title>, description and openkino-skill metadata cleanly', () => {
    const html = `<!doctype html>
      <html>
        <head>
          <title>  访谈 &amp; 微表情报告  </title>
          <meta name="description" content="6 个关键时间点与波形曲线">
          <meta content="openkino-video-report" name="openkino-skill">
        </head>
        <body></body>
      </html>`;
    expect(extractHtmlTitle(html, 'Fallback')).toBe('访谈 & 微表情报告');
    expect(extractHtmlDescription(html)).toBe('6 个关键时间点与波形曲线');
    expect(extractHtmlSkillId(html)).toBe('openkino-video-report');
    expect(extractHtmlTitle('<div>No title</div>', '节点原标题')).toBe('节点原标题');
  });
});

describe('canvas_share_webpage CanvasAgentTools, directory, and activity wiring', () => {
  it('registers canvas_share_webpage in public catalog, directory metadata, and activity labels', () => {
    const tool = publicCanvasToolCatalog().find(entry => entry.name === 'canvas_share_webpage');
    expect(tool).toBeDefined();
    expect(tool!.annotations?.readOnlyHint).toBeUndefined();
    expect(readToolDirectory(tool!)).toMatchObject({
      category: 'media',
      keywords: expect.arrayContaining(['分享网页', 'share webpage', 'canvas_share_webpage']),
    });

    const runningPart = {
      name: 'canvas_share_webpage',
      input: { nodeId: 'html-1' },
      output: undefined,
      status: 'running' as const,
    };
    const donePart = {
      name: 'canvas_share_webpage',
      input: { nodeId: 'html-1' },
      output: { shared: true },
      status: 'done' as const,
    };
    expect(toolIconKind(runningPart)).toBe('web');
    expect(runningToolLabel(runningPart, 'zh-CN')).toBe('正在分享网页');
    expect(settledToolLabel(donePart, 'zh-CN')).toBe('已分享网页');
    expect(toolNameLabel('canvas_share_webpage', 'zh-CN')).toBe('分享网页');
    expect(runningToolLabel(runningPart, 'en')).toBe('Sharing a web page');
    expect(settledToolLabel(donePart, 'en')).toBe('Shared a web page');
    expect(toolNameLabel('canvas_share_webpage', 'en')).toBe('Share a web page');
  });

  it('enforces desktop_confirm through CanvasAgentTools before calling sharePublish', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'openkino-share-tool-wire-'));
    tempDirs.push(root);
    const store = new ProjectStore(root);
    const project = await store.create('Webpage Share Wiring');
    const page = createNode('html');
    page.title = '微表情报告';
    page.html = {
      source:
        '<!doctype html><html><head><title>访谈波动分析</title></head><body><video src="/assets/video"></video></body></html>',
      assets: { video: 'asset-video-1' },
    };
    const videoAsset = {
      id: 'asset-video-1',
      name: 'interview.mp4',
      kind: 'video' as const,
      path: path.join(root, 'interview.mp4'),
      url: 'media://asset-video-1',
      createdAt: project.createdAt,
      source: 'import' as const,
    };
    await store.dispatch(
      {
        type: 'batch',
        commands: [
          { type: 'add_asset', asset: videoAsset },
          { type: 'create_node', node: page },
        ],
      },
      project.id,
    );

    const confirmations = createChatConfirmations();
    const sharePublish = vi.fn(
      async () =>
        ({
          id: 'share-wired-1',
          projectId: project.id,
          title: '访谈波动分析',
          url: 'https://desktop.openkino.app/s/share-wired-1',
          anonymous: true,
          viewMode: 'page' as const,
          coverHash: 'c'.repeat(64),
          skillId: 'openkino-video-report',
          manifestHash: 'd'.repeat(64),
          blobHashes: ['c'.repeat(64), 'd'.repeat(64)],
          createdAt: '2026-12-16T00:00:00.000Z',
        }) satisfies ShareReceipt,
    );

    const tools = new CanvasAgentTools({
      store,
      receiptRoot: path.join(root, 'receipts'),
      imageDefaults: () => hostedGenerationConfig('image'),
      generate: vi.fn(async () => {
        throw new Error('Unexpected generation');
      }),
      sharePublish,
    });

    const controller = new AbortController();
    const bound = tools.bind(
      {
        id: 'session-share-wire',
        permissionMode: 'acceptEdits',
        canvasContext: {
          projectId: project.id,
          access: 'edit',
          selectedNodeIds: [],
          grant: defaultCanvasGrant(project.id, 'edit'),
        },
      },
      {
        approve: async request => ({
          allow: await confirmations.confirmInClient(
            request.title,
            request.detail ?? '',
            '批准本次操作',
            controller.signal,
          ),
        }),
      },
      controller.signal,
    );

    try {
      const payload = {
        nodeId: page.id,
        title: '访谈波动分析',
        description: '6 个关键时间点与波形曲线',
        skillId: 'openkino-video-report',
      };

      const first = await callPublicCanvasTool(bound, 'canvas_share_webpage', payload, controller.signal);
      expect(first.isError).toBe(true);
      const firstBody = JSON.parse((first.content[0] as { type: 'text'; text: string }).text) as {
        code: string;
        message: string;
      };
      expect(firstBody.code).toBe('CONFIRMATION_REQUIRED');
      expect(firstBody.message).toContain('desktop.openkino.app');
      expect(firstBody.message).toContain('1 个视频');
      expect(sharePublish).not.toHaveBeenCalled();

      const code = /确认码\s+([0-9a-f]{8})/.exec(firstBody.message)?.[1];
      expect(code).toBeDefined();
      confirmations.approve(code!);

      const second = await callPublicCanvasTool(bound, 'canvas_share_webpage', payload, controller.signal);
      expect(second.isError).toBeFalsy();
      expect(sharePublish).toHaveBeenCalledTimes(1);
      expect(sharePublish).toHaveBeenCalledWith(
        expect.objectContaining({
          nodeIds: [page.id],
          title: '访谈波动分析',
          description: '6 个关键时间点与波形曲线',
          viewMode: 'page',
          skillId: 'openkino-video-report',
        }),
      );
      expect(second.structuredContent).toEqual({
        shared: true,
        nodeId: page.id,
        shareId: 'share-wired-1',
        url: 'https://desktop.openkino.app/s/share-wired-1',
        title: '访谈波动分析',
        description: '6 个关键时间点与波形曲线',
        viewMode: 'page',
        coverHash: 'c'.repeat(64),
        skillId: 'openkino-video-report',
      });
    } finally {
      bound.dispose();
      tools.disposeQueries();
    }
  });

  it('returns cancelled and skips upload when approval sink rejects', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'openkino-share-tool-deny-'));
    tempDirs.push(root);
    const store = new ProjectStore(root);
    const project = await store.create('Webpage Share Deny');
    const page = createNode('html');
    page.title = '拒绝分享测试';
    page.html = { source: '<!doctype html><html><body>hi</body></html>' };
    await store.dispatch({ type: 'create_node', node: page }, project.id);

    const sharePublish = vi.fn();
    const tools = new CanvasAgentTools({
      store,
      receiptRoot: path.join(root, 'receipts'),
      imageDefaults: () => hostedGenerationConfig('image'),
      generate: vi.fn(),
      sharePublish,
    });
    const bound = tools.bind(
      {
        id: 'session-share-deny',
        permissionMode: 'acceptEdits',
        canvasContext: {
          projectId: project.id,
          access: 'edit',
          selectedNodeIds: [],
          grant: defaultCanvasGrant(project.id, 'edit'),
        },
      },
      { approve: async () => ({ allow: false }) },
      new AbortController().signal,
    );

    try {
      const res = await callPublicCanvasTool(bound, 'canvas_share_webpage', { nodeId: page.id, title: '拒绝分享测试' });
      expect(res.isError).toBeFalsy();
      expect(sharePublish).not.toHaveBeenCalled();
      expect(res.structuredContent).toEqual({
        shared: false,
        cancelled: true,
        nodeId: page.id,
        message: '用户取消了公开分享，未上传任何内容。',
      });
    } finally {
      bound.dispose();
      tools.disposeQueries();
    }
  });

  it('rejects canvas_share_webpage immediately for read-only sessions without invoking confirm or sharePublish', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'openkino-share-tool-readonly-'));
    tempDirs.push(root);
    const store = new ProjectStore(root);
    const project = await store.create('Webpage Share ReadOnly');
    const page = createNode('html');
    page.title = '只读拦截测试';
    page.html = { source: '<!doctype html><html><body>readonly</body></html>' };
    await store.dispatch({ type: 'create_node', node: page }, project.id);

    const approve = vi.fn(async () => ({ allow: true }));
    const sharePublish = vi.fn();
    const tools = new CanvasAgentTools({
      store,
      receiptRoot: path.join(root, 'receipts'),
      imageDefaults: () => hostedGenerationConfig('image'),
      generate: vi.fn(),
      sharePublish,
    });
    const bound = tools.bind(
      {
        id: 'session-share-readonly',
        permissionMode: 'acceptEdits',
        canvasContext: {
          projectId: project.id,
          access: 'read',
          selectedNodeIds: [],
          grant: defaultCanvasGrant(project.id, 'read'),
        },
      },
      { approve },
      new AbortController().signal,
    );

    try {
      const res = await callPublicCanvasTool(bound, 'canvas_share_webpage', { nodeId: page.id, title: '只读拦截测试' });
      expect(res.isError).toBe(true);
      const body = JSON.parse((res.content[0] as { type: 'text'; text: string }).text) as {
        code: string;
        message: string;
      };
      expect(body.code).toBe('PERMISSION_DENIED');
      expect(approve).not.toHaveBeenCalled();
      expect(sharePublish).not.toHaveBeenCalled();
    } finally {
      bound.dispose();
      tools.disposeQueries();
    }
  });

  it('documents openkino-video-report 9:16 HUD export as an allowed exception to render_webpage_video guidance', () => {
    const renderTool = editorToolCatalog().find(entry => entry.name === 'render_webpage_video')!;
    expect(canvasAgentInstructions).toContain('openkino-video-report');
    expect(renderTool.description).toContain('openkino-video-report');
    expect(openkinoAgentPrompt).toContain('openkino-video-report');
  });
});
