import { assertPromptDocument } from '../../../../packages/shared/media/prompt-document';
import { randomUUID } from 'node:crypto';
import { lstatSync, realpathSync } from 'node:fs';
import { readFile, rm, rmdir } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import type { Project } from '../../../../packages/shared/ipc/types';
import type { AgentDraft, SubmissionRequest, SubmissionResult } from '../../../../packages/shared/ipc/agent-submission';
import type { AgentUserReference } from '../../../../packages/shared/ipc/agent-chat-contract';
import { notCommitted } from '../../../../packages/shared/ipc/agent-tool-errors';
import type { ChatStore } from './chat-store';
import { TurnReceipts } from './turn-receipts';
import type { ExternalSendResult } from './ipc-hub';

import { ChatMaterial, sha, digest, inspectImage, stamp as sourceStamp } from './chat-material';
import type { DraftRoute, RestoredDraft, ReviewTicket } from '../../../../packages/shared/ipc/agent-submission';
import { promptDocumentFromText } from '../../../../packages/shared/media/prompt-document';
type FileSnapshot = {
  original?: { path: string; stamp: string };
  index: number;
  name: string;
  mimeType: string;
  path: string;
  digest: string;
  attachmentId: string;
};
type Staged = Omit<AgentDraft, 'attachments' | 'references'> & {
  review?: ReviewTicket;
  confirmed?: boolean;
  // History review and queued recovery have no disk side effects until delivery.
  deferred?: AgentDraft['attachments'];
  delivering?: boolean;
  route?: DraftRoute;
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
  accountId?(): string;
  project?(id: string): Project;
  canRead?(projectId: string, nodeId: string): boolean;
}
const unavailable = (name: string) => new Error(`Unavailable or changed: ${name}. Edit and confirm the message again.`);

function stamp(file: FileSnapshot) {
  try {
    if (file.original && sourceStamp(file.original.path) !== file.original.stamp) throw unavailable(file.name);
    if (!file.path) return '';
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

  readonly material: ChatMaterial;

  private readonly receipts: TurnReceipts;

  constructor(
    private readonly chats: ChatStore,
    private readonly access: SubmissionAccess,
    directory?: string,
  ) {
    this.receipts = new TurnReceipts(directory);
    const account = access.account ?? (() => 'local');
    this.material = chats.material = new ChatMaterial(chats, account, access.accountId ?? account, access.canRead);
  }

  private scope(projectId: string, chatId: string) {
    return this.material.scope(projectId, chatId);
  }

  private versions(projectId: string, refs: AgentUserReference[]) {
    const project = this.access.project?.(projectId);
    return refs.map(({ nodeId, role }) => {
      const node = project?.nodes.find(n => n.id === nodeId);
      if (!node || project?.id !== projectId) throw unavailable(nodeId);
      if (this.access.canRead?.(projectId, nodeId) === false)
        throw new Error('Reference access denied: ' + nodeId + '.');
      return { nodeId, role, revision: digest(node) };
    });
  }

  private validate(item: Staged, projectId: string, chatId: string) {
    if (item.scope !== this.scope(projectId, chatId)) throw unavailable('chat');
    const now = this.versions(projectId, item.references);
    for (const [i, ref] of item.references.entries())
      if (now[i].revision !== ref.revision) throw unavailable(ref.nodeId);
  }

  private async restore(pid: string, cid: string): Promise<RestoredDraft | null> {
    const scope = this.scope(pid, cid);
    const message = await this.material.history(pid, cid);
    if (!message) return null;
    const origin = { messageId: message.id, scope };
    const draft =
      message.document ??
      promptDocumentFromText(message.parts.flatMap(p => (p.type === 'text' ? [p.text] : [])).join(''));
    const ids = new Set(draft.parts.flatMap(p => (p.type === 'reference' ? [p.sourceNodeId] : [])));
    const separate = (message.references ?? []).filter(ref => {
      if (ids.has(ref.nodeId)) return false;
      ids.add(ref.nodeId);
      return true;
    });
    const missing = [...ids].filter(nodeId => {
      try {
        this.versions(pid, [{ nodeId }]);
        return false;
      } catch {
        return true;
      }
    });
    const files: RestoredDraft['files'] = [];
    for (const file of message.attachments ?? []) {
      const attachmentId = file.attachmentId ?? basename(dirname(file.path ?? ''));
      const source = { ...origin, attachmentId };
      const result = await this.material.read(pid, cid, source);
      files.push({
        name: file.name,
        mimeType: file.mimeType,
        attachmentId,
        source,
        status: result.status,
        unverified: !file.digest,
        data: result.data ?? '',
      });
    }
    if (this.scope(pid, cid) !== scope) throw unavailable('chat');
    const denied = missing.filter(id => this.access.canRead?.(pid, id) === false);
    return { origin, draft, separate, missing, denied, files };
  }

  // Only files created by this stage are eligible for removal. Never follow
  // replaced parents, or delete the history source of a restored attachment.
  private async release(files: FileSnapshot[]) {
    await Promise.all(
      files.map(async file => {
        try {
          if (!file.path || realpathSync(dirname(file.path)) !== dirname(file.path)) return;
          const stat = lstatSync(file.path);
          if (!stat.isFile() || stat.nlink !== 1 || sha(await readFile(file.path)) !== file.digest) return;
          await rm(file.path, { force: true });
          await rmdir(dirname(file.path));
        } catch {
          /* A missing or nonempty folder is deliberately left alone. */
        }
      }),
    );
  }

  private async stage(projectId: string, chatId: string, draft: AgentDraft, route?: DraftRoute) {
    const { id, text, references = [], attachments = [], draft: document } = draft;
    if (!/^[0-9a-f-]{36}$/i.test(id) || this.pending.has(id)) throw unavailable('request');
    const scope = this.scope(projectId, chatId);
    const previous =
      route && draft.origin?.messageId
        ? await this.material.history(projectId, chatId, draft.origin.messageId)
        : undefined;
    if (route) {
      if (
        !['send', 'queue', 'steer'].includes(route) ||
        !draft.origin ||
        draft.origin.scope !== scope ||
        !Number.isSafeInteger(draft.revision) ||
        !document ||
        !previous
      )
        throw unavailable('review');
      if (route === 'steer' && attachments.length) throw unavailable('route');
      // Reconcile by attachment id, including same-name originals explicitly
      // removed or replaced. A missing source cannot silently disappear.
      const sourceIds = attachments.flatMap(f => (f.source ? [f.source.attachmentId] : []));
      const handled = [...sourceIds, ...(draft.removedAttachmentIds ?? [])];
      const original = (previous.attachments ?? []).map(f => f.attachmentId ?? basename(dirname(f.path ?? '')));
      // A replacement consumes its own payload slot. It cannot claim an
      // original that is still attached, or another replacement's slot.
      if (draft.originalFiles) {
        if (draft.originalFiles.length !== original.length) throw unavailable('review');
        const replacements = new Set<number>();
        for (const [index, entry] of draft.originalFiles.entries()) {
          const slot = entry.replacementIndex;
          const file = previous.attachments![index];
          if (entry.attachmentId !== original[index] || entry.name !== file.name || entry.unverified !== !file.digest)
            throw unavailable('review');
          if (slot === undefined) continue;
          if (
            !Number.isSafeInteger(slot) ||
            !attachments[slot] ||
            attachments[slot].source ||
            replacements.has(slot) ||
            !draft.removedAttachmentIds?.includes(entry.attachmentId)
          )
            throw unavailable('review');
          replacements.add(slot);
        }
      }
      if (
        new Set(handled).size !== handled.length ||
        handled.length !== original.length ||
        original.some(x => !handled.includes(x))
      )
        throw unavailable('review');
    } else if (draft.origin || draft.originalFiles || attachments.some(f => f.source)) throw unavailable('review');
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
      if (previous) {
        for (const ref of unique)
          if (!ids.includes(ref.nodeId) && previous?.references?.some(r => r.nodeId === ref.nodeId))
            ids.push(ref.nodeId);
      }
      if (JSON.stringify(ids) !== JSON.stringify(unique.map(r => r.nodeId))) throw unavailable('references');
    }
    const sources: FileSnapshot['original'][] = [];
    for (const [index, attachment] of attachments.entries()) {
      const { name, data } = attachment;
      if (
        !name ||
        basename(name) !== name ||
        ['.', '..'].includes(name) ||
        typeof data !== 'string' ||
        Buffer.from(data, 'base64').toString('base64') !== data
      )
        throw unavailable(name);
      const bytes = Buffer.from(data, 'base64');
      const status = await inspectImage(bytes, attachment.mimeType);
      if (status === 'corrupt' || status === 'mismatch') throw unavailable(name);
      let source: FileSnapshot['original'];
      if (attachment.source) {
        if (attachment.source.messageId !== draft.origin?.messageId) throw unavailable(name);
        const original = await this.material.read(projectId, chatId, attachment.source);
        if (
          !original.source ||
          original.source.digest !== sha(bytes) ||
          original.mimeType !== attachment.mimeType ||
          attachment.name !==
            previous?.attachments?.find(
              f => (f.attachmentId ?? basename(dirname(f.path ?? ''))) === attachment.source!.attachmentId,
            )?.name
        )
          throw unavailable(`#${index + 1} ${name}`);
        source = { path: original.source.path, stamp: original.source.stamp };
      }
      sources.push(source);
    }
    const refs = this.versions(projectId, unique);
    if ((await this.chats.state(projectId, chatId)).sessionId !== chatId) throw unavailable('chat');
    const saved = route
      ? attachments.map(f => ({ ...f, path: '' }))
      : await this.chats.saveAttachments(projectId, chatId, attachments);
    const files = saved.map(({ name, mimeType, path, data }, index) => ({
      index,
      original: sources[index],
      name,
      mimeType,
      path,
      attachmentId: basename(dirname(path)),
      digest: sha(Buffer.from(data, 'base64')),
    }));
    const value = {
      id,
      scope,
      text,
      references: refs,
      draft: document,
      files,
      route,
      revision: draft.revision,
      origin: draft.origin,
      originalFiles: draft.originalFiles,
      removed: draft.removed,
      removedAttachmentIds: draft.removedAttachmentIds,
    };
    const item: Staged = {
      ...value,
      digest: digest(value),
      deferred: route ? structuredClone(attachments) : undefined,
    };
    try {
      this.validate(item, projectId, chatId);
      if (this.pending.has(id)) throw unavailable('request');
    } catch (error) {
      await this.release(files);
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
    if (intent === 'referenceAccess') {
      const scope = this.scope(projectId, chatId);
      if (scope !== req.scope) throw unavailable('chat');
      const project = this.access.project?.(projectId);
      if (!project || project.id !== projectId) throw unavailable('project');
      // The canvas already owns the nodes. Return only the exclusions for this
      // version, never a second copy of titles, media or paths.
      const { canRead } = this.access;
      const denied = canRead ? project.nodes.filter(n => !canRead(projectId, n.id)).map(n => n.id) : [];
      return { scope, revision: project.revision, projectWide: !canRead, denied };
    }
    if (intent === 'stage') return this.stage(projectId, chatId, req.draft);
    if (intent === 'restore') return this.restore(projectId, chatId);
    if (intent === 'preview') {
      const { status, data, mimeType } = await this.material.read(projectId, chatId, req, req.thumbnail);
      if (status === 'file') return { status };
      return { status, data, mimeType };
    }
    if (intent === 'review') {
      if (!req.route || !req.draft.origin) throw unavailable('review');
      const handle = await this.stage(projectId, chatId, req.draft, req.route);
      const item = this.pending.get(handle.id)!;
      const ticket = { handle, route: req.route, revision: req.draft.revision!, token: randomUUID() };
      item.review = structuredClone(ticket);
      return ticket;
    }
    const { id, digest: signature } = req.handle;
    const scope = this.scope(projectId, chatId);
    const request = { clientRequestId: 'panel-' + id, clientId: scope, chatId, text: signature };
    if (intent === 'confirm') {
      const item = this.pending.get(id),
        ticket = item?.review;
      if (
        !item ||
        !ticket ||
        item.confirmed ||
        ticket.token !== req.token ||
        item.digest !== signature ||
        ticket.route !== req.route ||
        ticket.revision !== req.revision
      )
        throw unavailable('review');
      this.validate(item, projectId, chatId);
      item.files.forEach(stamp);
      item.confirmed = true;
      delete item.review;
      return ticket.handle;
    }
    if (intent === 'status') return this.receipts.status(projectId, request);
    if (intent === 'discard') {
      const item = this.pending.get(id);
      if (
        item &&
        item.scope === scope &&
        item.digest === signature &&
        (await this.receipts.status(projectId, request)) === 'absent' &&
        this.pending.get(id) === item &&
        !item.delivering
      ) {
        this.pending.delete(id);
        await this.release(item.files);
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
            if (
              item.route &&
              (!item.confirmed || item.route !== req.route || (item.route === 'steer') !== (intent === 'steer'))
            )
              throw unavailable('review');
            item.delivering = true;
            if (item.deferred) {
              item.files.forEach(stamp);
              const saved = await this.chats.saveAttachments(projectId, chatId, item.deferred);
              saved.forEach(({ path }, i) =>
                Object.assign(item.files[i], { path, attachmentId: basename(dirname(path)) }),
              );
              delete item.deferred;
            }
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
            const staged = this.pending.get(id);
            if (staged) staged.delivering = false;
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
