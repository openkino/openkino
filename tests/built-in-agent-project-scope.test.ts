import { describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { ProjectStore } from '../apps/desktop/main/canvas/storage';
import { defaultCanvasGrant } from '../packages/shared/domain/canvas-agent';
import type { CanvasToolSession } from '../packages/shared/domain/canvas-tool-runtime';
import { hostedGenerationConfig } from '../packages/shared/ipc/platform-generation';
import { CanvasAgentTools } from '../apps/desktop/main/agent/canvas-agent-tools';
import { createDesktopControl } from '../apps/desktop/main/agent/desktop-control';
import { ToolRecoveryError } from '../packages/shared/ipc/agent-tool-errors';

function parseToolPayload(result: { content: Array<{ type: string; text?: string }> }) {
  const text = result.content.find(part => part.type === 'text')?.text ?? '{}';
  return JSON.parse(text) as Record<string, unknown>;
}

describe('Built-in Agent single-desktop project isolation', () => {
  it('blocks project enumeration/creation/switching/global settings on implicit built-in control while allowing normal current-project reads and writes', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'openkino-agent-scope-'));
    try {
      const store = new ProjectStore(root);
      await store.initialize();
      const projectA = store.current;
      const projectB = await store.create('Project B');

      // Single window runtime selection source of truth.
      const selection = { currentId: projectA.id };
      const runInWindow = <T>(action: () => T) => store.withSelection(selection, action);
      await runInWindow(() => store.select(projectA.id));

      const canvasTools = new CanvasAgentTools({
        store,
        receiptRoot: path.join(root, 'receipts'),
        imageDefaults: () => hostedGenerationConfig('image'),
        generate: vi.fn(),
      });

      const control = createDesktopControl({
        desktopLanguage: vi.fn(),
        implicit: {
          projectId: projectA.id,
          clientId: randomUUID(),
          navigationToken: () => runInWindow(() => store.navigationToken),
        },
        windows: () =>
          selection.currentId === projectA.id
            ? [{ windowId: 1, projectId: projectA.id, name: projectA.name, desktopId: 'd1', desktopNumber: 1 }]
            : [],
        connect: async ({ windowId, projectId, access, clientId }) => {
          if (projectId !== projectA.id || windowId !== 1) throw new Error('内置 Agent 不能连接其他画布');
          const navigation = runInWindow(() => store.navigationToken);
          const valid = () =>
            selection.currentId === projectId && runInWindow(() => store.navigationToken) === navigation;
          const invalidReason = () =>
            selection.currentId !== projectId
              ? '原窗口已切换到其他项目'
              : runInWindow(() => store.navigationToken) !== navigation
                ? '原窗口切换过项目后又打开了此项目，旧绑定按设计失效'
                : undefined;
          const grant = defaultCanvasGrant(projectId, access);
          const session: CanvasToolSession = {
            id: `internal-${access}-${projectId}-${clientId}`,
            title: 'Built-in Agent',
            cwd: path.join(root, 'agent', 'projects', projectId),
            permissionMode: 'acceptEdits',
            canvasContext: { projectId, selectedNodeIds: [], access, grant },
          };
          const bound = runInWindow(() =>
            canvasTools.bind(session, { approve: async () => ({ allow: true }) }, new AbortController().signal),
          );
          return {
            bound,
            valid,
            invalidReason,
            run: action =>
              runInWindow(() => {
                if (!valid()) throw new ToolRecoveryError('BINDING_REVOKED', invalidReason() ?? '画布绑定已失效');
                return action();
              }),
            dispose: () => bound.dispose(),
          };
        },
      });

      // Tool catalog must never expose cross-project or global desktop control tools.
      const toolNames = new Set(control.tools.map(t => t.name));
      for (const forbidden of [
        'list_projects',
        'get_active_project',
        'create_project',
        'target_project',
        'desktop_confirm',
        'desktop_release',
        'desktop_open_view',
        'desktop_language',
        'agent_chat_list',
        'agent_chat_send',
      ]) {
        expect(toolNames.has(forbidden)).toBe(false);
      }

      // Direct calls bypassing tools/list are rejected without side effects.
      for (const [tool, input] of [
        ['canvas_platform', { action: 'logout' }],
        ['list_projects', {}],
        ['get_active_project', {}],
        ['create_project', { name: 'Sneaky' }],
        ['target_project', { projectId: projectB.id, access: 'edit' }],
        ['desktop_confirm', { confirmationId: 'deadbeef' }],
        ['desktop_language', { action: 'set', locale: 'en' }],
      ] as const) {
        const res = await control.call(tool, input);
        expect(res.isError).toBe(true);
        const payload = parseToolPayload(res);
        expect(payload.committed).toBe(false);
      }

      // Normal read and write on current project A work.
      const ctx = await control.call('canvas_get_context', { overview: true });
      expect(ctx.isError, JSON.stringify(ctx)).toBeFalsy();
      expect(parseToolPayload(ctx as { content: Array<{ type: string; text?: string }> }).projectId).toBe(projectA.id);

      const created = await control.call('canvas_create_node', {
        operationId: 'op-create-a-1',
        kind: 'text',
        title: 'Scene 1',
        text: 'Opening shot',
        x: 100,
        y: 100,
      });
      expect(created.isError, JSON.stringify(created)).toBeFalsy();
      expect(store.get(projectA.id).nodes.some(node => node.title === 'Scene 1')).toBe(true);
      expect(store.get(projectB.id).nodes).toHaveLength(0);

      // Pause the real command at entry to the store queue, after tool authorization.
      const dispatch = store.dispatch.bind(store);
      let resume!: () => void;
      const paused = new Promise<void>(resolve => {
        resume = resolve;
      });
      let entered!: () => void;
      const ready = new Promise<void>(resolve => {
        entered = resolve;
      });
      vi.spyOn(store, 'dispatch').mockImplementationOnce(async (...args) => {
        entered();
        await paused;
        return dispatch(...args);
      });
      const before = store.get(projectA.id);
      const pending = control.call('canvas_create_node', {
        operationId: 'op-in-flight',
        kind: 'text',
        title: 'Delayed',
        text: 'Never persisted',
      });
      await ready;
      // Switch A -> B -> A: old binding is revoked on switch and stays revoked even after returning to A.
      await runInWindow(() => store.select(projectB.id));
      control.prune();
      await runInWindow(() => store.select(projectA.id));

      resume();
      expect(parseToolPayload(await pending)).toMatchObject({ code: 'BINDING_REVOKED', committed: false });
      expect(store.get(projectA.id)).toEqual(before);
      expect(store.get(projectB.id).nodes).toHaveLength(0);

      const revBeforeStaleWrite = store.get(projectA.id).revision;
      const nodesBeforeStaleWrite = store.get(projectA.id).nodes.length;

      const staleWrite = await control.call('canvas_create_node', {
        operationId: 'op-stale-a-2',
        kind: 'text',
        title: 'Stale Write',
        text: 'Should never commit',
        x: 200,
        y: 200,
      });
      expect(staleWrite.isError).toBe(true);
      const stalePayload = parseToolPayload(staleWrite);
      expect(stalePayload.code).toBe('BINDING_REVOKED');
      expect(stalePayload.committed).toBe(false);
      expect(store.get(projectA.id).revision).toBe(revBeforeStaleWrite);
      expect(store.get(projectA.id).nodes).toHaveLength(nodesBeforeStaleWrite);

      // New user turn on currently open Project A explicitly reauthorizes and succeeds.
      control.reauthorizeImplicit();
      const freshWrite = await control.call('canvas_create_node', {
        operationId: 'op-fresh-a-3',
        kind: 'text',
        title: 'Fresh Turn Node',
        text: 'Authorized after return',
        x: 300,
        y: 200,
      });
      expect(freshWrite.isError, JSON.stringify(freshWrite)).toBeFalsy();
      expect(store.get(projectA.id).nodes.some(node => node.title === 'Fresh Turn Node')).toBe(true);

      control.dispose();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('keeps external Agent multi-project targeting reusing the single window and following authorization', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'openkino-external-scope-'));
    try {
      const store = new ProjectStore(root);
      await store.initialize();
      const projectA = store.current;
      const projectB = await store.create('Project B');
      const selection = { currentId: projectA.id };
      const runInWindow = <T>(action: () => T) => store.withSelection(selection, action);
      await runInWindow(() => store.select(projectA.id));

      const canvasTools = new CanvasAgentTools({
        store,
        receiptRoot: path.join(root, 'receipts'),
        imageDefaults: () => hostedGenerationConfig('image'),
        generate: vi.fn(),
      });
      const openProject = vi.fn(async (id: string) => {
        await runInWindow(() => store.select(id));
        return 1;
      });
      const authorizedClients = new Set<string>();
      const clientId = randomUUID();

      const external = createDesktopControl({
        projects: () => store.list(),
        activeProject: () => ({ projectId: selection.currentId }),
        openProject,
        authorizeNavigation: async ({ projectId, access, clientId: cid }) => {
          if (access === 'edit' && !authorizedClients.has(`${cid}:${projectId}`)) throw new Error('需要用户授权编辑');
        },
        windows: () => [
          {
            windowId: 1,
            projectId: selection.currentId,
            name: store.get(selection.currentId).name,
            desktopId: 'd1',
            desktopNumber: 1,
          },
        ],
        connect: async ({ windowId, projectId, access, clientId: cid }) => {
          if (access === 'edit' && cid && !authorizedClients.has(`${cid}:${projectId}`)) {
            throw new Error('需要用户授权编辑');
          }
          const navigation = runInWindow(() => store.navigationToken);
          const valid = () =>
            windowId === 1 &&
            selection.currentId === projectId &&
            runInWindow(() => store.navigationToken) === navigation;
          const grant = defaultCanvasGrant(projectId, access);
          const session: CanvasToolSession = {
            id: `external-${access}-${projectId}-${cid}`,
            title: 'External Agent',
            cwd: root,
            permissionMode: access === 'edit' ? 'acceptEdits' : 'plan',
            canvasContext: { projectId, selectedNodeIds: [], access, grant },
          };
          const bound = runInWindow(() =>
            canvasTools.bind(session, { approve: async () => ({ allow: true }) }, new AbortController().signal),
          );
          return { bound, valid, run: action => runInWindow(action), dispose: () => bound.dispose() };
        },
      });

      // External Agent sees project management tools.
      expect(external.tools.some(t => t.name === 'list_projects')).toBe(true);
      expect(external.tools.some(t => t.name === 'target_project')).toBe(true);

      // Queries and declined edits must leave the current selection untouched.
      for (const input of [{}, { navigation: 'none' }, { windowId: 1, navigation: 'focus' }, { access: 'edit' }]) {
        const response = await external.call('target_project', { projectId: projectB.id, clientId, ...input });
        expect.soft(response.isError).toBe(true);
        expect.soft(openProject).not.toHaveBeenCalled();
        expect.soft(selection.currentId).toBe(projectA.id);
      }
      const denied = await external.call('target_project', {
        projectId: projectB.id,
        access: 'edit',
        clientId,
        navigation: 'show',
      });
      expect(denied.isError).toBe(true);
      expect(openProject).not.toHaveBeenCalled();
      expect(selection.currentId).toBe(projectA.id);

      // After authorization is saved, external edit targeting Project B reuses the single window and succeeds.
      authorizedClients.add(`${clientId}:${projectB.id}`);
      const allowed = await external.call('target_project', {
        projectId: projectB.id,
        access: 'edit',
        clientId,
        navigation: 'show',
      });
      expect(allowed.isError, JSON.stringify(allowed)).toBeFalsy();
      const bindingId = parseToolPayload(allowed).bindingId as string;
      const writeB = await external.call('canvas_create_node', {
        bindingId,
        operationId: 'ext-b-1',
        kind: 'text',
        title: 'External Node B',
        text: 'Authorized external write',
        x: 120,
        y: 120,
      });
      expect(writeB.isError, JSON.stringify(writeB)).toBeFalsy();
      expect(store.get(projectB.id).nodes.some(n => n.title === 'External Node B')).toBe(true);
      expect(openProject).toHaveBeenCalledTimes(1);

      external.dispose();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('does not inject desktop-control into built-in AcpRuntime PATH while preserving readDirectories and terminal access', () => {
    const acpSource = readFileSync(path.resolve(__dirname, '../apps/desktop/main/agent/acp-runtime.ts'), 'utf8');
    expect(acpSource).not.toContain('path.join(context.dataRoot, "desktop-control")');
    expect(acpSource).toContain('readDirectories: context.readDirectories ?? []');
  });
});
