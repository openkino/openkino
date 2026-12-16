export interface CanvasGenerationPermissions {
  text: boolean;
  image: boolean;
  video: boolean;
}
/** Host-owned authorization for one local session and one project. */
export interface CanvasAgentGrant {
  projectId: string;
  revision: number;
  access: 'read' | 'edit';
  generation: CanvasGenerationPermissions;
  /** Revocation fences keep older turns restricted after a switch is re-enabled. */
  revokedAt: { edit: number; text: number; image: number; video: number };
}
export interface CanvasAgentGrantUpdate {
  expectedRevision: number;
  access: 'read' | 'edit';
  generation: CanvasGenerationPermissions;
}
const plain = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const keys = (value: Record<string, unknown>, allowed: string[]) =>
  Object.keys(value).length === allowed.length && Object.keys(value).every(key => allowed.includes(key));
const revision = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;
export function validateCanvasProjectId(value: unknown): asserts value is string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,160}$/.test(value)) throw new Error('无效画布项目 ID');
}

function validGeneration(value: unknown): value is CanvasGenerationPermissions {
  return (
    plain(value) && keys(value, ['text', 'image', 'video']) && Object.values(value).every(v => typeof v === 'boolean')
  );
}

export function validateCanvasAgentGrant(value: unknown): asserts value is CanvasAgentGrant {
  if (
    !plain(value) ||
    !keys(value, ['projectId', 'revision', 'access', 'generation', 'revokedAt']) ||
    !revision(value.revision) ||
    (value.access !== 'read' && value.access !== 'edit') ||
    !validGeneration(value.generation) ||
    !plain(value.revokedAt) ||
    !keys(value.revokedAt, ['edit', 'text', 'image', 'video']) ||
    Object.values(value.revokedAt).some(v => !revision(v) || v > Number(value.revision))
  )
    throw new Error('无效画布生成授权');
  validateCanvasProjectId(value.projectId);
}
export function validateCanvasAgentGrantUpdate(value: unknown): asserts value is CanvasAgentGrantUpdate {
  if (
    !plain(value) ||
    !keys(value, ['expectedRevision', 'access', 'generation']) ||
    !revision(value.expectedRevision) ||
    (value.access !== 'read' && value.access !== 'edit') ||
    !validGeneration(value.generation)
  )
    throw new Error('无效画布生成授权设置');
}
export function defaultCanvasGrant(projectId: string, access: 'read' | 'edit' = 'edit'): CanvasAgentGrant {
  validateCanvasProjectId(projectId);
  return {
    projectId,
    revision: 0,
    access,
    generation: { text: true, image: false, video: false },
    revokedAt: { edit: 0, text: 0, image: 0, video: 0 },
  };
}
/** Read access is unconditional; this intersection only controls edits/generation. */
export function effectiveCanvasGrant(snapshot: CanvasAgentGrant, current: CanvasAgentGrant): CanvasAgentGrant {
  validateCanvasAgentGrant(snapshot);
  validateCanvasAgentGrant(current);
  if (snapshot.projectId !== current.projectId || snapshot.revision > current.revision)
    throw new Error('画布授权身份或版本不一致');
  const permits = (kind: keyof CanvasGenerationPermissions) =>
    snapshot.generation[kind] && current.generation[kind] && snapshot.revision >= current.revokedAt[kind];
  return {
    ...structuredClone(current),
    access:
      snapshot.access === 'edit' && current.access === 'edit' && snapshot.revision >= current.revokedAt.edit
        ? 'edit'
        : 'read',
    generation: { text: permits('text'), image: permits('image'), video: permits('video') },
  };
}
export interface CanvasAgentContext {
  projectId: string;
  selectedNodeIds: string[];
  access: 'read' | 'edit';
  /** Captured by the host, never accepted as new authority from a renderer. */
  grant?: CanvasAgentGrant;
}
export function validateCanvasAgentContext(value: unknown): asserts value is CanvasAgentContext | undefined {
  if (value === undefined) return;
  const v = value as CanvasAgentContext;
  if (
    !v ||
    typeof v !== 'object' ||
    Array.isArray(v) ||
    Object.keys(v).some(k => !['projectId', 'selectedNodeIds', 'access', 'grant'].includes(k)) ||
    typeof v.projectId !== 'string' ||
    !/^[A-Za-z0-9_-]{1,160}$/.test(v.projectId) ||
    !['read', 'edit'].includes(v.access) ||
    !Array.isArray(v.selectedNodeIds) ||
    v.selectedNodeIds.length > 200 ||
    v.selectedNodeIds.some(id => typeof id !== 'string' || !/^[A-Za-z0-9_.:-]{1,160}$/.test(id))
  )
    throw new Error('无效画布上下文');
  if (v.grant !== undefined) {
    validateCanvasAgentGrant(v.grant);
    if (v.grant.projectId !== v.projectId) throw new Error('画布授权与项目不一致');
  }
}
