import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CloudConnectorError,
  createCloudConnectorService,
  GOOGLE_DRIVE_SCOPE,
} from '../apps/desktop/main/platform/cloud-connectors';
import {
  CanvasAgentTools,
  callPublicCanvasTool,
  publicCanvasToolCatalog,
} from '../apps/desktop/main/agent/canvas-agent-tools';
import { createChatConfirmations } from '../apps/desktop/main/agent/chat-confirmations';
import type { ConnectorToolsHost } from '../apps/desktop/main/agent/connector-agent-tools';
import { ProjectStore } from '../apps/desktop/main/canvas/storage';
import { defaultCanvasGrant } from '../packages/shared/domain/canvas-agent';
import { createNode } from '../packages/shared/domain/domain';
import { desktopMessage } from '../packages/shared/i18n/desktop-i18n';
import { desktopHostSettingsCopy } from '../packages/shared/i18n/desktop-host-settings-copy';
import {
  runningToolLabel,
  settledToolLabel,
  toolIconKind,
  toolNameLabel,
} from '../packages/shared/ipc/agent-tool-activity';
import { readToolDirectory } from '../packages/shared/ipc/agent-tool-directory';
import type { CloudConnectorAccount, ConnectorStatus } from '../packages/shared/ipc/connectors';
import { hostedGenerationConfig } from '../packages/shared/ipc/platform-generation';

const tempDirs: string[] = [];
const activeServers: Server[] = [];

afterEach(async () => {
  await Promise.all(
    activeServers.splice(0).map(
      server =>
        new Promise<void>(resolve => {
          server.closeAllConnections();
          server.close(() => resolve());
        }),
    ),
  );
  await Promise.all(tempDirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })));
});

interface MockDriveFile {
  id: string;
  name: string;
  mimeType: string;
  content: Buffer;
  modifiedTime: string;
  webViewLink: string;
}

interface MockUploadSession {
  id: string;
  accountId: string;
  name: string;
  mimeType: string;
  expectedBytes: number;
  folderId?: string;
  chunks: Buffer[];
  receivedBytes: number;
  ranges: string[];
}

async function createMockCloudServer(options: { authToken: string; samplePng: Buffer }) {
  const state = {
    configured: true,
    pickerConfigured: true,
    forceReauthRequired: false,
    accounts: [] as CloudConnectorAccount[],
    files: new Map<string, MockDriveFile>([
      [
        'drive-file-1',
        {
          id: 'drive-file-1',
          name: 'hero-shot.png',
          mimeType: 'image/png',
          content: options.samplePng,
          modifiedTime: '2026-12-16T02:00:00.000Z',
          webViewLink: 'https://drive.google.com/file/d/drive-file-1/view',
        },
      ],
      [
        'drive-gdoc-1',
        {
          id: 'drive-gdoc-1',
          name: 'Script Outline',
          mimeType: 'application/vnd.google-apps.document',
          content: Buffer.alloc(0),
          modifiedTime: '2026-12-16T01:00:00.000Z',
          webViewLink: 'https://docs.google.com/document/d/drive-gdoc-1/edit',
        },
      ],
    ]),
    pickerSessions: new Map<
      string,
      {
        sessionId: string;
        accountId: string;
        status: 'pending' | 'completed' | 'cancelled' | 'consumed';
        files: Array<{ fileId: string; name: string; mimeType: string; sizeBytes?: number; url?: string }>;
        expiresAt: number;
      }
    >(),
    uploads: new Map<string, MockUploadSession>(),
    disconnectedIds: [] as string[],
    proxyRequests: [] as Array<{ method: string; url: string; accountId?: string; contentRange?: string }>,
  };

  const readBody = async (req: IncomingMessage): Promise<Buffer> => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    return Buffer.concat(chunks);
  };

  let origin = '';
  const handleRequest = async (req: IncomingMessage, res: ServerResponse) => {
    const sendJson = (status: number, body: unknown, extraHeaders: Record<string, string> = {}) => {
      res.writeHead(status, { 'Content-Type': 'application/json', ...extraHeaders }).end(JSON.stringify(body));
    };
    const url = new URL(req.url ?? '/', origin);
    if (req.headers.authorization !== `Bearer ${options.authToken}`) {
      sendJson(401, { error: 'unauthorized' });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/connectors/oauth/google-drive/status') {
      sendJson(200, {
        connected: state.accounts.length > 0,
        provider: 'google-drive',
        configured: state.configured,
        pickerConfigured: state.pickerConfigured,
        accounts: state.accounts,
      });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/connectors/oauth/google-drive/start-ticket') {
      sendJson(200, {
        url: `${origin}/api/connectors/oauth/start?provider=google-drive&handoff=h-1&ticket=t-1`,
        provider: 'google-drive',
        handoff: 'h-1',
        expiresIn: 120,
        expiresAt: Math.floor(Date.now() / 1000) + 120,
      });
      return;
    }

    const deleteMatch = /^\/api\/connectors\/oauth\/google-drive\/([^/]+)$/.exec(url.pathname);
    if (req.method === 'DELETE' && deleteMatch) {
      const accountId = decodeURIComponent(deleteMatch[1]!);
      state.disconnectedIds.push(accountId);
      state.accounts = state.accounts.filter(acc => acc.id !== accountId);
      sendJson(200, { ok: true, disconnected: true, provider: 'google-drive', accountId });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/connectors/google-drive/picker/session') {
      const body = JSON.parse((await readBody(req)).toString('utf8') || '{}') as { accountId?: string };
      const account = body.accountId ? state.accounts.find(a => a.id === body.accountId) : state.accounts[0];
      if (!account) {
        sendJson(404, { error: 'connector_not_connected' });
        return;
      }
      const sessionId = `picker-${state.pickerSessions.size + 1}`;
      const expiresAt = Math.floor(Date.now() / 1000) + 600;
      state.pickerSessions.set(sessionId, {
        sessionId,
        accountId: account.id,
        status: 'pending',
        files: [],
        expiresAt,
      });
      sendJson(200, {
        sessionId,
        url: `${origin}/connectors/google-drive/picker?session=${sessionId}&token=pt-${sessionId}`,
        accountId: account.id,
        pickerConfigured: state.pickerConfigured,
        expiresIn: 600,
        expiresAt,
      });
      return;
    }

    const pickerPollMatch = /^\/api\/connectors\/google-drive\/picker\/session\/([^/]+)$/.exec(url.pathname);
    if (req.method === 'GET' && pickerPollMatch) {
      const sessionId = decodeURIComponent(pickerPollMatch[1]!);
      const session = state.pickerSessions.get(sessionId);
      if (!session) {
        sendJson(404, { error: 'picker_session_not_found' });
        return;
      }
      if (session.status === 'pending') {
        sendJson(200, {
          sessionId,
          status: 'pending',
          consumed: false,
          accountId: session.accountId,
          files: [],
          expiresAt: session.expiresAt,
        });
        return;
      }
      if (session.status === 'completed' || session.status === 'cancelled') {
        const currentStatus = session.status;
        const files = session.files;
        session.status = 'consumed';
        session.files = [];
        sendJson(200, {
          sessionId,
          status: currentStatus,
          consumed: true,
          accountId: session.accountId,
          files,
          completedAt: Math.floor(Date.now() / 1000),
          expiresAt: session.expiresAt,
        });
        return;
      }
      sendJson(200, {
        sessionId,
        status: 'consumed',
        consumed: true,
        accountId: session.accountId,
        files: [],
        expiresAt: session.expiresAt,
      });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/connectors/oauth/google-drive/proxy') {
      if (state.forceReauthRequired) {
        sendJson(401, { error: 'connector_reauth_required', reauthRequired: true });
        return;
      }
      const targetUrl = String(req.headers['x-connector-url'] ?? '');
      const targetMethod = String(req.headers['x-connector-method'] ?? 'GET').toUpperCase();
      const targetAccountId =
        typeof req.headers['x-connector-account-id'] === 'string'
          ? req.headers['x-connector-account-id']
          : state.accounts[0]?.id;
      const contentRange = typeof req.headers['content-range'] === 'string' ? req.headers['content-range'] : undefined;
      state.proxyRequests.push({ method: targetMethod, url: targetUrl, accountId: targetAccountId, contentRange });

      const body = await readBody(req);
      const parsedTarget = new URL(targetUrl);

      // Drive files.list
      if (targetMethod === 'GET' && parsedTarget.href.startsWith('https://www.googleapis.com/drive/v3/files?')) {
        const q = parsedTarget.searchParams.get('q') ?? '';
        const nameMatch = /name contains '([^']+)'/.exec(q)?.[1]?.toLowerCase();
        const files = [...state.files.values()]
          .filter(f => !nameMatch || f.name.toLowerCase().includes(nameMatch))
          .map(f => ({
            id: f.id,
            name: f.name,
            mimeType: f.mimeType,
            size: String(f.content.byteLength),
            modifiedTime: f.modifiedTime,
            webViewLink: f.webViewLink,
          }));
        sendJson(200, { files }, { 'X-Connector-Account-Id': targetAccountId ?? '' });
        return;
      }

      // Drive files.get metadata or alt=media
      const fileGetMatch = /^\/drive\/v3\/files\/([^/]+)$/.exec(parsedTarget.pathname);
      if (targetMethod === 'GET' && parsedTarget.origin === 'https://www.googleapis.com' && fileGetMatch) {
        const fileId = decodeURIComponent(fileGetMatch[1]!);
        const file = state.files.get(fileId);
        if (!file) {
          sendJson(404, { error: 'file_not_found' });
          return;
        }
        if (parsedTarget.searchParams.get('alt') === 'media') {
          res.writeHead(200, {
            'Content-Type': file.mimeType,
            'Content-Length': String(file.content.byteLength),
            'X-Connector-Account-Id': targetAccountId ?? '',
          });
          res.end(file.content);
          return;
        }
        sendJson(200, {
          id: file.id,
          name: file.name,
          mimeType: file.mimeType,
          size: String(file.content.byteLength),
          webViewLink: file.webViewLink,
        });
        return;
      }

      // Resumable upload initiation
      if (
        targetMethod === 'POST' &&
        parsedTarget.origin === 'https://www.googleapis.com' &&
        parsedTarget.pathname === '/upload/drive/v3/files' &&
        parsedTarget.searchParams.get('uploadType') === 'resumable'
      ) {
        const metadata = JSON.parse(body.toString('utf8')) as { name: string; parents?: string[] };
        const uploadId = `up-${state.uploads.size + 1}`;
        const mimeType = String(req.headers['x-upload-content-type'] ?? 'application/octet-stream');
        const expectedBytes = Number(req.headers['x-upload-content-length'] ?? '0');
        state.uploads.set(uploadId, {
          id: uploadId,
          accountId: targetAccountId ?? 'acc-1',
          name: metadata.name,
          mimeType,
          expectedBytes,
          folderId: metadata.parents?.[0],
          chunks: [],
          receivedBytes: 0,
          ranges: [],
        });
        res.writeHead(200, {
          Location: `https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=${uploadId}`,
          'X-Connector-Account-Id': targetAccountId ?? 'acc-1',
        });
        res.end();
        return;
      }

      // Resumable upload chunk PUT
      if (
        targetMethod === 'PUT' &&
        parsedTarget.origin === 'https://www.googleapis.com' &&
        parsedTarget.pathname === '/upload/drive/v3/files'
      ) {
        const uploadId = parsedTarget.searchParams.get('upload_id') ?? '';
        const upload = state.uploads.get(uploadId);
        if (!upload) {
          sendJson(404, { error: 'upload_session_not_found' });
          return;
        }
        if (contentRange) upload.ranges.push(contentRange);
        upload.chunks.push(body);
        upload.receivedBytes += body.byteLength;
        if (upload.receivedBytes < upload.expectedBytes) {
          res.writeHead(308, {
            Range: `bytes=0-${upload.receivedBytes - 1}`,
            'X-Connector-Account-Id': upload.accountId,
          });
          res.end();
          return;
        }
        const combined = Buffer.concat(upload.chunks);
        const createdId = `uploaded-${uploadId}`;
        const webViewLink = `https://drive.google.com/file/d/${createdId}/view`;
        state.files.set(createdId, {
          id: createdId,
          name: upload.name,
          mimeType: upload.mimeType,
          content: combined,
          modifiedTime: new Date().toISOString(),
          webViewLink,
        });
        sendJson(200, {
          id: createdId,
          name: upload.name,
          mimeType: upload.mimeType,
          size: String(combined.byteLength),
          webViewLink,
        });
        return;
      }

      sendJson(400, { error: 'unhandled_proxy_route' });
      return;
    }

    sendJson(404, { error: 'not_found' });
  };
  const server = createServer((req, res) => {
    void handleRequest(req, res);
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address() as { port: number };
      origin = `http://127.0.0.1:${address.port}`;
      resolve();
    });
  });
  activeServers.push(server);
  return { origin, state };
}

describe('CloudConnectorService — Google Drive Cloud OAuth & Picker integration', () => {
  it('runs end-to-end OAuth connect -> Picker -> list -> canvas import -> resumable multi-chunk upload -> disconnect without storing Google tokens locally', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'openkino-cloud-connectors-'));
    tempDirs.push(root);
    const samplePng = await sharp({
      create: { width: 64, height: 64, channels: 3, background: { r: 40, g: 120, b: 220 } },
    })
      .png()
      .toBuffer();

    const cloud = await createMockCloudServer({ authToken: 'desktop-session-token-1', samplePng });
    const openedUrls: string[] = [];

    const service = createCloudConnectorService({
      root: path.join(root, 'connectors'),
      origin: cloud.origin,
      getAuthToken: () => 'desktop-session-token-1',
      getUserId: () => 'user-alice',
      openBrowser: async url => {
        openedUrls.push(url);
        if (url.includes('/api/connectors/oauth/start')) {
          // Simulate OAuth callback completing on Cloud
          cloud.state.accounts = [
            {
              id: 'acc-alice',
              providerAccountId: 'google-sub-1',
              email: 'alice@gmail.com',
              displayName: 'Alice',
              scopes: ['https://www.googleapis.com/auth/drive.file', 'openid', 'email'],
              revision: 1,
            },
          ];
        } else if (url.includes('/connectors/google-drive/picker')) {
          const sessionId = new URL(url).searchParams.get('session')!;
          const session = cloud.state.pickerSessions.get(sessionId)!;
          session.status = 'completed';
          session.files = [
            {
              fileId: 'drive-file-1',
              name: 'hero-shot.png',
              mimeType: 'image/png',
              sizeBytes: samplePng.byteLength,
              url: 'https://drive.google.com/file/d/drive-file-1/view',
            },
            {
              fileId: 'picker-only-clip',
              name: 'broll-scene.mp4',
              mimeType: 'video/mp4',
              sizeBytes: 123456,
              url: 'https://drive.google.com/file/d/picker-only-clip/view',
            },
          ];
        }
      },
      pollIntervalMs: 10,
      uploadChunkBytes: 256 * 1024,
    });

    // 1. Connect via start-ticket + browser + status polling
    const connected = await service.connect('google-drive');
    expect(connected.connected).toBe(true);
    expect(connected.accounts[0]?.email).toBe('alice@gmail.com');
    expect(openedUrls[0]).toContain('/api/connectors/oauth/start?provider=google-drive');

    // 2. Open hosted Picker + poll selection + persist non-secret file refs
    const picked = await service.openGoogleDrivePicker();
    expect(picked.status).toBe('completed');
    expect(picked.accountId).toBe('acc-alice');
    expect(picked.files.map(f => f.fileId)).toEqual(['drive-file-1', 'picker-only-clip']);
    expect(openedUrls[1]).toContain('/connectors/google-drive/picker?session=');

    // Verify local storage contains ONLY Picker file metadata, zero tokens
    const storedRaw = await readFile(path.join(root, 'connectors', 'google-drive-picked-files.json'), 'utf8');
    expect(storedRaw).toContain('drive-file-1');
    expect(storedRaw).not.toMatch(/refresh_token|access_token|ya29\./i);

    // 3. List Google Drive files (merges Drive API + Picker cache + explicit drive.file note)
    const listed = await service.listGoogleDriveFiles();
    expect(listed.scope).toBe(GOOGLE_DRIVE_SCOPE);
    expect(listed.scopeNote).toContain('drive.file');
    expect(listed.accountEmail).toBe('alice@gmail.com');
    const hero = listed.files.find(f => f.fileId === 'drive-file-1');
    const pickerOnly = listed.files.find(f => f.fileId === 'picker-only-clip');
    expect(hero?.source).toBe('both');
    expect(pickerOnly?.source).toBe('picker_cache');

    const filtered = await service.listGoogleDriveFiles({ query: 'broll' });
    expect(filtered.files.map(f => f.fileId)).toEqual(['picker-only-clip']);

    // 4. Import real PNG from Google Drive into a real ProjectStore canvas
    const store = new ProjectStore(path.join(root, 'projects'));
    const project = await store.create('GDrive Import Project');
    const imported = await service.importGoogleDriveFile({
      fileId: 'drive-file-1',
      store,
      projectId: project.id,
      operationId: 'op-import-1',
      stableId: 'op-import-1',
      validate: () => undefined,
    });
    expect(imported.imported).toBe(true);
    expect(imported.nodeIds).toHaveLength(1);
    const updatedProject = store.get(project.id);
    const importedNode = updatedProject.nodes.find(n => n.id === imported.nodeIds[0]);
    expect(importedNode?.kind).toBe('image');
    expect(importedNode?.assetId).toBeTruthy();

    // Google Docs native MIME rejected cleanly
    await expect(
      service.importGoogleDriveFile({
        fileId: 'drive-gdoc-1',
        store,
        projectId: project.id,
        operationId: 'op-import-gdoc',
        stableId: 'op-import-gdoc',
        validate: () => undefined,
      }),
    ).rejects.toMatchObject({ code: 'UNSUPPORTED_GOOGLE_WORKSPACE_FILE' });

    // 5. Resumable multi-chunk upload (600 KiB across 3 chunks: 256K + 256K + 88K)
    const uploadPayload = Buffer.alloc(600 * 1024);
    for (let i = 0; i < uploadPayload.length; i += 1024) uploadPayload[i] = (i / 1024) % 251;
    const localExportPath = path.join(root, 'final-cut.mp4');
    await writeFile(localExportPath, uploadPayload);

    const uploaded = await service.uploadGoogleDriveFile({
      sourcePath: localExportPath,
      fileName: 'OpenKino Final Cut.mp4',
      folderId: 'folder-abc',
    });
    expect(uploaded.uploaded).toBe(true);
    expect(uploaded.chunksUploaded).toBe(3);
    expect(uploaded.sizeBytes).toBe(600 * 1024);
    expect(uploaded.accountEmail).toBe('alice@gmail.com');

    const serverUpload = cloud.state.uploads.get('up-1')!;
    expect(serverUpload.folderId).toBe('folder-abc');
    expect(serverUpload.ranges).toEqual([
      `bytes 0-${256 * 1024 - 1}/${600 * 1024}`,
      `bytes ${256 * 1024}-${512 * 1024 - 1}/${600 * 1024}`,
      `bytes ${512 * 1024}-${600 * 1024 - 1}/${600 * 1024}`,
    ]);
    const storedOnDrive = cloud.state.files.get(uploaded.fileId)!;
    expect(storedOnDrive.content.equals(uploadPayload)).toBe(true);

    // 6. Proxy 401 connector_reauth_required marks state as expired
    cloud.state.forceReauthRequired = true;
    await expect(service.listGoogleDriveFiles()).rejects.toThrow(CloudConnectorError);
    const statusAfter401 = await service.list();
    expect(statusAfter401[0]?.state).toBe('expired');
    cloud.state.forceReauthRequired = false;

    // 7. Disconnect clears account and cached Picker files
    const disc = await service.disconnect('google-drive', 'acc-alice');
    expect(disc.disconnectedAccountIds).toEqual(['acc-alice']);
    expect(cloud.state.disconnectedIds).toEqual(['acc-alice']);
    expect(await service.getPickedFiles('acc-alice')).toEqual([]);
  });

  it('reports requiresSignIn cleanly when Desktop has no OpenKino session token', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'openkino-cloud-signedout-'));
    tempDirs.push(root);
    const service = createCloudConnectorService({
      root,
      origin: 'https://desktop.openkino.app',
      getAuthToken: () => undefined,
      openBrowser: async () => undefined,
    });
    const rows = await service.list();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: 'google-drive',
      kind: 'cloud_oauth',
      state: 'disconnected',
      requiresSignIn: true,
    });
  });
});

describe('Unified Connector Agent Tools — registry, access guards, and desktop_confirm invariants', () => {
  it('registers all 5 connector tools in public catalog, directory metadata, and bilingual activity labels', () => {
    const catalog = publicCanvasToolCatalog();
    const expectedTools = [
      { name: 'list_connectors', readOnly: true, icon: 'read', zh: '查看连接器', en: 'Check connectors' },
      { name: 'manage_connectors', readOnly: false, icon: 'web', zh: '管理连接器', en: 'Update a connector' },
      {
        name: 'google_drive_list_files',
        readOnly: true,
        icon: 'read',
        zh: '读取 Google Drive 文件',
        en: 'List Google Drive files',
      },
      {
        name: 'google_drive_import_file',
        readOnly: false,
        icon: 'web',
        zh: '从 Google Drive 导入',
        en: 'Import from Google Drive',
      },
      {
        name: 'google_drive_upload_file',
        readOnly: false,
        icon: 'web',
        zh: '上传到 Google Drive',
        en: 'Upload to Google Drive',
      },
    ] as const;

    for (const item of expectedTools) {
      const tool = catalog.find(entry => entry.name === item.name);
      expect(tool, `missing tool ${item.name}`).toBeDefined();
      expect(Boolean(tool!.annotations?.readOnlyHint)).toBe(item.readOnly);
      expect(readToolDirectory(tool!)).toBeDefined();
      expect(toolIconKind({ name: item.name, input: {}, output: undefined, status: 'running' })).toBe(item.icon);
      expect(toolNameLabel(item.name, 'zh-CN')).toBe(item.zh);
      expect(toolNameLabel(item.name, 'en')).toBe(item.en);
      expect(runningToolLabel({ name: item.name, input: {}, output: undefined, status: 'running' }, 'en')).not.toMatch(
        /[\u4e00-\u9fff]/,
      );
      expect(settledToolLabel({ name: item.name, input: {}, output: {}, status: 'done' }, 'en')).not.toMatch(
        /[\u4e00-\u9fff]/,
      );
    }

    const listDriveTool = catalog.find(t => t.name === 'google_drive_list_files')!;
    expect(listDriveTool.description).toContain('drive.file');
    const importDriveTool = catalog.find(t => t.name === 'google_drive_import_file')!;
    expect(importDriveTool.description).toContain('canvas_download_url');
    const uploadDriveTool = catalog.find(t => t.name === 'google_drive_upload_file')!;
    expect(uploadDriveTool.description).toContain('desktop_confirm');
  });

  it('unifies MCP + Cloud connectors in list_connectors and enforces edit access + desktop_confirm on google_drive_upload_file', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'openkino-connector-tools-'));
    tempDirs.push(root);
    const samplePng = await sharp({
      create: { width: 32, height: 32, channels: 3, background: { r: 20, g: 200, b: 100 } },
    })
      .png()
      .toBuffer();

    const cloud = await createMockCloudServer({ authToken: 'session-xyz', samplePng });
    cloud.state.accounts = [
      {
        id: 'acc-bob',
        email: 'bob@studio.io',
        displayName: 'Bob',
        scopes: ['https://www.googleapis.com/auth/drive.file'],
        revision: 2,
      },
    ];

    const cloudService = createCloudConnectorService({
      root: path.join(root, 'connectors'),
      origin: cloud.origin,
      getAuthToken: () => 'session-xyz',
      openBrowser: async () => undefined,
      pollIntervalMs: 10,
      uploadChunkBytes: 64 * 1024,
    });

    const uploadSpy = vi.spyOn(cloudService, 'uploadGoogleDriveFile');
    const disconnectSpy = vi.fn(async () => undefined);

    const host: ConnectorToolsHost = {
      listUnified: async () => [
        ...(await cloudService.list()),
        {
          id: 'tapnow',
          name: 'TapNow',
          homepage: 'https://www.tapnow.ai',
          kind: 'remote_mcp',
          state: 'connected',
        } satisfies ConnectorStatus,
      ],
      connect: async () => undefined,
      disconnect: disconnectSpy,
      cloud: cloudService,
    };

    const store = new ProjectStore(path.join(root, 'projects'));
    const project = await store.create('Connector Tool Project');
    const exportFilePath = path.join(root, 'export-film.mp4');
    await writeFile(exportFilePath, Buffer.from('fake-mp4-stream-bytes-for-test'));

    const videoNode = createNode('video');
    videoNode.title = 'Final Promo';
    videoNode.assetId = 'asset-promo-1';
    await store.dispatch(
      {
        type: 'batch',
        commands: [
          {
            type: 'add_asset',
            asset: {
              id: 'asset-promo-1',
              name: 'final-promo.mp4',
              kind: 'video',
              path: exportFilePath,
              url: 'media://asset-promo-1',
              createdAt: project.createdAt,
              source: 'import',
            },
          },
          { type: 'create_node', node: videoNode },
        ],
      },
      project.id,
    );

    const tools = new CanvasAgentTools({
      store,
      receiptRoot: path.join(root, 'receipts'),
      imageDefaults: () => hostedGenerationConfig('image'),
      generate: vi.fn(),
      connectors: host,
    });

    // A. Read-only session: list_connectors & google_drive_list_files allowed; import/upload/manage(disconnect) denied
    const readApprove = vi.fn(async () => ({ allow: true }));
    const readBound = tools.bind(
      {
        id: 'session-read',
        permissionMode: 'acceptEdits',
        canvasContext: {
          projectId: project.id,
          access: 'read',
          selectedNodeIds: [],
          grant: defaultCanvasGrant(project.id, 'read'),
        },
      },
      { approve: readApprove },
      new AbortController().signal,
    );

    try {
      const listed = await callPublicCanvasTool(readBound, 'list_connectors', {});
      expect(listed.isError).toBeFalsy();
      const listedConnectors = (listed.structuredContent as { connectors: ConnectorStatus[] }).connectors;
      expect(listedConnectors.map(c => c.id)).toEqual(['google-drive', 'tapnow']);

      const driveFiles = await callPublicCanvasTool(readBound, 'google_drive_list_files', {});
      expect(driveFiles.isError).toBeFalsy();
      expect((driveFiles.structuredContent as { scope: string }).scope).toBe('drive.file');

      const statusRes = await callPublicCanvasTool(readBound, 'manage_connectors', {
        connectorId: 'google-drive',
        action: 'status',
      });
      expect(statusRes.isError).toBeFalsy();

      const uploadReadOnly = await callPublicCanvasTool(readBound, 'google_drive_upload_file', {
        nodeId: videoNode.id,
      });
      expect(uploadReadOnly.isError).toBe(true);
      expect(JSON.parse((uploadReadOnly.content[0] as { type: 'text'; text: string }).text)).toMatchObject({
        code: 'PERMISSION_DENIED',
      });
      expect(readApprove).not.toHaveBeenCalled();
      expect(uploadSpy).not.toHaveBeenCalled();

      const importReadOnly = await callPublicCanvasTool(readBound, 'google_drive_import_file', {
        fileId: 'drive-file-1',
      });
      expect(importReadOnly.isError).toBe(true);
      expect(JSON.parse((importReadOnly.content[0] as { type: 'text'; text: string }).text)).toMatchObject({
        code: 'PERMISSION_DENIED',
      });

      const pickReadOnly = await callPublicCanvasTool(readBound, 'manage_connectors', {
        connectorId: 'google-drive',
        action: 'pick_files',
      });
      expect(pickReadOnly.isError).toBe(true);
    } finally {
      readBound.dispose();
    }

    // B. Edit session with desktop_confirm (confirmations.confirmInClient): first call asks confirmation naming file & account, second succeeds
    const confirmations = createChatConfirmations();
    const editController = new AbortController();
    const editBound = tools.bind(
      {
        id: 'session-edit-confirm',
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
            '确认上传',
            editController.signal,
          ),
        }),
      },
      editController.signal,
    );

    try {
      const firstUpload = await callPublicCanvasTool(
        editBound,
        'google_drive_upload_file',
        {
          nodeId: videoNode.id,
        },
        editController.signal,
      );
      expect(firstUpload.isError).toBe(true);
      const firstBody = JSON.parse((firstUpload.content[0] as { type: 'text'; text: string }).text) as {
        code: string;
        message: string;
      };
      expect(firstBody.code).toBe('CONFIRMATION_REQUIRED');
      expect(firstBody.message).toContain('final-promo.mp4');
      expect(firstBody.message).toContain('bob@studio.io');
      expect(uploadSpy).not.toHaveBeenCalled();

      const code = /确认码\s+([0-9a-f]{8})/.exec(firstBody.message)?.[1];
      expect(code).toBeDefined();
      confirmations.approve(code!);

      const secondUpload = await callPublicCanvasTool(
        editBound,
        'google_drive_upload_file',
        {
          nodeId: videoNode.id,
        },
        editController.signal,
      );
      expect(secondUpload.isError).toBeFalsy();
      expect(uploadSpy).toHaveBeenCalledTimes(1);
      expect(secondUpload.structuredContent).toMatchObject({
        uploaded: true,
        name: 'final-promo.mp4',
        accountEmail: 'bob@studio.io',
      });

      // Import succeeds in edit mode
      const imported = await callPublicCanvasTool(
        editBound,
        'google_drive_import_file',
        {
          fileId: 'drive-file-1',
        },
        editController.signal,
      );
      expect(imported.isError).toBeFalsy();
      expect(imported.structuredContent).toMatchObject({
        imported: true,
        fileId: 'drive-file-1',
      });
    } finally {
      editBound.dispose();
    }

    // C. Edit session where user declines confirmation -> zero upload & zero disconnect
    const denyBound = tools.bind(
      {
        id: 'session-edit-deny',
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
      uploadSpy.mockClear();
      const deniedUpload = await callPublicCanvasTool(denyBound, 'google_drive_upload_file', {
        nodeId: videoNode.id,
      });
      expect(deniedUpload.isError).toBeFalsy();
      expect(uploadSpy).not.toHaveBeenCalled();
      expect(deniedUpload.structuredContent).toMatchObject({
        uploaded: false,
        cancelled: true,
        fileName: 'final-promo.mp4',
        accountEmail: 'bob@studio.io',
      });

      const deniedDisconnect = await callPublicCanvasTool(denyBound, 'manage_connectors', {
        connectorId: 'google-drive',
        action: 'disconnect',
      });
      expect(deniedDisconnect.isError).toBeFalsy();
      expect(disconnectSpy).not.toHaveBeenCalled();
      expect(deniedDisconnect.structuredContent).toMatchObject({
        ok: false,
        cancelled: true,
        action: 'disconnect',
      });
    } finally {
      denyBound.dispose();
      tools.disposeQueries();
    }
  });
});

describe('Unified Connectors Settings UI bilingual copy (ZH / EN)', () => {
  it('provides clean EN copy with zero hardcoded Chinese and complete ZH copy', () => {
    expect(desktopMessage('en', 'settingsNav.services')).toBe('Connectors');
    expect(desktopMessage('zh-CN', 'settingsNav.services')).toBe('连接器');

    const enCopy = desktopHostSettingsCopy('en').connectors;
    const zhCopy = desktopHostSettingsCopy('zh-CN').connectors;

    expect(enCopy.title).toBe('Connectors');
    expect(zhCopy.title).toBe('连接器');
    expect(enCopy.connectGoogleDrive).toBe('Connect Google Drive');
    expect(zhCopy.connectGoogleDrive).toBe('连接 Google Drive');
    expect(enCopy.pickFiles).toBe('Pick files');
    expect(zhCopy.pickFiles).toBe('选择文件');
    expect(enCopy.disconnect).toBe('Disconnect');
    expect(zhCopy.disconnect).toBe('断开连接');
    expect(enCopy.googleDriveScopeNote).toContain('Only accesses files');
    expect(zhCopy.googleDriveScopeNote).toContain('仅访问你主动选择或导出的文件');

    for (const [key, value] of Object.entries(enCopy)) {
      const text = typeof value === 'function' ? value(3) : value;
      expect(text.trim().length, `empty EN key ${key}`).toBeGreaterThan(0);
      expect(text, `CJK found in EN key ${key}: ${text}`).not.toMatch(/[\u4e00-\u9fff]/);
    }

    for (const [key, value] of Object.entries(zhCopy)) {
      const text = typeof value === 'function' ? value(3) : value;
      expect(text.trim().length, `empty ZH key ${key}`).toBeGreaterThan(0);
    }
  });
});
