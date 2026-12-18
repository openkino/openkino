import { ToolRecoveryError, toolFailure } from '../../../../packages/shared/ipc/agent-tool-errors';
import type { ProjectLease, ProjectRuntimeRegistry } from '../canvas/project-runtime';
import type { LocalMcpService } from './canvas-agent-mcp';
import type { ProjectStore } from '../canvas/storage';

export type TurnIdentity = { projectId: string; chatId: string; turnId: string };
const revoked = () => new ToolRecoveryError('BINDING_REVOKED', 'This project turn has ended or lost access.');

/** Created only by the host when it admits a turn. Never serialized into a
 * model request, persisted with history, or looked up by the current tab. */
export class ProjectTurn {
  private readonly controller = new AbortController();

  readonly signal = this.controller.signal;

  readonly generation = Symbol('turn');

  private readonly lease: Promise<ProjectLease>;

  private readonly expiresAt: number;

  private readOnly = false;

  private readonly writeRevision: string;

  private readonly originalWindow?: symbol;

  private readonly instance: symbol;

  constructor(
    private readonly registry: ProjectRuntimeRegistry,
    readonly identity: Readonly<TurnIdentity>,
    private readonly windowToken: () => symbol | undefined,
    lifetimeMs = 24 * 60 * 60 * 1000,
  ) {
    Object.freeze(identity);
    this.writeRevision = registry.backgroundWrites.revision;
    this.readOnly = !registry.permitsBackgroundWrite(this.writeRevision);
    this.originalWindow = windowToken();
    this.instance = registry.instanceId(identity.projectId);
    this.expiresAt = Date.now() + lifetimeMs;
    const timer = setTimeout(() => this.revoke(), lifetimeMs);
    timer.unref?.();
    const detach = registry.onInvalidation(identity.projectId, () => this.revoke());
    this.signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        detach();
        void this.lease.then(
          lease => lease.release(),
          () => {},
        );
      },
      { once: true },
    );
    this.lease = registry.acquire(identity.projectId, 'turn', this.instance);
    void this.lease.catch(() => this.revoke());
  }

  async ready() {
    await this.lease;
    this.assert();
  }

  revoke() {
    this.controller.abort(revoked());
  }

  access() {
    this.assert();
    return this.readOnly || !this.registry.permitsBackgroundWrite(this.writeRevision) ? 'read' : 'edit';
  }

  restrictToRead() {
    this.readOnly = true;
  }

  assert(write = false) {
    if (!this.signal.aborted && Date.now() >= this.expiresAt) this.revoke();
    if (this.signal.aborted || this.registry.instanceId(this.identity.projectId) !== this.instance) throw revoked();
    if (write && (this.readOnly || !this.registry.permitsBackgroundWrite(this.writeRevision)))
      throw new ToolRecoveryError('PERMISSION_CHANGED', 'Project access is now read-only.');
  }

  windowAvailable() {
    return !!this.originalWindow && this.originalWindow === this.windowToken();
  }

  async holdApproval() {
    this.assert(true);
    const approval = await this.registry.acquire(this.identity.projectId, 'approval', this.instance);
    try {
      this.assert(true);
      return approval;
    } catch (error) {
      approval.release();
      throw error;
    }
  }

  run<T>(store: ProjectStore, project: boolean, action: () => T) {
    const validate = () => {
      this.assert(true);
      if (!project && !this.windowAvailable()) throw revoked();
    };
    this.assert();
    return store.withTurnWrites(this.identity.projectId, validate, action);
  }
}

// Deliberate allowlist. New or UI-dependent tools must stay window-bound
// until their entire implementation (including nested commands) is audited.
const reads = new Set([
  'canvas_get_context',
  'canvas_read_nodes',
  'canvas_query',
  'canvas_preview_generation',
  'canvas_video_overview',
  'canvas_video_inspect',
  'track_progress',
]);
const writes = new Set([
  'canvas_create_node',
  'canvas_update_node',
  'canvas_batch_edit',
  'canvas_manage_nodes',
  'canvas_set_references',
  'canvas_generate_media',
  'canvas_connect_nodes',
]);

export function routeTurnTools(turn: ProjectTurn, project: LocalMcpService, window: LocalMcpService): LocalMcpService {
  return {
    tools: project.tools,
    async call(name, args, signal) {
      try {
        turn.assert();
        if (['bindingId', 'projectId', 'windowId', 'chatId', 'turnId'].some(field => Object.hasOwn(args, field)))
          throw new ToolRecoveryError('PERMISSION_DENIED', 'The host fixes the scope of each turn.');
        if (typeof args.workspaceFile === 'string' && args.workspaceFile.split(/[\\/]/).includes('..'))
          throw new ToolRecoveryError('PERMISSION_DENIED', 'Use a file inside this project workspace.');
        if (
          (name === 'canvas_get_context' && ['templates', 'elements'].includes(String(args.collection))) ||
          (args.sourceProjectId !== undefined && args.sourceProjectId !== turn.identity.projectId)
        )
          throw new ToolRecoveryError('PERMISSION_DENIED', 'This request requires access outside the current project.');
        const namedEdit = typeof args.editNodeId === 'string' && args.editNodeId.length > 0;
        const read =
          (namedEdit && name === 'read_edit') ||
          (reads.has(name) && !(name === 'track_progress' && ['recover', 'cancel'].includes(String(args.action))));
        const scoped =
          read ||
          (namedEdit && (name === 'apply_edit' || name === 'export_edit')) ||
          writes.has(name) ||
          name === 'track_progress';
        if (!scoped && !turn.windowAvailable()) {
          const reason = {
            state: 'waiting',
            code: 'PROJECT_NOT_OPEN',
            committed: false,
            retrySafe: false,
            message:
              'This step requires the original live window. Ask the user to review the target in the foreground. Do not replay it.',
          };
          return {
            isError: true,
            structuredContent: reason,
            content: [{ type: 'text', text: JSON.stringify(reason) }],
          };
        }
        turn.assert(!read);
        const result = await (scoped ? project : window).call(name, args, signal);
        if (read) turn.assert();
        return result;
      } catch (error) {
        return toolFailure(error);
      }
    },
    dispose() {
      project.dispose();
      window.dispose();
    },
  };
}
