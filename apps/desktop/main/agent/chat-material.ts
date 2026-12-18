import sharp from 'sharp';
import { createHash } from 'node:crypto';
import { constants, lstatSync, realpathSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import type { AgentMessage, AgentMessageAttachment } from '../../../../packages/shared/ipc/agent-chat-contract';
import type { AttachmentStatus, AttachmentKey } from '../../../../packages/shared/ipc/agent-submission';
import type { ChatStore } from './chat-store';

export const sha = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');
export const digest = (value: unknown) => sha(JSON.stringify(value));
const formats = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
// Decode a frame too. Metadata alone accepts truncated PNG/JPEG files.
export async function inspectImage(bytes: Buffer, mime: string): Promise<AttachmentStatus> {
  if (!formats.has(mime)) return 'file';
  try {
    const image = sharp(bytes, { limitInputPixels: 100_000_000, failOn: 'warning' });
    const { format } = await image.metadata();
    if ('image/' + format !== mime) return 'mismatch';
    await image.resize(1, 1).raw().toBuffer();
    return 'ready';
  } catch {
    return 'corrupt';
  }
}

function identity(file: AgentMessageAttachment) {
  return file.attachmentId ?? basename(dirname(file.path ?? ''));
}

type Source = { path: string; digest: string; stamp: string };
export function stamp(path: string) {
  const stat = lstatSync(path, { bigint: true });
  if (!stat.isFile() || !(stat.mode & 0o400n) || stat.nlink !== 1n || realpathSync(path) !== resolve(path))
    throw Error('denied');
  return [stat.dev, stat.ino, stat.size, stat.ctimeNs].join('/');
}
export type Material = { status: AttachmentStatus; data?: string; mimeType?: string; source?: Source };
export class ChatMaterial {
  constructor(
    private chats: ChatStore,
    readonly account: () => string,
    private accountId: () => string,
    private canRead?: (projectId: string, nodeId: string) => boolean,
  ) {}

  scope(pid: string, cid: string) {
    return digest([this.account(), pid, cid]);
  }

  owner() {
    return digest(this.accountId());
  }

  owns(message: AgentMessage) {
    return !message.owner || message.owner === this.owner();
  }

  publicMessage(pid: string, cid: string, message: AgentMessage): AgentMessage {
    if (message.role !== 'user') return message;
    const { owner, attachments, ...rest } = message;
    if (owner && owner !== this.owner())
      return { role: 'user', id: message.id, parts: [], createdAt: message.createdAt };
    if (this.canRead && rest.references) {
      rest.references = rest.references.map(ref => (this.canRead!(pid, ref.nodeId) ? ref : { ...ref, denied: true }));
    }
    if (!attachments?.length) return rest;
    return {
      ...rest,
      attachments: attachments.map((file, index) => ({
        name: file.name,
        mimeType: file.mimeType,
        digest: file.digest,
        attachmentId: identity(file),
        scope: this.scope(pid, cid),
        order: index,
        size: file.size,
      })),
    };
  }

  async history(pid: string, cid: string, messageId?: string) {
    const state = await this.chats.state(pid, cid);
    if (state.sessionId !== cid) return;
    const message = state.messages.reverse().find(m => m.role === 'user' && (!messageId || m.id === messageId));
    return message && this.owns(message) ? message : undefined;
  }

  async read(pid: string, cid: string, key: AttachmentKey, thumbnail = false): Promise<Material> {
    const denied: Material = { status: 'denied' };
    if (key.scope !== this.scope(pid, cid)) return denied;
    try {
      const message = await this.history(pid, cid, key.messageId);
      const matches = message?.attachments?.filter(f => identity(f) === key.attachmentId);
      if (!key.messageId || !matches || matches.length !== 1 || !/^[a-zA-Z0-9_-]+$/.test(key.attachmentId))
        return denied;
      const file = matches[0];
      const dir = await this.chats.attachmentRoot(pid, cid);
      const path = join(dir, key.attachmentId, file.name);
      if (
        !file.path ||
        basename(file.name) !== file.name ||
        resolve(file.path) !== path ||
        realpathSync(dirname(path)) !== dirname(path)
      )
        return denied;
      const before = stamp(path);
      const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
      const bytes = await (async () => {
        try {
          const st = await handle.stat({ bigint: true });
          if ([st.dev, st.ino, st.size, st.ctimeNs].join('/') !== before) throw Error('denied');
          return await handle.readFile();
        } finally {
          await handle.close();
        }
      })();
      const hash = sha(bytes);
      const status = await inspectImage(bytes, file.mimeType);
      if (status === 'corrupt' || status === 'mismatch') return { status };
      if (file.digest && file.digest !== hash) return { status: 'changed' };
      const content =
        thumbnail && status === 'ready'
          ? await sharp(bytes)
              .rotate()
              .resize({ width: 120, height: 120, fit: 'inside', withoutEnlargement: true })
              .png()
              .toBuffer()
          : bytes;
      if (stamp(path) !== before || key.scope !== this.scope(pid, cid)) return denied;
      return {
        status: file.digest ? status : status === 'file' ? 'file' : 'unverified',
        mimeType: thumbnail ? 'image/png' : file.mimeType,
        data: content.toString('base64'),
        source: { path, digest: hash, stamp: before },
      };
    } catch (e) {
      return (e as NodeJS.ErrnoException).code === 'ENOENT' ? { status: 'missing' } : denied;
    }
  }
}
