import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { ChatStore } from '../apps/desktop/main/agent/chat-store';
import { handoffDocument } from '../apps/desktop/renderer/agent-chat/outbox';
import { AgentSubmissions, type Delivery } from '../apps/desktop/main/agent/submissions';
import { createNode, createProject } from '../packages/shared/domain/domain';
import type { SubmissionHandle, RestoredDraft, ReviewTicket } from '../packages/shared/ipc/agent-submission';

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function fixture(canRead?: (projectId: string, nodeId: string) => boolean) {
  const dir = await mkdtemp(join(tmpdir(), 'agent-request-'));
  dirs.push(dir);
  const chats = new ChatStore(dir);
  const project = createProject('example');
  const node = createNode('text');
  project.nodes.push(node);
  const { sessionId: chatId } = await chats.createChat(project.id, 'codex-local', 'test');
  const scope = { method: 'submission' as const, chatId, projectId: project.id };
  const user = { id: 'one' };
  const requests = new AgentSubmissions(
    chats,
    { project: () => project, account: () => user.id, canRead },
    join(dir, 'receipts'),
  );
  const send = vi.fn(async (d: Delivery) => {
    d.beforePrompt();
    return { chatId, turnId: randomUUID(), status: 'running' as const };
  });
  const handle = (await requests.invoke(
    {
      ...scope,
      intent: 'stage',
      draft: {
        id: randomUUID(),
        text: '@a',
        references: [{ nodeId: node.id }],
        attachments: [{ name: 'note.txt', mimeType: 'text/plain', data: 'YWJj' }],
      },
    },
    send,
  )) as SubmissionHandle;
  const req = { ...scope, intent: 'send' as const, handle };
  return { send, dir, chats, user, req, requests, node };
}

it('scopes the reference view to the current account and chat without delivering content', async () => {
  for (const projectWide of [true, false]) {
    let readable = true;
    const { requests, user, req, send, node } = await fixture(projectWide ? undefined : () => readable);
    const { projectId, chatId } = req;
    const scope = requests.material.scope(projectId, chatId);
    const read = { method: 'submission', intent: 'referenceAccess', chatId, projectId, scope } as const;
    await expect(requests.invoke(read, send)).resolves.toEqual({
      scope,
      revision: expect.any(Number),
      projectWide,
      denied: [],
    });
    readable = false;
    await expect(requests.invoke(read, send)).resolves.toEqual({
      scope,
      revision: expect.any(Number),
      projectWide,
      denied: projectWide ? [] : [node.id],
    });
    await expect(requests.invoke({ ...read, chatId: randomUUID() }, send)).rejects.toThrow('chat');
    await expect(requests.invoke({ ...read, projectId: randomUUID() }, send)).rejects.toThrow('chat');
    user.id = 'changed';
    await expect(requests.invoke(read, send)).rejects.toThrow('chat');
    expect(send).not.toHaveBeenCalled();
  }
});

it('checks account, chat, version and token again without consuming a valid request on rejection', async () => {
  const { send, chats, user, req, requests, node } = await fixture();
  const other = await chats.createChat(req.projectId, 'codex-local', 'test');
  await expect(requests.invoke({ ...req, chatId: other.sessionId }, send)).rejects.toThrow();
  await expect(requests.invoke({ ...req, handle: { ...req.handle, digest: 'changed' } }, send)).rejects.toThrow();
  user.id = 'two';
  await expect(requests.invoke(req, send)).rejects.toThrow();
  user.id = 'one';
  const title = node.title;
  node.title = 'different';
  await expect(requests.invoke(req, send)).rejects.toThrow(node.id);
  expect(send).not.toHaveBeenCalled();
  node.title = title;
  expect(await Promise.all([requests.invoke(req, send), requests.invoke(req, send)])).toEqual(['accepted', 'accepted']);
  expect(send).toHaveBeenCalledTimes(1);
});
it('rejects same-size file replacement both before assembly and during session startup', async () => {
  const { dir, req, send, requests } = await fixture();
  const name = (await readdir(dir, { recursive: true })).find(f => f.endsWith('note.txt'))!;
  const path = join(dir, name);
  await expect(
    requests.invoke(req, async d => {
      await writeFile(path, 'def');
      d.beforePrompt();
      return send(d);
    }),
  ).rejects.toThrow('note.txt');
  await expect(requests.invoke(req, send)).rejects.toThrow('note.txt');
  expect(send).not.toHaveBeenCalled();
});

it('keeps separate widget references editable and rejects missing handoff targets without dropping them', async () => {
  const { requests, req, send, node } = await fixture();
  const project = createProject('example');
  project.nodes.push(node);
  const draft = { id: randomUUID(), text: 'answer', references: [{ nodeId: node.id }] };
  const stage = () =>
    requests.invoke(
      {
        method: 'submission',
        intent: 'stage',
        projectId: req.projectId,
        chatId: req.chatId,
        draft: { ...draft, draft: handoffDocument(draft, project) },
      },
      send,
    );
  expect(handoffDocument(draft, project).parts[0]).toMatchObject({
    type: 'reference',
    sourceNodeId: node.id,
    label: node.title,
  });
  await expect(stage()).resolves.toMatchObject({ id: draft.id });
  draft.id = randomUUID();
  draft.references.push({ nodeId: 'deleted' });
  expect(handoffDocument(draft, project).parts[2]).toMatchObject({
    type: 'reference',
    sourceNodeId: 'deleted',
    label: 'deleted',
  });
  await expect(stage()).rejects.toThrow('deleted');
  expect(send).not.toHaveBeenCalled();
});

it('requires each original to be kept or explicitly removed and binds the delivery route', async () => {
  const { requests, chats, req, dir, send } = await fixture();
  const { method, projectId, chatId } = req;
  const scope = { method, projectId, chatId };
  const originals = await chats.saveAttachments(
    projectId,
    chatId,
    ['YQ==', 'Yg=='].map(data => ({ name: 'same.txt', mimeType: 'text/plain', data })),
  );
  await chats.appendMessage(projectId, chatId, {
    role: 'user',
    id: randomUUID(),
    createdAt: Date.now(),
    parts: [{ id: 't', type: 'text', text: 'original' }],
    attachments: originals.map(({ path, name, mimeType }) => ({ path, name, mimeType })),
  });
  const files = async () => (await readdir(dir, { recursive: true })).filter(f => f.endsWith('.txt')).sort();
  const before = await files();
  const saved = (await requests.invoke({ ...scope, intent: 'restore' }, send)) as RestoredDraft;
  const draft = {
    text: 'edited',
    draft: handoffDocument({ text: 'edited' }),
    revision: 7,
    id: randomUUID(),
    origin: saved.origin,
    attachments: saved.files.slice(1),
  };
  const review = { ...scope, intent: 'review' as const, route: 'queue' as const, draft };
  await expect(requests.invoke(review, send)).rejects.toThrow('review');
  await expect(
    requests.invoke({ ...review, draft: { ...draft, removedAttachmentIds: [saved.files[1].attachmentId] } }, send),
  ).rejects.toThrow('review');
  const originalsById = saved.files.map(({ attachmentId, name, unverified }) => ({ attachmentId, name, unverified }));
  const removedAttachmentIds = [saved.files[0].attachmentId];
  for (const originalFiles of [
    originalsById.slice().reverse(),
    [{ ...originalsById[0], replacementIndex: 0 }, originalsById[1]],
    [{ ...originalsById[0], unverified: false }, originalsById[1]],
    [{ ...originalsById[0], name: 'renamed.txt' }, originalsById[1]],
  ]) {
    await expect(
      requests.invoke({ ...review, draft: { ...draft, removedAttachmentIds, originalFiles } }, send),
    ).rejects.toThrow('review');
  }
  const ticket = (await requests.invoke(
    { ...review, draft: { ...draft, removedAttachmentIds, originalFiles: originalsById } },
    send,
  )) as ReviewTicket;
  expect(await files()).toEqual(before);
  const confirm = { ...scope, intent: 'confirm' as const, ...ticket };
  await expect(requests.invoke({ ...confirm, revision: 8 }, send)).rejects.toThrow();
  await expect(requests.invoke({ ...confirm, route: 'send' }, send)).rejects.toThrow();
  await requests.invoke(confirm, send);
  await expect(requests.invoke(confirm, send)).rejects.toThrow();
  await expect(
    requests.invoke({ ...scope, intent: 'send', handle: ticket.handle, route: 'send' }, send),
  ).rejects.toThrow();
  expect(send).not.toHaveBeenCalled();
  await requests.invoke({ ...scope, intent: 'discard', handle: ticket.handle }, send);
  expect(await files()).toEqual(before);
  await requests.invoke({ ...scope, intent: 'discard', handle: req.handle }, send);
  expect(await files()).toEqual(before.filter(f => f.endsWith('same.txt')));
});
