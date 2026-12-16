export interface ExternalAgentBinding {
  clientId?: string;
  clientName?: string;
  clientVersion?: string;
  lastRequestAt?: string;
  bindingId: string;
  windowId: number;
  projectId: string;
  projectName: string;
  access: 'read' | 'edit';
  connectedAt: string;
  desktopId?: string;
  desktopName?: string;
  desktopColor?: string;
}

export interface ExternalEditApproval {
  requestId: string;
  clientId?: string;
  clientName?: string;
  windowId: number;
  projectId: string;
  projectName: string;
  desktopName: string;
  requestedAt: string;
  expiresAt: string;
}

export interface ExternalAgentStatus {
  pendingApprovals?: ExternalEditApproval[];
  exportDirectories?: import('../domain/export-directory').ExportDirectorySummary[];
  state: 'ready' | 'disabled' | 'error';
  detail: string;
  launcherPath?: string;
  instructions?: string;
  bindings: ExternalAgentBinding[];
  lastRequestAt?: string;
  currentWindowId?: number;
  desktopId?: string;
  projectId?: string;
  desktopName?: string;
  projectName?: string;
}

export interface ExternalAgentSetupResult {
  results: {
    client: 'claude' | 'codex' | 'agy' | 'grok';
    status: 'registered' | 'not_registered' | 'not_installed' | 'conflict' | 'check_failed' | 'removed';
    code?: string;
    nextAction?: string;
  }[];
  nextAction: string;
}
export type ExternalAgentClient = ExternalAgentSetupResult['results'][number]['client'];
export const externalAgentClients = [
  'claude',
  'codex',
  'agy',
  'grok',
] as const satisfies readonly ExternalAgentClient[];

/** Push payload contains connection metadata only; no launcher or bearer. */
export type ExternalAgentConnections = Pick<
  ExternalAgentStatus,
  'state' | 'bindings' | 'currentWindowId' | 'pendingApprovals'
>;

// Must match the clientName values in scripts/canvas-control.mjs waitForTasks.
const eventWaiterNames = new Set(['OpenKino task wait', 'OpenKino task discovery']);
/** Event-hook waiters are helper reads on behalf of an Agent, not Agents. Only read
 * bindings qualify, so a self-reported name cannot hide an editor; the connection
 * dialog still lists them. */
export function isEventWaiterBinding(binding: Pick<ExternalAgentBinding, 'clientName' | 'access'>): boolean {
  return binding.access === 'read' && eventWaiterNames.has(binding.clientName ?? '');
}

export function connectedExternalAgents(status?: ExternalAgentConnections): ExternalAgentBinding[] {
  return status?.state === 'ready'
    ? status.bindings.filter(
        binding =>
          !isEventWaiterBinding(binding) &&
          (status.currentWindowId === undefined || binding.windowId === status.currentWindowId),
      )
    : [];
}
export function externalAgentBrand(name = ''): 'claude' | 'openai' | 'antigravity' | 'grok' | 'generic' {
  return /claude|anthropic/i.test(name)
    ? 'claude'
    : /codex|chatgpt|openai/i.test(name)
      ? 'openai'
      : /antigravity|\bagy\b/i.test(name)
        ? 'antigravity'
        : /grok/i.test(name)
          ? 'grok'
          : 'generic';
}
/** OpenKino cannot see an Agent exit (CLI calls are one-shot processes), so a
 * binding with no request for this long is shown as idle, never removed. */
export const externalAgentIdleMs = 10 * 60_000;
export function externalAgentIdleMinutes(binding: ExternalAgentBinding, now = Date.now()): number | undefined {
  const elapsed = now - Date.parse(binding.lastRequestAt ?? binding.connectedAt);
  return elapsed > externalAgentIdleMs ? Math.floor(elapsed / 60_000) : undefined;
}
export function externalAgentConnectionLabel(binding: ExternalAgentBinding, now = Date.now()): string {
  const idle = externalAgentIdleMinutes(binding, now);
  return idle === undefined
    ? `已连接：${binding.clientName || '外部 Agent'} · ${binding.projectName}`
    : `空闲：${binding.clientName || '外部 Agent'} · ${binding.projectName} · ${idle} 分钟无请求`;
}
