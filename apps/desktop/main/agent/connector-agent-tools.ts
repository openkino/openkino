import { randomUUID } from 'node:crypto';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import {
  unifiedConnectorIds,
  type ConnectorStatus,
  type UnifiedConnectorId,
} from '../../../../packages/shared/ipc/connectors';
import type { Project } from '../../../../packages/shared/ipc/types';
import { effectiveMediaNode } from '../../../../packages/shared/media/media-slot';
import type { ProjectStore } from '../canvas/storage';
import {
  GOOGLE_DRIVE_SCOPE,
  GOOGLE_DRIVE_SCOPE_NOTE,
  inferMimeTypeFromFileName,
  type CloudConnectorService,
} from '../platform/cloud-connectors';

const idSchema = z.string().trim().min(1).max(160);
const coordinateSchema = z.number().finite().min(-100_000).max(100_000);

export const CONNECTOR_TOOL_NAMES = [
  'list_connectors',
  'manage_connectors',
  'google_drive_list_files',
  'google_drive_import_file',
  'google_drive_upload_file',
] as const;

export type ConnectorToolName = (typeof CONNECTOR_TOOL_NAMES)[number];

export function isConnectorToolName(name: string): name is ConnectorToolName {
  return (CONNECTOR_TOOL_NAMES as readonly string[]).includes(name);
}

export const listConnectorsSchema = z.object({}).strict();

export const manageConnectorsSchema = z
  .object({
    connectorId: z
      .enum(unifiedConnectorIds)
      .describe("Connector ID: 'google-drive' (Cloud OAuth) or 'tapnow' (Remote MCP)."),
    action: z
      .enum(['status', 'connect', 'pick_files', 'disconnect'])
      .describe(
        'status: refresh live status; connect: launch browser OAuth flow; pick_files: open hosted Google Picker in system browser (google-drive only); disconnect: revoke and disconnect connector account.',
      ),
    accountId: idSchema.optional().describe('Optional cloud account ID for pick_files or disconnect.'),
  })
  .strict();

export const googleDriveListFilesSchema = z
  .object({
    accountId: idSchema.optional().describe('Optional connected Google Drive account ID.'),
    query: z.string().trim().min(1).max(200).optional().describe('Optional filename substring filter.'),
    pageSize: z.number().int().min(1).max(100).default(50).describe('Maximum number of files to return (1-100).'),
  })
  .strict();

export const googleDriveImportFileSchema = z
  .object({
    fileId: z
      .string()
      .trim()
      .min(1)
      .max(256)
      .describe("Google Drive file ID from google_drive_list_files or manage_connectors(action='pick_files')."),
    accountId: idSchema.optional().describe('Optional connected Google Drive account ID.'),
    x: coordinateSchema.optional(),
    y: coordinateSchema.optional(),
  })
  .strict();

export const googleDriveUploadFileSchema = z
  .object({
    nodeId: idSchema
      .optional()
      .describe('Canvas media node ID (or exported edit node ID) whose asset should be uploaded.'),
    sourcePath: z
      .string()
      .min(1)
      .max(4096)
      .refine(value => path.isAbsolute(value) && !value.includes('\0'), '须使用本机绝对文件路径')
      .optional()
      .describe(
        'Absolute local file path to upload (e.g. an exported film). Pass either nodeId or sourcePath, not both.',
      ),
    fileName: z
      .string()
      .trim()
      .min(1)
      .max(255)
      .optional()
      .describe('Optional filename in Google Drive (defaults to asset or local file name).'),
    mimeType: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .optional()
      .describe('Optional MIME type (auto-detected from filename if omitted).'),
    folderId: z
      .string()
      .trim()
      .min(1)
      .max(256)
      .optional()
      .describe('Optional target Google Drive folder ID (must be accessible under drive.file).'),
    accountId: idSchema.optional().describe('Optional connected Google Drive account ID.'),
  })
  .strict()
  .refine(
    value => (value.nodeId !== undefined) !== (value.sourcePath !== undefined),
    '请二选一提供 nodeId 或 sourcePath',
  );

export const connectorToolDescriptions: Record<ConnectorToolName, string> = {
  list_connectors:
    'List all OpenKino connectors: both Cloud OAuth connectors (Google Drive connection status, accounts, and picker availability) and Remote MCP creative services (e.g. TapNow). Read-only; never returns tokens.',
  manage_connectors:
    'Manage an OpenKino connector: refresh live status, start system-browser OAuth (connect), open hosted Google Picker in system browser to authorize Google Drive files (pick_files, google-drive only), or disconnect an account (disconnect, requires user confirmation). Mutating actions require edit access.',
  google_drive_list_files:
    "List files accessible to OpenKino in Google Drive under the minimal drive.file scope. Only files explicitly picked via Google Picker (manage_connectors connectorId='google-drive', action='pick_files') or files created/uploaded by OpenKino appear here — full Drive folder browsing is intentionally not granted.",
  google_drive_import_file:
    'Import a Google Drive file by fileId into the active OpenKino project canvas (creating a video, image, audio, text, or document node). For publicly shared Google Drive links, prefer canvas_download_url first with zero OAuth required. Requires edit access.',
  google_drive_upload_file:
    'Upload a canvas media node (or exported film file) to Google Drive via resumable chunked upload. Requires edit access AND always requires explicit human confirmation (desktop_confirm / approval dialog) naming both the file and target Google Drive account before uploading anything; if declined, nothing is uploaded.',
};

export interface ConnectorToolsHost {
  listUnified(signal?: AbortSignal): Promise<ConnectorStatus[]>;
  connect(id: UnifiedConnectorId, signal?: AbortSignal): Promise<void>;
  disconnect(id: UnifiedConnectorId, accountId?: string, signal?: AbortSignal): Promise<void>;
  cloud: CloudConnectorService;
}

export interface ConnectorConfirmRequest {
  title: string;
  detail: string;
}

function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GiB`;
}

export async function executeListConnectors(host: ConnectorToolsHost, signal?: AbortSignal) {
  const connectors = await host.listUnified(signal);
  return {
    connectors,
    scopeNotes: {
      'google-drive': GOOGLE_DRIVE_SCOPE_NOTE,
    },
  };
}

export async function executeManageConnectors(
  rawInput: unknown,
  deps: {
    host: ConnectorToolsHost;
    confirm: (request: ConnectorConfirmRequest) => Promise<boolean>;
    beforeMutate?: () => void;
    signal?: AbortSignal;
  },
) {
  const input = manageConnectorsSchema.parse(rawInput);
  if (input.action === 'pick_files' && input.connectorId !== 'google-drive') {
    throw new Error('pick_files 仅支持 google-drive 连接器');
  }
  if (input.action === 'status') {
    const connectors = await deps.host.listUnified(deps.signal);
    const connector = connectors.find(item => item.id === input.connectorId);
    return {
      ok: true,
      connectorId: input.connectorId,
      action: 'status' as const,
      connector,
    };
  }

  if (input.action === 'disconnect') {
    const connectors = await deps.host.listUnified(deps.signal);
    const current = connectors.find(item => item.id === input.connectorId);
    const targetAccount = input.accountId
      ? current?.accounts?.find(acc => acc.id === input.accountId)
      : current?.accounts?.[0];
    const targetLabel = targetAccount?.email
      ? `${current?.name ?? input.connectorId}（${targetAccount.email}）`
      : (current?.name ?? input.connectorId);

    const allowed = await deps.confirm({
      title: `确认断开 ${current?.name ?? input.connectorId}`,
      detail: `将断开并撤销 ${targetLabel} 的连接授权。断开后 Agent 将无法继续访问该连接器。`,
    });
    if (!allowed) {
      return {
        ok: false,
        cancelled: true,
        connectorId: input.connectorId,
        action: 'disconnect' as const,
        message: '用户取消了断开连接，连接状态未改变。',
      };
    }
    deps.beforeMutate?.();
    await deps.host.disconnect(input.connectorId, input.accountId, deps.signal);
    const updated = (await deps.host.listUnified(deps.signal)).find(item => item.id === input.connectorId);
    return {
      ok: true,
      connectorId: input.connectorId,
      action: 'disconnect' as const,
      connector: updated,
    };
  }

  if (input.action === 'connect') {
    deps.beforeMutate?.();
    await deps.host.connect(input.connectorId, deps.signal);
    const updated = (await deps.host.listUnified(deps.signal)).find(item => item.id === input.connectorId);
    return {
      ok: true,
      connectorId: input.connectorId,
      action: 'connect' as const,
      connector: updated,
    };
  }

  deps.beforeMutate?.();
  const picked = await deps.host.cloud.openGoogleDrivePicker({
    accountId: input.accountId,
    signal: deps.signal,
  });
  return {
    ok: true,
    connectorId: 'google-drive' as const,
    action: 'pick_files' as const,
    status: picked.status,
    accountId: picked.accountId,
    files: picked.files,
    scope: GOOGLE_DRIVE_SCOPE,
    scopeNote: GOOGLE_DRIVE_SCOPE_NOTE,
  };
}

export async function executeGoogleDriveListFiles(
  rawInput: unknown,
  deps: {
    host: ConnectorToolsHost;
    signal?: AbortSignal;
  },
) {
  const input = googleDriveListFilesSchema.parse(rawInput);
  return deps.host.cloud.listGoogleDriveFiles({
    accountId: input.accountId,
    query: input.query,
    pageSize: input.pageSize,
    signal: deps.signal,
  });
}

export async function executeGoogleDriveImportFile(
  rawInput: unknown,
  deps: {
    host: ConnectorToolsHost;
    store: ProjectStore;
    projectId: string;
    validate: (project: Project) => void;
    signal?: AbortSignal;
  },
) {
  const input = googleDriveImportFileSchema.parse(rawInput);
  const operationId = `gdrive-import-${randomUUID()}`;
  return deps.host.cloud.importGoogleDriveFile({
    fileId: input.fileId,
    store: deps.store,
    projectId: deps.projectId,
    operationId,
    stableId: operationId,
    validate: deps.validate,
    accountId: input.accountId,
    x: input.x,
    y: input.y,
    signal: deps.signal,
  });
}

async function resolveUploadSource(
  project: Project,
  input: z.infer<typeof googleDriveUploadFileSchema>,
): Promise<{ sourcePath: string; fileName: string; mimeType: string; sizeBytes: number; nodeId?: string }> {
  if (input.nodeId) {
    let node = project.nodes.find(candidate => candidate.id === input.nodeId);
    if (!node) throw new Error(`找不到节点：${input.nodeId}`);
    if (node.edit) {
      const outputNode = project.nodes.find(candidate => candidate.editOutput?.sourceEditNodeId === node!.id);
      if (!outputNode) throw new Error('该剪辑节点尚未导出成片，请先调用 export_edit 导出后再上传到 Google Drive');
      node = outputNode;
    }
    const media = effectiveMediaNode(project, node);
    if (!media.assetId) throw new Error(`节点 ${node.id} 没有可上传的媒体文件`);
    const asset = project.assets[media.assetId];
    if (!asset?.path) throw new Error(`找不到节点 ${node.id} 对应的媒体资产文件`);
    const info = await stat(asset.path);
    if (!info.isFile()) throw new Error(`媒体资产路径不是普通文件：${asset.path}`);
    const defaultName = asset.name || path.basename(asset.path);
    const fileName = input.fileName || defaultName;
    return {
      sourcePath: asset.path,
      fileName,
      mimeType: input.mimeType || inferMimeTypeFromFileName(fileName),
      sizeBytes: info.size,
      nodeId: input.nodeId,
    };
  }

  const sourcePath = input.sourcePath!;
  const info = await stat(sourcePath);
  if (!info.isFile()) throw new Error(`上传路径不是普通文件：${sourcePath}`);
  const fileName = input.fileName || path.basename(sourcePath);
  return {
    sourcePath,
    fileName,
    mimeType: input.mimeType || inferMimeTypeFromFileName(fileName),
    sizeBytes: info.size,
  };
}

/**
 * Confirm-gated Google Drive upload handler for `google_drive_upload_file`.
 *
 * HARD SECURITY INVARIANT:
 * `deps.confirm(...)` is unconditionally awaited BEFORE `deps.host.cloud.uploadGoogleDriveFile(...)`,
 * explicitly naming both the file and target Google Drive account. Any rejection (`false`) or
 * thrown `CONFIRMATION_REQUIRED` aborts with zero upload.
 */
export async function executeGoogleDriveUploadFile(
  rawInput: unknown,
  deps: {
    project: Project;
    host: ConnectorToolsHost;
    confirm: (request: ConnectorConfirmRequest) => Promise<boolean>;
    beforeUpload?: () => void;
    signal?: AbortSignal;
  },
) {
  const input = googleDriveUploadFileSchema.parse(rawInput);
  const resolved = await resolveUploadSource(deps.project, input);
  const account = await deps.host.cloud.resolveGoogleDriveAccount(input.accountId, deps.signal);
  const accountLabel = account.displayName ? `${account.displayName} (${account.email})` : account.email;

  const detailLines = [
    '将把以下文件上传至你的 Google Drive（仅 drive.file 范围）：',
    `文件：${resolved.fileName}（${formatByteSize(resolved.sizeBytes)}，${resolved.mimeType}）`,
    `目标 Google Drive 账号：${accountLabel}`,
    ...(input.folderId ? [`目标文件夹 ID：${input.folderId}`] : []),
    ...(resolved.nodeId ? [`来源画布节点：${resolved.nodeId}`] : []),
  ];

  const allowed = await deps.confirm({
    title: '确认上传文件到 Google Drive',
    detail: detailLines.join('\n'),
  });
  if (!allowed) {
    return {
      uploaded: false as const,
      cancelled: true as const,
      fileName: resolved.fileName,
      accountId: account.id,
      accountEmail: account.email,
      message: '用户取消了 Google Drive 上传，未上传任何文件。',
    };
  }

  deps.beforeUpload?.();
  return deps.host.cloud.uploadGoogleDriveFile({
    sourcePath: resolved.sourcePath,
    fileName: resolved.fileName,
    mimeType: resolved.mimeType,
    folderId: input.folderId,
    accountId: account.id,
    signal: deps.signal,
  });
}
