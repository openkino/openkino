import { skillDrafts } from '../../../../packages/shared/domain/skill-drafts';
import { deriveProjectNameFromPrompt } from '../../../../packages/shared/domain/project-auto-name';

export const desktopTaskExamples = [
  { label: '整理本地视频', prompt: '整理本地视频素材，列出可剪辑的镜头' },
  { label: '下载视频拆镜头', prompt: '把这个视频链接下载下来，拆成镜头' },
  { label: '本机文件夹做分镜', prompt: '把我电脑里一个文件夹的素材导入成分镜' },
] as const;

export const localFirstDescription = '项目和素材保存在你的电脑上；使用本机账号时，内容不经过 OpenKino 服务器。';
export const homeOnboardingKey = 'openkino:desktop-onboarding:v1';

export const homeSkills = [
  { id: 'talking-head-edit', label: '口播精剪', prompt: skillDrafts['talking-head-edit'] },
  { id: 'screen-demo', label: '录屏演示片', prompt: skillDrafts['screen-demo'] },
  { id: 'video-shot-breakdown', label: '视频拆镜头', prompt: skillDrafts['video-shot-breakdown'] },
  { id: 'storyboard-film', label: '分镜成片', prompt: skillDrafts['storyboard-film'] },
] as const;

export type AgentEntryRequest = {
  id: string;
  projectId: string;
  text: string;
  submit: boolean;
  recovered?: boolean;
  model?: import('./home-models').HomeAgentModel;
  options?: unknown;
  nodeIds?: string[];
};
const entryKey = (projectId: string) => `openkino:agent-entry:${projectId}`;
export function saveAgentEntry(request: AgentEntryRequest) {
  // Recovery is always draft-only. Restart/reconnect never replays inference.
  localStorage.setItem(entryKey(request.projectId), JSON.stringify({ ...request, submit: false, recovered: true }));
}
/** A confirmed hand-off (or the user's acknowledgement) retires its recovery copy, never a newer one. */
export function clearAgentEntry(projectId: string, requestId: string) {
  try {
    const value = JSON.parse(localStorage.getItem(entryKey(projectId)) ?? 'null');
    if (value?.id === requestId) localStorage.removeItem(entryKey(projectId));
  } catch {
    /* Unavailable local UI state only means the notice may reappear. */
  }
}
export function readAgentEntry(projectId: string): AgentEntryRequest | undefined {
  try {
    const value = JSON.parse(localStorage.getItem(entryKey(projectId)) ?? 'null');
    if (
      value?.projectId === projectId &&
      typeof value.id === 'string' &&
      typeof value.text === 'string' &&
      value.text.trim()
    )
      return { ...value, submit: false, recovered: true };
  } catch {
    /* Old/invalid local UI state does not prevent opening a project. */
  }
  return undefined;
}
export const homeProjectName = (text: string) =>
  deriveProjectNameFromPrompt(text, 20) ??
  (Array.from(text.trim().replace(/\s+/g, ' ')).slice(0, 20).join('').trimEnd() || '未命名项目');
