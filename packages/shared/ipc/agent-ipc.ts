import type { AgentElicitationAnswer, AgentSource } from './agent-chat-contract';
export type AgentIpcRequest =
  | import('./agent-submission').SubmissionRequest
  | {
      chatId: string;
      method: 'send';
      text: string;
      attachments?: import('./agent-chat-contract').AgentAttachment[];
      references?: import('./agent-chat-contract').AgentUserReference[];
    }
  | { chatId: string; method: 'cancel' }
  | { chatId: string; method: 'steer'; text: string; references?: import('./agent-chat-contract').AgentUserReference[] }
  | { chatId: string; method: 'resolveApproval'; id: string; approved: boolean; always?: boolean; feedback?: string }
  | { chatId: string; method: 'respondToElicitation'; id: string; answer: AgentElicitationAnswer }
  | { chatId: string; method: 'pickElicitationFiles'; id: string; field: string; uploadedPaths?: string[] }
  | { chatId: string; method: 'selectSource'; source: AgentSource; model: string }
  | { chatId: string; method: 'setMode'; modeId: string }
  | { chatId: string; method: 'setConfigOption'; id: string; value: string }
  | { chatId: string; method: 'renameChat'; title: string }
  | { chatId: string; method: 'deleteChat' }
  | { chatId: string; method: 'prepareChat' }
  | { chatId: string; method: 'signIn'; switchAccount?: boolean }
  | { method: 'createChat'; source: AgentSource; model: string }
  | { method: 'listChats' }
  | { method: 'listChatSummaries' }
  | { method: 'agentDefaults'; source: AgentSource; cachedOnly?: boolean }
  | { method: 'setDefaultMode'; source: AgentSource; modeId: string }
  | { method: 'setDefaultConfig'; source: AgentSource; id: string; value: string };
export type SequencedAgentIpcEvent = Record<string, unknown> & { seq: number };
