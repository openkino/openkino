import { assertPromptDocument } from '../../../../packages/shared/media/prompt-document';
import { createHash } from 'node:crypto';
import { lstatSync, realpathSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import type { Project } from '../../../../packages/shared/ipc/types';
import type { AgentDraft, SubmissionRequest, SubmissionResult } from '../../../../packages/shared/ipc/agent-submission';
import type { AgentUserReference } from '../../../../packages/shared/ipc/agent-chat-contract';
import { notCommitted } from '../../../../packages/shared/ipc/agent-tool-errors';
import type { ChatStore } from './chat-store';
import { TurnReceipts } from './turn-receipts';
import type { ExternalSendResult } from './ipc-hub';

const sha = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const digest = (value: unknown) => sha(JSON.stringify(value));
type FileSnapshot = {
  index: number;
  name: string;
  mimeType: string;
  path: string;
  digest: string;
  attachmentId: string;
};
type Staged = Omit<AgentDraft, 'attachments' | 'references'> & {
  scope: string;
  digest: string;
  files: FileSnapshot[];
  references: AgentUserReference[];
};
export type Delivery = Staged & {
  attachments: (FileSnapshot & { data: string })[];
  assertSnapshot(): void;
  beforePrompt(): void;
};
export interface SubmissionAccess {
  account?(): string;
  project?(id: string): Project;
  canRead?(projectId: string, nodeId: string): boolean;
}
const unavailable = (name: string) => new Error(`Unavailable or changed: ${name}. Edit and confirm the message again.`);

function stamp(file: FileSnapshot) {
  try {
    const stat = lstatSync(file.path, { bigint: true });
    if (!stat.isFile() || !(stat.mode & 0o400n) || stat.nlink !== 1n || realpathSync(file.path) !== resolve(file.path))
      throw unavailable(`#${file.index + 1} ${file.name}`);
    return [stat.ino, stat.size, stat.ctimeNs].join('/');
  } catch {
    throw unavailable(`#${file.index + 1} ${file.name}`);
  }
}

const queueInstead = new Error('Wait for the running turn');
/** The renderer cannot supply a path, a revision, or a new payload on dequeue. */
export class AgentSubmissions {
  private readonly pending = new Map<string, Staged>();

  private readonly receipts: TurnReceipts;

  constructor(
    private readonly chats: ChatStore,
    private readonly access: SubmissionAccess,
    directory?: string,
  ) {
    this.receipts = new TurnReceipts(directory);
  }

  private scope(projectId: string, chatId: string) {
    return digest([this.access.account?.(), projectId, chatId]);
  }

  private versions(projectId: string, refs: AgentUserReference[]) {
    const project = this.access.project?.(projectId);
    return refs.map(({ nodeId, role }) => {
      const node = project?.nodes.find(n => n.id === nodeId);
      if (!node || project?.id !== projectId || this.access.canRead?.(projectId, nodeId) === false)
        throw unavailable(nodeId);
      return { nodeId, role, revision: digest(node) };
    });
  }

  private validate(item: Staged, projectId: string, chatId: string) {
    if (item.scope !== this.scope(projectId, chatId)) throw unavailable('chat');
    const now = this.versions(projectId, item.references);
    for (const [i, ref] of item.references.entries())
      if (now[i].revision !== ref.revision) throw unavailable(ref.nodeId);
  }

  private async stage(projectId: string, chatId: string, draft: AgentDraft) {
    const { id, text, references = [], attachments = [], draft: document } = draft;
    if (!/^[0-9a-f-]{36}$/i.test(id) || this.pending.has(id)) throw unavailable('request');
    const scope = this.scope(projectId, chatId);
    const seen = new Set<string>();
    const unique = references.filter(ref => {
      if (seen.has(ref.nodeId)) return false;
      seen.add(ref.nodeId);
      return true;
    });
    if (document) {
      assertPromptDocument(document);
      const parts = document.parts;
      const missing = parts.find(p => p.type === 'unresolved-reference');
      if (missing) throw unavailable(missing.label);
      const ids = [...new Set(parts.flatMap(p => (p.type === 'reference' ? [p.sourceNodeId] : [])))];
      if (JSON.stringify(ids) !== JSON.stringify(unique.map(r => r.nodeId))) throw unavailable('references');
    }
    for (const attachment of attachments) {
      const { name, data } = attachment;
      if (
        !name ||
        basename(name) !== name ||
        ['.', '..'].includes(name) ||
        typeof data !== 'string' ||
        Buffer.from(data, 'base64').toString('base64') !== data
      )
        throw unavailable(name);
    }
    const refs = this.versions(projectId, unique);
    if ((await this.chats.state(projectId, chatId)).sessionId !== chatId) throw unavailable('chat');
    const saved = await this.chats.saveAttachments(projectId, chatId, attachments);
    const files = saved.map(({ name, mimeType, path, data }, index) => ({
      index,
      name,
      mimeType,
      path,
      attachmentId: basename(dirname(path)),
      digest: sha(Buffer.from(data, 'base64')),
    }));
    const value = { id, scope, text, references: refs, draft: document, files };
    const item = { ...value, digest: digest(value) };
    try {
      this.validate(item, projectId, chatId);
      if (this.pending.has(id)) throw unavailable('request');
    } catch (error) {
      await Promise.all(files.map(file => rm(file.path, { force: true })));
      throw error;
    }
    this.pending.set(id, item);
    return { id, digest: item.digest };
  }

  async invoke(
    req: SubmissionRequest,
    deliver: (delivery: Delivery) => Promise<ExternalSendResult | false>,
  ): Promise<SubmissionResult> {
    const { projectId, chatId, intent } = req;
    if (intent === 'stage') return this.stage(projectId, chatId, req.draft);
    const { id, digest: signature } = req.handle;
    const scope = this.scope(projectId, chatId);
    const request = { clientRequestId: 'panel-' + id, clientId: scope, chatId, text: signature };
    if (intent === 'status') return this.receipts.status(projectId, request);
    if (intent === 'discard') {
      const item = this.pending.get(id);
      if (
        item &&
        item.scope === scope &&
        item.digest === signature &&
        (await this.receipts.status(projectId, request)) === 'absent'
      ) {
        this.pending.delete(id);
        await Promise.all(item.files.map(f => rm(f.path, { force: true })));
      }
      return 'discarded';
    }
    if (intent !== 'send' && intent !== 'steer') throw unavailable('intent');
    try {
      await this.receipts.send(
        projectId,
        request,
        async () => {
          let handedOff = false;
          try {
            const item = this.pending.get(id);
            if (!item || item.digest !== signature || item.scope !== scope) throw unavailable('draft');
            this.validate(item, projectId, chatId);
            const stamps = item.files.map(stamp);
            const attachments = await Promise.all(
              item.files.map(async (file, i) => {
                const bytes = await readFile(file.path).catch(() => {
                  throw unavailable(`#${file.index + 1} ${file.name}`);
                });
                if (sha(bytes) !== file.digest || stamp(file) !== stamps[i])
                  throw unavailable(`#${file.index + 1} ${file.name}`);
                return { ...file, data: bytes.toString('base64') };
              }),
            );
            const assertSnapshot = () => {
              this.validate(item, projectId, chatId);
              item.files.forEach((f, i) => {
                if (stamp(f) !== stamps[i]) throw unavailable(f.name);
              });
            };
            assertSnapshot();
            const result = await deliver({
              ...item,
              attachments,
              assertSnapshot,
              beforePrompt: () => {
                assertSnapshot();
                handedOff = true;
              },
            });
            if (!result) {
              handedOff = false;
              throw queueInstead;
            }
            this.pending.delete(id);
            return result;
          } catch (e) {
            if (!handedOff) throw notCommitted(e);
            this.pending.delete(id);
            throw e;
          }
        },
        async () => {},
      );
      return 'accepted';
    } catch (e) {
      if (e === queueInstead) return 'queued';
      throw e;
    }
  }
}
