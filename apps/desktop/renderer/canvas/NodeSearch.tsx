import { resolveMediaUrl } from '../../../../packages/shared/media/media-url';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { ArrowUpRight, Search, X } from 'lucide-react';
import type { CanvasNode, MediaAsset, Project, Command } from '../../../../packages/shared/ipc/types';
import { NodeAnnotationDialog } from './NodeAnnotationDialog';
import { AnnotationImportDialog } from '../generation/AnnotationImportDialog';
import { AnnotationAnalysisDialog } from '../generation/AnnotationAnalysisDialog';
import { NativeIndexDialog } from './NativeIndexDialog';
import {
  NODE_SEARCH_FILTERS,
  nodeSearchChanged,
  searchProjectNodes,
  type NodeSearchFilter,
} from '../../../../packages/shared/domain/node-search';
import { IconButton, KindIcon } from './ui';
import { useDesktopMessage } from '../shared-ui/desktop-language';
import type { DesktopMessage } from '../../../../packages/shared/i18n/desktop-i18n';
import { useVideoPoster } from './use-video-poster';
import { annotationProjection } from '../../../../packages/shared/domain/node-annotation';
import './node-search.css';

export interface NodeSearchProps {
  project: Project;
  open?: boolean;
  recentNodeIds?: string[];
  onLocate: (nodeId: string) => Promise<boolean>;
  onClose: () => Promise<boolean | void>;
  disabled?: boolean;
  onAnnotationCommit?: (command: Command, projectId: string) => Promise<boolean>;
}
const ROW_HEIGHT = 60;
const OVERSCAN = 3;

function SearchVideoCover({ asset }: { asset: MediaAsset }) {
  const poster = useVideoPoster(asset.id, asset.url, 'cover');
  return poster.url ? (
    <img src={resolveMediaUrl(poster.url)} alt='' draggable={false} />
  ) : (
    <KindIcon kind='video' size={19} />
  );
}

function SearchCover({ node, asset }: { node: CanvasNode; asset?: MediaAsset }) {
  const localAsset = asset?.kind === node.kind && asset.url === `studio-media://asset/${encodeURIComponent(asset.id)}`;
  return (
    <span className='search-result-cover' aria-hidden='true'>
      {localAsset && asset.kind === 'image' ? (
        <img src={resolveMediaUrl(asset.url)} alt='' loading='lazy' draggable={false} />
      ) : localAsset && asset.kind === 'video' ? (
        <SearchVideoCover asset={asset} />
      ) : (
        <KindIcon kind={node.kind} size={19} />
      )}
    </span>
  );
}

function resultSummary(
  t: ReturnType<typeof useDesktopMessage>,
  node: CanvasNode,
  asset: MediaAsset | undefined,
  nodes: CanvasNode[],
) {
  const semantic = annotationProjection(node, nodes);
  if (semantic.annotationStatus === 'stale') return t('nodeSearch.staleAnnotation');
  if (semantic.description) return semantic.description;
  const authored = node.text?.trim() || node.prompt?.trim();
  if (authored) return authored;
  if (!asset) return t('nodeSearch.plainNode');
  const size = asset.width && asset.height ? `${asset.width}×${asset.height}` : '';
  const duration =
    asset.kind === 'video' && asset.duration !== undefined
      ? t('nodeSearch.duration', { seconds: Number(asset.duration.toFixed(1)) })
      : '';
  return [asset.name, size, duration].filter(Boolean).join(' · ');
}

function nativeEvidenceText(
  item: { matchEvidence?: { field?: string; snippet?: string; seconds?: number }[] },
  query: string,
) {
  const evidence = item.matchEvidence?.find(e => e.field === 'ocrText');
  if (!evidence?.snippet) return undefined;
  if (evidence.seconds === undefined) return { snippet: evidence.snippet };
  const seconds = evidence.seconds;
  const at = evidence.snippet.normalize('NFC').toLowerCase().indexOf(query.trim().normalize('NFC').toLowerCase());
  return {
    time: `${Math.floor(seconds / 60)
      .toString()
      .padStart(2, '0')}:${(seconds % 60).toFixed(2).padStart(5, '0')}`,
    snippet: evidence.snippet.slice(Math.max(0, at)).replace(/\s+/g, ' '),
  };
}

function evidenceSummary(
  t: ReturnType<typeof useDesktopMessage>,
  evidence: ReturnType<typeof nativeEvidenceText>,
  query: string,
) {
  if (!evidence) return undefined;
  if (evidence.time !== undefined)
    return t('nodeSearch.videoEvidence', { time: evidence.time, snippet: evidence.snippet.slice(0, 180) });
  const text = evidence.snippet;
  const needle = query.trim().normalize('NFC').toLowerCase();
  if (!text || !needle) return undefined;
  const line = text.split(/\r?\n/).find(line => line.normalize('NFC').toLowerCase().includes(needle));
  if (!line) return undefined;
  const offset = Math.max(0, line.normalize('NFC').toLowerCase().indexOf(needle) - 20);
  return t('nodeSearch.imageEvidence', { snippet: line.slice(offset, offset + 180) });
}

/** A new project is a new search session, even when the drawer itself is reused. */
export function NodeSearch(props: NodeSearchProps) {
  return <RetainedNodeSearch key={props.project.id} {...props} />;
}

function RetainedNodeSearch(props: NodeSearchProps) {
  const open = props.open ?? true;
  const [opened, setOpened] = useState(open);
  useEffect(() => {
    if (open) setOpened(true);
  }, [open]);
  return open || opened ? <NodeSearchSession {...props} /> : null;
}

function NodeSearchSession({
  project,
  onLocate,
  onClose,
  disabled = false,
  open = true,
  recentNodeIds = [],
  onAnnotationCommit,
}: NodeSearchProps) {
  const t = useDesktopMessage();
  const [editingAnnotation, setEditingAnnotation] = useState<CanvasNode>();
  const [importingAnnotations, setImportingAnnotations] = useState(false);
  const [analyzingAnnotations, setAnalyzingAnnotations] = useState(false);
  const [nativeIndexOpen, setNativeIndexOpen] = useState(false);
  const [nativeGeneration, setNativeGeneration] = useState(0);
  useEffect(
    () =>
      window.studio?.onNativeIndexChanged?.(id => {
        if (id === project.id) setNativeGeneration(g => g + 1);
      }),
    [project.id],
  );
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<NodeSearchFilter>('all');
  const [activeId, setActiveId] = useState<string>();
  const [pending, setPending] = useState<'locate' | 'close' | null>(null);
  const [error, setError] = useState<DesktopMessage['id']>();
  const [scrollTop, setScrollTop] = useState(0);
  const [height, setHeight] = useState(360);
  const input = useRef<HTMLInputElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const composing = useRef(false);
  const lifecycle = useRef({ alive: false, epoch: 0, pending: false });
  const id = useId();
  const [nativeResult, setNativeResult] = useState<{
    ids: string[];
    total: number;
    resultSetId: string;
    nextCursor: string | null;
    texts: Record<string, ReturnType<typeof nativeEvidenceText>>;
  }>();
  const [searching, setSearching] = useState(false);
  const [retrySearch, setRetrySearch] = useState(0);
  const searchEpoch = useRef(0);
  const searchDocument = useRef({ project, generation: 0 });
  if (searchDocument.current.project !== project) {
    if (nodeSearchChanged(searchDocument.current.project, project)) searchDocument.current.generation++;
    searchDocument.current.project = project;
  }
  const searchGeneration = searchDocument.current.generation;
  const nativeQuery = typeof window !== 'undefined' ? window.studio?.queryCanvas : undefined;
  useEffect(() => {
    if (!nativeQuery) {
      setSearching(false);
      return;
    }
    const epoch = ++searchEpoch.current;
    setNativeResult(undefined);
    setSearching(true);
    setError(undefined);
    const timer = setTimeout(() => {
      void nativeQuery({
        projectId: project.id,
        query: {
          query: query.trim(),
          ...(filter !== 'all' ? { where: { field: 'kind', op: 'eq', value: filter } } : {}),
          sort: 'canvas',
          descending: true,
          project: ['title', 'kind', 'matchEvidence'],
          pageSize: 50,
        },
      })
        .then(
          r => {
            if (epoch !== searchEpoch.current) return;
            if ('error' in r) setError('nodeSearch.budget');
            else
              setNativeResult({
                ids: r.items.map(x => x.id),
                total: r.totalCount,
                resultSetId: r.resultSetId,
                nextCursor: r.nextCursor,
                texts: Object.fromEntries(r.items.map(x => [x.id, nativeEvidenceText(x, query)])),
              });
          },
          () => {
            if (epoch === searchEpoch.current) setError('nodeSearch.failed');
          },
        )
        .finally(() => {
          if (epoch === searchEpoch.current) setSearching(false);
        });
    }, 100);
    return () => {
      clearTimeout(timer);
      searchEpoch.current++;
    };
  }, [nativeQuery, project.id, searchGeneration, nativeGeneration, query, filter, retrySearch]);
  const localResults = useMemo(
    () => (nativeQuery ? [] : searchProjectNodes(project, query, filter)),
    [nativeQuery, project.nodes, project.assets, query, filter],
  );
  const nodesById = useMemo(() => new Map(project.nodes.map(n => [n.id, n])), [project.nodes]);
  const results = useMemo(() => {
    const recentNodes = [...new Set(recentNodeIds)].flatMap(id => {
      const node = nodesById.get(id);
      return node ? [node] : [];
    });
    // Promote matching activity even when it falls outside the first native
    // page. Keep native pagination for the remainder, removing duplicate rows.
    const promoted = searchProjectNodes({ nodes: recentNodes, assets: project.assets }, query, filter).reverse();
    const base = nativeQuery
      ? (nativeResult?.ids ?? []).flatMap(id => {
          const node = nodesById.get(id);
          return node ? [node] : [];
        })
      : localResults;
    const seen = new Set<string>();
    return [...promoted, ...base].filter(node => {
      if (seen.has(node.id)) return false;
      seen.add(node.id);
      return true;
    });
  }, [recentNodeIds, nativeQuery, nativeResult, nodesById, localResults, project.assets, query, filter]);
  const displayedNativeResult = nativeQuery ? nativeResult : undefined;
  const loadMore = async () => {
    if (!nativeQuery || !nativeResult?.nextCursor || searching) return;
    const epoch = searchEpoch.current;
    setSearching(true);
    try {
      const r = await nativeQuery({
        projectId: project.id,
        query: { resultSetId: nativeResult.resultSetId, cursor: nativeResult.nextCursor, pageSize: 50 },
      });
      if (epoch !== searchEpoch.current) return;
      if ('error' in r) setError('nodeSearch.budget');
      else
        setNativeResult({
          ...nativeResult,
          ids: [...nativeResult.ids, ...r.items.map(x => x.id)],
          nextCursor: r.nextCursor,
          texts: {
            ...nativeResult.texts,
            ...Object.fromEntries(r.items.map(x => [x.id, nativeEvidenceText(x, query)])),
          },
        });
    } catch {
      if (epoch === searchEpoch.current) setError('nodeSearch.expired');
    } finally {
      if (epoch === searchEpoch.current) setSearching(false);
    }
  };
  const indices = useMemo(() => new Map(results.map((node, index) => [node.id, index])), [results]);
  const activeIndex = activeId === undefined ? 0 : (indices.get(activeId) ?? 0);
  const active = results[activeIndex];
  const blocked = disabled || Boolean(pending);
  const optionId = (index: number) => `${id}-option-${index}`;
  const reveal = (index: number) => {
    const list = viewport.current;
    if (!list) return;
    const visibleHeight = list.clientHeight || height;
    const top = index * ROW_HEIGHT;
    const next =
      top < list.scrollTop
        ? top
        : top + ROW_HEIGHT > list.scrollTop + visibleHeight
          ? top + ROW_HEIGHT - visibleHeight
          : list.scrollTop;
    list.scrollTop = next;
    setScrollTop(next);
  };
  useLayoutEffect(() => {
    lifecycle.current.alive = true;
    return () => {
      lifecycle.current.alive = false;
      lifecycle.current.epoch++;
      lifecycle.current.pending = false;
    };
  }, []);
  useLayoutEffect(() => {
    if (!open) return;
    if (viewport.current) viewport.current.scrollTop = scrollTop;
    input.current?.focus({ preventScroll: true });
    // Restore on visibility changes only; manual scrolling must not steal focus.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  useEffect(() => {
    const list = viewport.current;
    if (!list) return;
    const measure = () => setHeight(list.clientHeight || 360);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    setActiveId(active?.id);
    if (active) reveal(activeIndex);
    else if (viewport.current) {
      viewport.current.scrollTop = 0;
      setScrollTop(0);
    }
    // Background geometry/content revisions must not snap a manually scrolled
    // list back to the active row; reveal only when navigation identity changes.
  }, [active?.id, activeIndex, query, filter]);

  const run = async (kind: 'locate' | 'close', nodeId?: string) => {
    const state = lifecycle.current;
    if (!state.alive || state.pending || disabled) return;
    if (kind === 'locate' && (!nodeId || !indices.has(nodeId))) return;
    state.pending = true;
    const epoch = ++state.epoch;
    setPending(kind);
    setError(undefined);
    try {
      // Native freshness, draft flush, closing and canvas focus belong to App.
      // Never call onClose again after a successful onLocate.
      const accepted = kind === 'locate' ? await onLocate(nodeId!) : await onClose();
      if (!state.alive || state.epoch !== epoch) return;
      if (accepted === false) {
        setError(kind === 'locate' ? 'nodeSearch.locateBlocked' : 'nodeSearch.closeBlocked');
        input.current?.focus();
      }
    } catch {
      if (state.alive && state.epoch === epoch) {
        setError(kind === 'locate' ? 'nodeSearch.locateFailed' : 'nodeSearch.closeFailed');
        input.current?.focus();
      }
    } finally {
      if (state.alive && state.epoch === epoch) {
        state.pending = false;
        setPending(null);
      }
    }
  };
  const keyDown = (event: KeyboardEvent<HTMLElement>) => {
    // The drawer owns its keys; canvas and timeline must not process them too.
    event.stopPropagation();
    if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      if (blocked || lifecycle.current.pending) return;
      if (query) {
        setQuery('');
        setError(undefined);
        input.current?.focus();
      } else void run('close');
      return;
    }
    if (event.target !== input.current) return;
    if (!['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) return;
    event.preventDefault();
    if (blocked || lifecycle.current.pending || !active) return;
    if (event.key === 'Enter') {
      void run('locate', active.id);
      return;
    }
    const next = Math.max(0, Math.min(results.length - 1, activeIndex + (event.key === 'ArrowDown' ? 1 : -1)));
    setActiveId(results[next].id);
    reveal(next);
  };

  // Window the DOM, not the result set. The active option remains mounted even
  // after manual scrolling, preserving the combobox's aria-activedescendant.
  const start = Math.max(0, Math.min(results.length - 1, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN));
  const end = Math.min(results.length, Math.ceil((scrollTop + height) / ROW_HEIGHT) + OVERSCAN);
  const visible = new Set<number>();
  for (let index = start; index < end; index++) visible.add(index);
  if (active) visible.add(activeIndex);
  return (
    <>
      <aside
        className='drawer node-search'
        hidden={!open}
        style={open ? undefined : { display: 'none' }}
        aria-label={t('nodeSearch.title')}
        onKeyDown={keyDown}
        onPointerDown={event => event.stopPropagation()}
      >
        <header>
          <strong id={`${id}-title`}>{t('nodeSearch.title')}</strong>
          <IconButton label={t('nodeSearch.close')} disabled={blocked} onClick={() => void run('close')}>
            <X size={17} />
          </IconButton>
        </header>
        <div className='drawer-search'>
          <Search size={15} aria-hidden='true' />
          <input
            ref={input}
            role='combobox'
            aria-label={t('nodeSearch.query')}
            aria-autocomplete='list'
            aria-expanded='true'
            aria-controls={`${id}-list`}
            aria-activedescendant={active ? optionId(activeIndex) : undefined}
            aria-describedby={`${id}-help`}
            aria-disabled={blocked}
            readOnly={blocked}
            placeholder={t('nodeSearch.placeholder')}
            value={query}
            onCompositionStart={() => {
              composing.current = true;
            }}
            onCompositionEnd={() => {
              composing.current = false;
            }}
            onChange={event => {
              if (blocked || lifecycle.current.pending) return;
              setQuery(event.target.value);
              setError(undefined);
            }}
          />
        </div>
        <div className='filter-tabs' role='group' aria-label={t('nodeSearch.kinds')}>
          {NODE_SEARCH_FILTERS.map(value => (
            <button
              key={value}
              type='button'
              aria-pressed={filter === value}
              className={filter === value ? 'active' : ''}
              disabled={blocked}
              onMouseDown={event => event.preventDefault()}
              onClick={() => {
                if (lifecycle.current.pending) return;
                setFilter(value);
                setError(undefined);
                input.current?.focus();
              }}
            >
              {t(`nodeSearch.kind.${value}`)}
            </button>
          ))}
        </div>
        <div className='node-search-tools' role='group' aria-label={t('nodeSearch.tools')}>
          {onAnnotationCommit && (
            <>
              <button
                disabled={blocked || !active}
                onClick={() => active && setEditingAnnotation(structuredClone(active))}
              >
                {t('nodeSearch.editAnnotation')}
              </button>
              <button disabled={blocked} onClick={() => setImportingAnnotations(true)}>
                {t('nodeSearch.importAnnotations')}
              </button>
              {window.studio.annotationAnalysisConfig && (
                <button disabled={blocked} onClick={() => setAnalyzingAnnotations(true)}>
                  {t('nodeSearch.analyzeMedia')}
                </button>
              )}
            </>
          )}
          {window.studio?.nativeIndex && window.studio.platformFeatures?.faceInference && (
            <button disabled={blocked} onClick={() => setNativeIndexOpen(true)}>
              {t('nativeIndex.title')}
            </button>
          )}
        </div>
        <div className='node-search-summary' role='status' aria-live='polite'>
          {pending === 'locate'
            ? t('nodeSearch.locating')
            : pending === 'close'
              ? t('nodeSearch.closing')
              : searching
                ? t('nodeSearch.searching')
                : t('nodeSearch.count', { count: displayedNativeResult?.total ?? results.length }) +
                  (displayedNativeResult?.nextCursor ? t('nodeSearch.loaded', { count: results.length }) : '')}
        </div>
        {error && (
          <p className='node-search-error' role='alert'>
            {t(error)}
            {nativeQuery && (
              <button type='button' disabled={blocked || searching} onClick={() => setRetrySearch(x => x + 1)}>
                {t('nodeSearch.retry')}
              </button>
            )}
          </p>
        )}
        <div
          ref={viewport}
          className='node-search-results'
          role='listbox'
          id={`${id}-list`}
          aria-labelledby={`${id}-title`}
          aria-busy={Boolean(pending)}
          onScroll={event => setScrollTop(event.currentTarget.scrollTop)}
        >
          {results.length ? (
            <div className='node-search-space' style={{ height: results.length * ROW_HEIGHT }}>
              {[...visible]
                .sort((a, b) => a - b)
                .map(index => {
                  const node = results[index];
                  const stack = node.stackId ? project.nodes.find(item => item.id === node.stackId) : undefined;
                  const asset = node.assetId ? project.assets[node.assetId] : undefined;
                  const members = stack ? project.nodes.filter(item => item.stackId === stack.id) : [];
                  const primaryId = members.some(item => item.id === stack?.stackPrimaryId)
                    ? stack?.stackPrimaryId
                    : members.at(-1)?.id;
                  const version =
                    stack && members.length > 1
                      ? node.id === primaryId
                        ? t('nodeSearch.primaryVersion', { total: members.length })
                        : t('nodeSearch.version', {
                            index:
                              2 + members.filter(item => item.id !== primaryId).findIndex(item => item.id === node.id),
                            total: members.length,
                          })
                      : undefined;
                  const evidence = evidenceSummary(t, displayedNativeResult?.texts[node.id], query);
                  return (
                    <button
                      type='button'
                      role='option'
                      key={node.id}
                      id={optionId(index)}
                      tabIndex={-1}
                      data-node-id={node.id}
                      aria-selected={node.id === active?.id}
                      aria-posinset={index + 1}
                      aria-setsize={results.length}
                      disabled={blocked}
                      className='search-result'
                      style={{ top: index * ROW_HEIGHT, height: ROW_HEIGHT }}
                      onMouseDown={event => event.preventDefault()}
                      onClick={() => {
                        if (lifecycle.current.pending || disabled) return;
                        setActiveId(node.id);
                        input.current?.focus();
                        void run('locate', node.id);
                      }}
                    >
                      <SearchCover node={node} asset={asset} />
                      <div className='search-result-copy'>
                        <div className='search-result-heading'>
                          <strong>{node.title || t('nodeSearch.unnamed')}</strong>
                          <span className='search-result-kind'>{t(`nodeSearch.kind.${node.kind}`)}</span>
                        </div>
                        <p title={evidence}>
                          {!evidence && version ? `${version} · ` : ''}
                          {evidence ?? resultSummary(t, node, asset, project.nodes)}
                          {evidence && version ? ` · ${version}` : ''}
                          {stack ? t('nodeSearch.stack', { title: stack.title || t('nodeSearch.unnamedStack') }) : ''}
                        </p>
                      </div>
                      <ArrowUpRight size={14} aria-hidden='true' />
                    </button>
                  );
                })}
            </div>
          ) : (
            <div className='drawer-empty'>{t('nodeSearch.empty')}</div>
          )}
        </div>
        {displayedNativeResult?.nextCursor && (
          <button
            className='node-search-load-more'
            type='button'
            disabled={searching || blocked}
            onClick={() => void loadMore()}
          >
            {searching ? t('nodeSearch.loading') : t('nodeSearch.loadMore')}
          </button>
        )}
        <div id={`${id}-help`} className='node-search-help'>
          {t('nodeSearch.help')}
        </div>
      </aside>
      {editingAnnotation && onAnnotationCommit && (
        <NodeAnnotationDialog
          key={editingAnnotation.id}
          node={editingAnnotation}
          nodes={project.nodes}
          projectId={project.id}
          onClose={() => setEditingAnnotation(undefined)}
          onCommit={(command, id) => (blocked ? Promise.resolve(false) : onAnnotationCommit(command, id))}
        />
      )}
      {importingAnnotations && onAnnotationCommit && (
        <AnnotationImportDialog project={project} disabled={blocked} onClose={() => setImportingAnnotations(false)} />
      )}
      {analyzingAnnotations && (
        <AnnotationAnalysisDialog
          project={project}
          nodeId={active?.id}
          onClose={() => setAnalyzingAnnotations(false)}
        />
      )}
      {nativeIndexOpen && (
        <NativeIndexDialog
          project={project}
          nodeId={active?.id}
          onClose={() => setNativeIndexOpen(false)}
          onLocate={nodeId => {
            setNativeIndexOpen(false);
            void run('locate', nodeId);
          }}
        />
      )}
    </>
  );
}
