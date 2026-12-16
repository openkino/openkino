export function knownAgentName(name: unknown): 'Claude Code' | 'Codex' | 'Gemini CLI' | undefined;
export function detectHostAgent(
  env?: Record<string, string | undefined>,
  pid?: number,
  parent?: (pid: number) => { ppid: number; command: string } | undefined,
): 'Claude Code' | 'Codex' | 'Gemini CLI' | undefined;
export function hostAgentProcess(
  env?: Record<string, string | undefined>,
  pid?: number,
  parent?: (pid: number) => { ppid: number; command: string } | undefined,
): { name: 'Claude Code' | 'Codex' | 'Gemini CLI'; pid?: number } | undefined;
export function agentClientId(host: { name: string; pid?: number } | undefined, started?: string): string | undefined;
