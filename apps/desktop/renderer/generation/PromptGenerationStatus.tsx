import {
  createContext,
  memo,
  useContext,
  useMemo,
  useSyncExternalStore,
  useEffect,
  useState,
  useCallback,
  type ReactNode,
} from 'react';
import type { CanvasNode, GenerationTask, Project, PromptSnapshot } from '../../../../packages/shared/ipc/types';
import {
  indexPromptSources,
  indexActivePromptTasks,
  nodePromptSource,
  promptComparisonKey,
  promptGenerationState,
  promptSnapshot,
  type PromptSources,
} from '../../../../packages/shared/media/prompt-generation-state';
import { peekProjectTextDraft, subscribeDraftChanges } from '../canvas/draft-registry';
import './prompt-generation-status.css';
import { generationPreflightFailure } from '../../../../packages/shared/models/generation-ui';
import { orderedReferences } from '../../../../packages/shared/domain/references';
import { desktopMessage } from '../../../../packages/shared/i18n/desktop-i18n';
import { useDesktopLanguage } from '../shared-ui/desktop-language';

const ProjectContext = createContext<Project | null>(null);
const Context = createContext<{
  projectId: string;
  sources: PromptSources;
  active: Map<string, GenerationTask>;
  compactNodes: ReadonlySet<string>;
  registerCompact: (id: string) => () => void;
} | null>(null);
export function PromptGenerationProvider({ project, children }: { project: Project; children: ReactNode }) {
  const [compactNodes, setCompactNodes] = useState<ReadonlySet<string>>(new Set());
  const registerCompact = useCallback((id: string) => {
    setCompactNodes(previous => new Set(previous).add(id));
    return () =>
      setCompactNodes(previous => {
        const next = new Set(previous);
        next.delete(id);
        return next;
      });
  }, []);
  const active = useMemo(() => indexActivePromptTasks(project.tasks), [project.tasks]);
  const sources = useMemo(
    () => indexPromptSources(project),
    [project.assets, project.tasks, project.nodes, project.edges],
  );
  const value = useMemo(
    () => ({ projectId: project.id, sources, active, compactNodes, registerCompact }),
    [project.id, sources, active, compactNodes, registerCompact],
  );
  return (
    <ProjectContext.Provider value={project}>
      <Context.Provider value={value}>{children}</Context.Provider>
    </ProjectContext.Provider>
  );
}

type StatusProps = {
  node: CanvasNode;
  assetId?: string;
  compact?: boolean;
  selected?: boolean;
  placeholder?: { text: string; interrupted: boolean; needsUser: boolean };
};

/** Resolve shared indexes here; unchanged node-specific inputs skip presentation. */
export function PromptGenerationStatus({
  node,
  assetId = node.assetId,
  compact = false,
  selected = false,
  placeholder,
}: StatusProps) {
  const context = useContext(Context);
  const registerCompact = context?.registerCompact;
  useEffect(() => (compact ? registerCompact?.(node.id) : undefined), [compact, node.id, registerCompact]);
  const props = {
    node,
    assetId,
    compact,
    placeholder,
    projectId: context?.projectId,
    source: context ? nodePromptSource(node, context.sources, assetId) : undefined,
    localEdit: Boolean(assetId && context?.sources.localEditAssetIds?.has(assetId)),
    active: context?.active.get(node.id),
    hideBadge: Boolean(selected && context?.compactNodes.has(node.id)),
  };
  return placeholder ? <PlaceholderStatus {...props} /> : <StatusPresentation {...props} />;
}

function PlaceholderStatus(props: PresentationProps) {
  const project = useContext(ProjectContext);
  return <StatusPresentation {...props} project={project} />;
}

type PresentationProps = Omit<StatusProps, 'selected'> & {
  projectId?: string;
  source?: PromptSnapshot | null;
  localEdit: boolean;
  active?: GenerationTask;
  hideBadge: boolean;
  project?: Project | null;
};

/** Passive observer: never takes ownership of the composer's writer/flush. */
const StatusPresentation = memo(
  function StatusPresentation({
    node,
    assetId,
    compact,
    placeholder,
    projectId,
    source,
    localEdit,
    active,
    hideBadge,
    project,
  }: PresentationProps) {
    const locale = useDesktopLanguage()?.locale ?? 'en';
    const readDraft = () => (projectId ? peekProjectTextDraft(projectId, `${node.id}:prompt-document`) : undefined);
    const serialized = useSyncExternalStore(subscribeDraftChanges, () => {
      const draft = readDraft();
      return draft?.dirty ? draft.value : null;
    });
    let draft = promptSnapshot(node);
    let origin = node.promptEditOrigin;
    if (serialized) {
      try {
        const value = JSON.parse(serialized) as PromptSnapshot;
        draft = {
          prompt: value.prompt ?? '',
          ...(value.promptDocument ? { promptDocument: value.promptDocument } : {}),
        };
        if (assetId && origin?.assetId !== assetId) {
          const base = JSON.parse(readDraft()!.base) as PromptSnapshot;
          origin = {
            assetId,
            prompt: base.prompt ?? '',
            ...(base.promptDocument ? { promptDocument: base.promptDocument } : {}),
          };
        }
      } catch {
        /* A malformed local draft cannot establish historical evidence. */
      }
    }
    if (placeholder) {
      const issue =
        project && node.config
          ? generationPreflightFailure(
              locale,
              node.kind,
              node.config,
              draft.prompt,
              orderedReferences(project, node.id),
              project.assets,
              draft.promptDocument,
            )?.message
          : undefined;
      const text =
        issue && placeholder.needsUser ? placeholder.text.replace(/等你点生成/g, '补齐后即可生成') : placeholder.text;
      return (
        <>
          <span className='agent-placeholder-status' role='status'>
            {placeholder.interrupted ? desktopMessage(locale, 'canvas.promptStatus.interrupted', { text }) : text}
          </span>
          {issue && (
            <span className='agent-placeholder-preflight'>
              {desktopMessage(locale, 'canvas.promptStatus.preflight', { issue })}
            </span>
          )}
        </>
      );
    }
    if (!projectId) return null;
    const sources: PromptSources = new Map();
    if (assetId && source !== undefined) sources.set(assetId, source);
    if (assetId && localEdit) sources.localEditAssetIds = new Set([assetId]);
    const state = promptGenerationState(node, sources, draft, active, assetId, origin);
    if (state === 'clean' || state === 'running') return null;
    const unknown = !source;
    const label = desktopMessage(
      locale,
      state === 'unknown'
        ? 'canvas.promptStatus.unknown'
        : state === 'modified-running'
          ? 'canvas.promptStatus.modified'
          : 'canvas.promptStatus.pending',
    );
    const explanation = desktopMessage(
      locale,
      state === 'unknown'
        ? 'canvas.promptStatus.unknownDetail'
        : state === 'modified-running'
          ? 'canvas.promptStatus.modifiedDetail'
          : !assetId
            ? 'canvas.promptStatus.pendingDetail'
            : unknown
              ? 'canvas.promptStatus.modifiedUnknown'
              : 'canvas.promptStatus.modifiedExisting',
    );
    return (
      <span
        className={`prompt-generation-status${compact ? ' compact' : ''}`}
        data-prompt-state={state}
        data-prompt-node={node.id}
      >
        {!hideBadge && (
          <span
            className='prompt-generation-badge'
            tabIndex={0}
            role='status'
            aria-label={desktopMessage(locale, 'canvas.promptStatus.announce', { label, detail: explanation })}
            title={explanation}
            onPointerDown={event => event.stopPropagation()}
            onKeyDown={event => event.stopPropagation()}
          >
            <span aria-hidden='true'>{state === 'unknown' ? '○' : '●'}</span> {label}
            <span className='prompt-generation-tooltip'>{explanation}</span>
          </span>
        )}
      </span>
    );
  },
  (previous, next) => {
    const keys = Object.keys(next) as Array<keyof PresentationProps>;
    return (
      Object.keys(previous).length === keys.length &&
      keys.every(key => {
        if (Object.is(previous[key], next[key])) return true;
        // Restored result input-edge remapping creates a fresh source snapshot.
        // Its authored meaning, rather than allocation identity, drives status.
        return (
          key === 'source' &&
          Boolean(
            previous.source && next.source && promptComparisonKey(previous.source) === promptComparisonKey(next.source),
          )
        );
      })
    );
  },
);
