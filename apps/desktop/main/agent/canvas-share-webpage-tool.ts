import { z } from 'zod';
import type { CanvasNode, Project } from '../../../../packages/shared/ipc/types';
import type { SharePublishOptions, ShareReceipt } from '../canvas/canvas-share';

const nodeIdSchema = z.string().trim().min(1).max(160);
const skillIdSchema = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,79}$/i);

export const SHARE_WEBPAGE_CONFIRM_TITLE = '确认公开分享网页';
export const SHARE_WEBPAGE_CONFIRM_MESSAGE =
  '将把该网页节点及其内嵌视频/图片公开上传至 desktop.openkino.app，任何拿到链接的人都可访问';
export const SHARE_WEBPAGE_CONFIRM_LABEL = '确认公开分享';

export const canvasShareWebpageSchema = z
  .object({
    nodeId: nodeIdSchema.describe("Canvas webpage (kind='html') node ID to publish as a standalone webpage."),
    title: z.string().trim().min(1).max(200).describe('Public webpage title shown in the browser tab and social card.'),
    description: z
      .string()
      .trim()
      .refine(value => [...value].length <= 200, '摘要不能超过 200 字')
      .optional()
      .describe('Optional short summary (<= 200 chars) for social preview cards.'),
    skillId: skillIdSchema
      .optional()
      .describe("Optional built-in skill ID (e.g. 'openkino-video-report') for the 'Make one like this' footer link."),
  })
  .strict();

export type CanvasShareWebpageInput = z.infer<typeof canvasShareWebpageSchema>;

export const canvasShareWebpageToolDescription =
  'Publish a single canvas HTML webpage node as a standalone public webpage on desktop.openkino.app (with 1200x630 social cover). ' +
  'Always requires explicit human confirmation (desktop_confirm / approval dialog) before uploading the webpage and its embedded media. ' +
  'If the user declines, nothing is uploaded.';

export const canvasShareWebpageDirectoryEntry: [string, string, string[]] = [
  'media',
  'Publish a canvas HTML webpage node to desktop.openkino.app as a standalone mobile-friendly webpage after explicit user confirmation.',
  ['分享网页', '发布网页', '独立网页', '公开链接', 'share webpage', 'publish webpage', 'canvas_share_webpage'],
];

export interface CanvasShareWebpageConfirmRequest {
  title: string;
  message: string;
  detail: string;
  label: string;
}

export interface CanvasShareWebpageDeps {
  project: Project;
  confirm: (request: CanvasShareWebpageConfirmRequest) => Promise<boolean>;
  sharePublish: (options: SharePublishOptions) => Promise<ShareReceipt>;
  signal?: AbortSignal;
}

export type CanvasShareWebpageResult =
  | {
      shared: true;
      nodeId: string;
      shareId: string;
      url?: string;
      title: string;
      description?: string;
      viewMode: 'page';
      coverHash?: string;
      skillId?: string;
    }
  | {
      shared: false;
      cancelled: true;
      nodeId: string;
      message: string;
    };

function embeddedMediaSummary(project: Project, node: CanvasNode): string {
  const aliases = Object.entries(node.html?.assets ?? {});
  if (!aliases.length) return '无内嵌媒体文件（仅 HTML 页面与封面图）';
  let videos = 0;
  let images = 0;
  let audios = 0;
  let other = 0;
  for (const [, assetId] of aliases) {
    const kind = project.assets[assetId]?.kind;
    if (kind === 'video') videos++;
    else if (kind === 'image') images++;
    else if (kind === 'audio') audios++;
    else other++;
  }
  const parts: string[] = [];
  if (videos) parts.push(`${videos} 个视频`);
  if (images) parts.push(`${images} 张图片`);
  if (audios) parts.push(`${audios} 段音频`);
  if (other) parts.push(`${other} 个附件`);
  return `包含 ${parts.join('、')}`;
}

/**
 * Confirm-gated standalone webpage publish handler for the `canvas_share_webpage` tool.
 *
 * Security invariant: `deps.confirm(...)` is unconditionally awaited BEFORE `deps.sharePublish(...)`.
 * Any rejection (`false`) or thrown confirmation error (`CONFIRMATION_REQUIRED`) aborts before upload.
 */
export async function executeCanvasShareWebpage(
  rawInput: unknown,
  deps: CanvasShareWebpageDeps,
): Promise<CanvasShareWebpageResult> {
  const input = canvasShareWebpageSchema.parse(rawInput);
  const node = deps.project.nodes.find(candidate => candidate.id === input.nodeId);
  if (!node) throw new Error(`找不到节点：${input.nodeId}`);
  if (!node.html?.source) throw new Error("只能分享包含正文的网页节点（kind='html'）");

  const description = input.description?.trim() ? input.description.trim() : undefined;
  const detailLines = [
    SHARE_WEBPAGE_CONFIRM_MESSAGE,
    `标题：${input.title}`,
    ...(description ? [`摘要：${description}`] : []),
    `内嵌素材：${embeddedMediaSummary(deps.project, node)}`,
    ...(input.skillId ? [`关联技能：${input.skillId}`] : []),
  ];

  const allowed = await deps.confirm({
    title: SHARE_WEBPAGE_CONFIRM_TITLE,
    message: SHARE_WEBPAGE_CONFIRM_MESSAGE,
    detail: detailLines.join('\n'),
    label: SHARE_WEBPAGE_CONFIRM_LABEL,
  });
  if (!allowed) {
    return {
      shared: false,
      cancelled: true,
      nodeId: node.id,
      message: '用户取消了公开分享，未上传任何内容。',
    };
  }

  const receipt = await deps.sharePublish({
    nodeIds: [node.id],
    title: input.title,
    viewMode: 'page',
    ...(description ? { description } : {}),
    ...(input.skillId ? { skillId: input.skillId } : {}),
    ...(deps.signal ? { signal: deps.signal } : {}),
  });

  return {
    shared: true,
    nodeId: node.id,
    shareId: receipt.id,
    url: receipt.url,
    title: receipt.title || input.title,
    ...(description ? { description } : {}),
    viewMode: 'page',
    ...(typeof receipt.coverHash === 'string' ? { coverHash: receipt.coverHash } : {}),
    ...(input.skillId ? { skillId: input.skillId } : {}),
  };
}
