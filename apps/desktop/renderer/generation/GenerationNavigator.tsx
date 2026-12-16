import { resolveMediaUrl } from '../../../../packages/shared/media/media-url';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { CanvasNode, Project } from '../../../../packages/shared/ipc/types';
import { MOCK_PROVIDER_ENABLED } from '../../../../packages/shared/models/mock-provider';
import { generationActivity, type GenerationActivityItem } from './generation-activity';
import { KindIcon } from '../canvas/ui';
import { nodeKindMessages } from '../canvas/canvas-card/parts';
import { useDesktopLanguage, useDesktopMessage } from '../shared-ui/desktop-language';
import { generationStageLabel } from '../../../../packages/shared/models/generation-stage';
import { useCommittedCallbacks } from '../canvas/use-committed-callbacks';
import './generation-navigator.css';

type Category = 'running' | 'ready';
const categories = ['running', 'ready'] as const;
// ⌘4 / ⌘5 press the same "locate next" chip as a click: ready results first, then running ones.
const shortcutCategory: Record<string, Category> = { Digit4: 'ready', Digit5: 'running' };
const editable = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
const mediaFilters = ['all', 'image', 'video', 'text', 'audio'] as const;
type MediaFilter = (typeof mediaFilters)[number];
type Locate = (category: Category, item: GenerationActivityItem, view?: boolean) => Promise<void>;
const GenerationRow = memo(function GenerationRow({
  node,
  task,
  time,
  imageUrl,
  category,
  history = false,
  busy,
  located,
  locate,
  cachedTime,
}: GenerationActivityItem & {
  imageUrl?: string;
  category: Category;
  history?: boolean;
  busy: boolean;
  located?: boolean;
  locate: Locate;
  cachedTime: (time: string) => string;
}) {
  const t = useDesktopMessage();
  const locale = useDesktopLanguage()?.locale ?? 'en';
  const formattedTime = useMemo(() => cachedTime(time), [cachedTime, time]);
  const status = history
    ? t(`history.status.${task.status}`)
    : category === 'ready'
      ? t('generation.navigator.ready')
      : task.status === 'queued'
        ? t('history.status.queued')
        : task.stage
          ? generationStageLabel(locale, task.stage)
          : t('history.status.running');
  return (
    <button
      disabled={busy}
      aria-label={
        history
          ? t('generation.navigator.locateHistory', { name: node.title, status })
          : t('generation.navigator.locate', { name: node.title })
      }
      data-activity-node-id={node.id}
      data-located={(!history && located) || undefined}
      data-history-status={history ? task.status : undefined}
      onClick={() => void locate(category, { node, task, time }, !history && category === 'ready')}
    >
      {imageUrl !== undefined ? (
        <img src={resolveMediaUrl(imageUrl)} alt='' loading='lazy' />
      ) : (
        <span className='generation-navigator-kind'>
          <KindIcon kind={node.kind} size={19} />
        </span>
      )}
      <span>
        <strong>{node.title}</strong>
        <small>
          {t(nodeKindMessages[node.kind])} · {status}
        </small>
        <time dateTime={time} title={time}>
          {formattedTime}
        </time>
      </span>
      {!history &&
        category === 'running' &&
        MOCK_PROVIDER_ENABLED &&
        task.config.provider === 'mock' &&
        task.progress > 0 && (
          <small>{t('history.progress.mock', { value: Math.min(100, Math.round(task.progress)) })}</small>
        )}
      {/* Same dot as the chip: blinking = generating, steady = unviewed, none (history) = viewed. */}
      {!history && <i className='generation-navigator-dot' data-category={category} aria-hidden='true' />}
    </button>
  );
});
type GenerationNavigatorProps = {
  project: Project;
  unread: (node: CanvasNode) => boolean;
  onLocate: (nodeId: string, color?: string, signal?: AbortSignal) => Promise<boolean>;
  onView: (node: CanvasNode) => void;
  notify: (message: string) => void;
};
const MemoGenerationNavigator = memo(function GenerationNavigatorContent({
  project,
  unread,
  onLocate,
  onView,
  notify,
}: GenerationNavigatorProps) {
  const t = useDesktopMessage();
  const locale = useDesktopLanguage()?.locale ?? 'en';
  const labels = { running: t('history.status.running'), ready: t('generation.navigator.ready') };
  const items = useMemo(
    () => generationActivity(project, unread),
    [project.nodes, project.tasks, project.assets, unread],
  );
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<MediaFilter>('all');
  const matches = (item: GenerationActivityItem) => filter === 'all' || item.node.kind === filter;
  const listed = open
    ? (Object.fromEntries(categories.map(category => [category, items[category].filter(matches)])) as Record<
        Category,
        GenerationActivityItem[]
      >)
    : { running: [], ready: [] };
  const history = open ? items.history.filter(matches) : [];
  const total = items.running.length + items.ready.length;
  const [last, setLast] = useState<Partial<Record<Category, string>>>({});
  const [busy, setBusy] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const pending = useRef<AbortController | null>(null);
  const lock = useRef(false);
  const cache = useMemo(() => new Map<string, string>(), [locale]);
  const cachedTime = useCallback(
    (time: string) => {
      if (cache.has(time)) return cache.get(time)!;
      const formatted = Number.isFinite(Date.parse(time))
        ? new Date(time).toLocaleString(locale, {
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
          })
        : '';
      // Bound retained timestamps across project/task changes and filter remounts.
      if (cache.size >= 256) cache.delete(cache.keys().next().value!);
      cache.set(time, formatted);
      return formatted;
    },
    [cache, locale],
  );
  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      if (event.target instanceof Node && !container.current?.contains(event.target)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      toggle.current?.focus();
    };
    document.addEventListener('pointerdown', close, true);
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', close, true);
      document.removeEventListener('keydown', escape, true);
    };
  }, [open]);
  const locate = useCallback<Locate>(
    async (category, item, view = category === 'ready') => {
      if (lock.current) return;
      lock.current = true;
      setBusy(true);
      const controller = new AbortController();
      pending.current = controller;
      try {
        if ((await onLocate(item.node.id, undefined, controller.signal)) && !controller.signal.aborted) {
          setLast(current => ({ ...current, [category]: item.node.id }));
          if (view) onView(item.node);
        }
      } catch (error) {
        if (!controller.signal.aborted)
          notify(error instanceof Error ? error.message : t('generation.navigator.locateFailed'));
      } finally {
        if (!controller.signal.aborted) setBusy(false);
        lock.current = false;
      }
    },
    [onLocate, onView, notify, t],
  );
  const next = (category: Category) => {
    const index = items[category].findIndex(item => item.node.id === last[category]);
    const item = items[category][(index + 1) % items[category].length];
    if (item) void locate(category, item);
  };
  // The one chip steps through results waiting to be viewed first, then the running ones.
  const nextAny = () => next(items.ready.length ? 'ready' : 'running');
  const nextRef = useRef(next);
  nextRef.current = next;
  useEffect(() => {
    const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.platform);
    const shortcut = (event: KeyboardEvent) => {
      const category = shortcutCategory[event.code];
      const mod = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
      if (!category || !mod || event.altKey || event.shiftKey || event.isComposing || editable(event.target)) return;
      event.preventDefault();
      if (!lock.current) nextRef.current(category);
    };
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, []);
  return (
    <div
      className='generation-navigator canvas-overlay'
      ref={container}
      role='group'
      aria-label={t('generation.navigator.activity')}
      onPointerDown={event => event.stopPropagation()}
      onDoubleClick={event => event.stopPropagation()}
      onWheel={event => event.stopPropagation()}
    >
      <div className='generation-navigator-chips'>
        <div className='generation-navigator-category' data-empty={!total || undefined}>
          <button
            className='generation-navigator-next'
            disabled={busy || !total}
            aria-label={t('generation.navigator.summary', { running: items.running.length, ready: items.ready.length })}
            title={t('generation.navigator.next.any')}
            onClick={nextAny}
          >
            {categories.map(
              category =>
                (items[category].length > 0 || (!total && category === 'ready')) && (
                  <span className='generation-navigator-count' key={category} data-category={category}>
                    <i className='generation-navigator-dot' data-category={category} aria-hidden='true' />
                    <span>{labels[category]}</span>
                    <b>{items[category].length}</b>
                  </span>
                ),
            )}
          </button>
          <button
            ref={toggle}
            className='generation-navigator-toggle'
            aria-label={t('generation.navigator.open')}
            aria-expanded={open}
            aria-controls={`generation-list-${project.id}`}
            onClick={() => {
              setFilter('all');
              setOpen(!open);
            }}
          >
            <ChevronDown size={12} />
          </button>
        </div>
      </div>
      {open && (
        <section
          className='generation-navigator-list'
          id={`generation-list-${project.id}`}
          aria-label={t('generation.navigator.list')}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
            event.preventDefault();
            event.stopPropagation();
            const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
            const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
            const next =
              event.key === 'Home'
                ? 0
                : event.key === 'End'
                  ? buttons.length - 1
                  : (index + (event.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length;
            buttons[next]?.focus();
          }}
        >
          <header>
            {labels.running} · {items.running.length}
            {'\u3000'}
            {labels.ready} · {items.ready.length}
            {'\u3000'}
            {t('generation.navigator.viewed')} · {items.history.length}
            <small>{t('generation.navigator.hint')}</small>
          </header>
          <div className='generation-navigator-filters' role='group' aria-label={t('generation.navigator.mediaKind')}>
            {mediaFilters.map(kind => (
              <button key={kind} aria-pressed={filter === kind} onClick={() => setFilter(kind)}>
                {kind === 'all' ? t('generation.navigator.all') : t(nodeKindMessages[kind])}
              </button>
            ))}
          </div>
          <div className='generation-navigator-rows'>
            {/* Three groups, in the order they need attention: generating, unviewed, then viewed (finished rounds, newest first). */}
            {categories.map(
              category =>
                listed[category].length > 0 && (
                  <div key={category} className='generation-navigator-group'>
                    <h3 className='generation-navigator-history'>
                      {labels[category]} · {listed[category].length}
                    </h3>
                    {listed[category].map(({ node, task, time }) => (
                      <GenerationRow
                        key={node.id}
                        node={node}
                        task={task}
                        time={time}
                        imageUrl={
                          node.assetId && project.assets[node.assetId]?.kind === 'image'
                            ? project.assets[node.assetId].url
                            : undefined
                        }
                        category={category}
                        busy={busy}
                        located={last[category] === node.id}
                        locate={locate}
                        cachedTime={cachedTime}
                      />
                    ))}
                  </div>
                ),
            )}
            {!listed.running.length && !listed.ready.length && (
              <p>
                {filter === 'all'
                  ? t('generation.navigator.empty')
                  : t('generation.navigator.emptyFiltered', { kind: t(nodeKindMessages[filter]) })}
                {filter === 'all' && !history.length && t('generation.navigator.emptyHint')}
              </p>
            )}
            {history.length > 0 && (
              <div className='generation-navigator-group'>
                <h3 className='generation-navigator-history'>
                  {t('generation.navigator.history', { count: history.length })}
                </h3>
                {history.map(({ node, task, time }) => (
                  <GenerationRow
                    key={task.id}
                    node={node}
                    task={task}
                    time={time}
                    imageUrl={
                      task.resultAssetIds.map(id => project.assets[id]).find(asset => asset?.kind === 'image')?.url
                    }
                    category='ready'
                    history
                    busy={busy}
                    locate={locate}
                    cachedTime={cachedTime}
                  />
                ))}
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
});

export function GenerationNavigator({ project, unread, onLocate, onView, notify }: GenerationNavigatorProps) {
  // Keep event identities stable across Canvas renders while using committed actions.
  // unread is a data predicate, so its identity still invalidates the memoized list.
  const { onNotify, ...stable } = useCommittedCallbacks({ project, unread, onLocate, onView, onNotify: notify });
  return <MemoGenerationNavigator {...stable} notify={onNotify} />;
}
