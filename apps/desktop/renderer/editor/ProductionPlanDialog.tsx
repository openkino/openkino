import { useEffect, useRef, useState } from 'react';
import { X, Plus, Archive, LocateFixed } from 'lucide-react';
import type { CanvasNode, Project } from '../../../../packages/shared/ipc/types';
import type { ProductionPlan, ProductionShot } from '../../../../packages/shared/domain/production-plan';
import { productionPlanView } from '../../../../packages/shared/domain/production-plan';
import {
  createProductionPlan,
  emptyProductionPlan,
  productionInventory,
} from '../../../../packages/shared/ipc/production-plan-commands';
import { canvasNodeSnapshot } from '../../../../packages/shared/domain/canvas-node-snapshot';
import { flushProjectDrafts } from '../canvas/draft-registry';
import { useProductionPlanDraft } from '../canvas/use-production-plan-draft';
import { ProductionReviewPanel } from '../canvas/ProductionReviewPanel';
import { uid } from '../canvas/ui';
import type { Dispatch } from '../App';
import './production-plan.css';
import { useDesktopMessage } from '../shared-ui/desktop-language';
import { Select } from '../shared-ui/Select';
import type { DesktopMessage } from '../../../../packages/shared/i18n/desktop-i18n';
const inventoryKindLabel = {
  image: 'desktop.image',
  video: 'desktop.video',
  audio: 'desktop.audio',
  model: 'desktop.media.preview.model',
  font: 'catalog.font',
  lut: 'catalog.lut',
} as const;

type Props = {
  project: Project;
  selectedNodeIds: string[];
  initialNodeId?: string;
  dispatch: Dispatch;
  onClose(): void;
  onLocate(nodeId: string): void;
  onOpenCut(nodeId: string): void;
};
export function ProductionPlanDialog(props: Props) {
  const { project, dispatch } = props;
  const t = useDesktopMessage();
  const [selected, setSelected] = useState(props.initialNodeId ?? ''),
    [error, setError] = useState<DesktopMessage | string>(),
    [busy, setBusy] = useState(false),
    [showArchived, setShowArchived] = useState(false);
  const dialog = useRef<HTMLDivElement>(null);
  const plans = project.nodes.filter(node => node.productionPlan && (showArchived || !node.productionPlan.archived));
  const node = project.nodes.find(node => node.id === selected && node.productionPlan);
  useEffect(() => {
    const previous = document.activeElement;
    dialog.current?.focus();
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);
  const close = async () => {
    if (await flushProjectDrafts(project.id)) props.onClose();
    else setError({ id: 'productionPlan.closeDirty' });
  };
  const pick = async (id: string) => {
    if (await flushProjectDrafts(project.id)) {
      setSelected(id);
      setError(undefined);
    } else setError({ id: 'productionPlan.switchDirty' });
  };
  const create = async (kind: 'canvas' | 'selection') => {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      if (!(await flushProjectDrafts(project.id))) return setError({ id: 'productionPlan.createDirty' });
      const current = await window.studio.loadProject();
      if (current.id !== project.id) return setError({ id: 'productionPlan.projectChanged' });
      if (kind === 'selection' && !props.selectedNodeIds.length) return setError({ id: 'productionPlan.selectMedia' });
      const plan = emptyProductionPlan(kind === 'selection' ? { kind, nodeIds: [...props.selectedNodeIds] } : { kind });
      const id = uid();
      const saved = await dispatch(
        createProductionPlan(current, id, t('productionPlan.title'), {
          ...plan,
          requirements: { ...plan.requirements, language: t('productionPlan.defaultLanguage') },
        }),
        { projectId: project.id, revision: current.revision },
      );
      if (!saved) return setError({ id: 'productionPlan.notSaved' });
      setSelected(id);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className='production-plan-backdrop' onPointerDown={event => event.stopPropagation()}>
      <div
        className='production-plan-dialog'
        ref={dialog}
        role='dialog'
        aria-modal='true'
        aria-label={t('productionPlan.title')}
        tabIndex={-1}
        onKeyDown={event => {
          if (event.key === 'Escape') {
            event.stopPropagation();
            if (!event.defaultPrevented && !event.nativeEvent.isComposing && event.keyCode !== 229) {
              event.preventDefault();
              void close();
            }
          }
          if (event.key === 'Tab') {
            const items = Array.from(
              dialog.current!.querySelectorAll<HTMLElement>(
                'button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled),a[href]',
              ),
            );
            if (
              items.length &&
              ((event.shiftKey && (document.activeElement === items[0] || document.activeElement === dialog.current)) ||
                (!event.shiftKey && document.activeElement === items.at(-1)))
            ) {
              event.preventDefault();
              (event.shiftKey ? items.at(-1) : items[0])?.focus();
            }
          }
        }}
      >
        <header>
          <div>
            <strong>{t('productionPlan.title')}</strong>
            <small>{t('productionPlan.description')}</small>
          </div>
          <button aria-label={t('productionPlan.close')} disabled={busy} onClick={() => void close()}>
            <X size={18} />
          </button>
        </header>
        <div className='production-plan-layout'>
          <nav aria-label={t('productionPlan.list')}>
            <button disabled={busy} onClick={() => void create('canvas')}>
              <Plus size={15} />
              {t('productionPlan.createCanvas')}
            </button>
            <button disabled={busy || !props.selectedNodeIds.length} onClick={() => void create('selection')}>
              {t('productionPlan.createSelection')}
            </button>
            <label>
              <input type='checkbox' checked={showArchived} onChange={event => setShowArchived(event.target.checked)} />
              {t('productionPlan.showArchived')}
            </label>
            {plans.map(plan => (
              <button aria-pressed={selected === plan.id} key={plan.id} onClick={() => void pick(plan.id)}>
                {plan.title}
                <small>
                  {t('productionPlan.shotCount', { count: plan.productionPlan!.shots.length })}
                  {plan.productionPlan!.archived && t('productionPlan.archived')}
                </small>
              </button>
            ))}
            {!plans.length && <p>{t('productionPlan.noPlans')}</p>}
          </nav>
          <main>
            {error && <p role='alert'>{typeof error === 'string' ? error : t(error.id, error.values)}</p>}
            {node ? (
              <PlanEditor key={node.id} {...props} node={node} onSaved={() => setError(undefined)} />
            ) : (
              <div className='production-plan-empty'>
                <h2>{t('productionPlan.emptyTitle')}</h2>
                <p>{t('productionPlan.emptyDescription')}</p>
                <p>{t('productionPlan.emptyAgent')}</p>
              </div>
            )}
          </main>
        </div>
      </div>
    </div>
  );
}

function PlanEditor({
  project,
  node,
  dispatch,
  onLocate,
  onOpenCut,
  onSaved,
}: Props & { node: CanvasNode; onSaved(): void }) {
  const t = useDesktopMessage();
  const draft = useProductionPlanDraft(project.id, node, dispatch);
  const { plan } = draft;
  const [offset, setOffset] = useState(0),
    [binding, setBinding] = useState(false),
    [error, setError] = useState<DesktopMessage | string>();
  let inventory: ReturnType<typeof productionInventory>,
    inventoryError = '';
  try {
    inventory = productionInventory(project, plan.scope, offset, 20);
  } catch (e) {
    inventoryError = e instanceof Error ? e.message : String(e);
    inventory = { scope: plan.scope, total: 0, entries: [], nextOffset: null, coverage: 'metadata_only', paid: false };
  }
  const view = productionPlanView(project, { ...node, productionPlan: plan });
  const requirements = (patch: Partial<ProductionPlan['requirements']>) =>
    draft.change({ ...plan, requirements: { ...plan.requirements, ...patch } });
  const shot = (id: string, patch: Partial<ProductionShot>) =>
    draft.change({ ...plan, shots: plan.shots.map(shot => (shot.id === id ? { ...shot, ...patch } : shot)) });
  const bind = async (shotId: string, nodeId: string) => {
    setBinding(true);
    setError(undefined);
    try {
      const source = project.nodes.find(node => node.id === nodeId);
      const asset = source?.assetId ? project.assets[source.assetId] : undefined;
      if (!source || !asset) return setError({ id: 'productionPlan.sourceChanged' });
      const bytes = await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(JSON.stringify(canvasNodeSnapshot(project, source))),
      );
      const nodeVersion = Array.from(new Uint8Array(bytes))
        .map(byte => byte.toString(16).padStart(2, '0'))
        .join('');
      const currentShot = plan.shots.find(shot => shot.id === shotId)!;
      const durationInFrames = asset.duration
        ? Math.min(currentShot.durationInFrames, Math.floor(asset.duration * 30))
        : currentShot.durationInFrames;
      if (durationInFrames < 1) return setError({ id: 'productionPlan.sourceNoDuration' });
      shot(shotId, {
        sources: [
          ...currentShot.sources.filter(item => item.nodeId !== source.id),
          { nodeId: source.id, assetId: asset.id, nodeVersion, sourceInSeconds: 0, durationInFrames },
        ],
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBinding(false);
    }
  };
  return (
    <section className='production-plan-editor'>
      <div className='production-plan-actions'>
        <span>
          {t(
            draft.conflict ? 'productionPlan.conflict' : draft.dirty ? 'productionPlan.dirty' : 'productionPlan.saved',
          )}
        </span>
        <button onClick={() => onLocate(node.id)}>
          <LocateFixed size={14} />
          {t('productionPlan.locate')}
        </button>
        <button disabled={binding} onClick={() => draft.change({ ...plan, archived: !plan.archived })}>
          <Archive size={14} />
          {t(plan.archived ? 'productionPlan.unarchive' : 'productionPlan.archive')}
        </button>
        <button
          className='primary'
          disabled={binding}
          onClick={() =>
            void draft.flush().then(saved => {
              if (saved) onSaved();
            })
          }
        >
          {t('productionPlan.save')}
        </button>
      </div>
      {(draft.error || error || inventoryError) && (
        <p role='alert'>
          {draft.error || (typeof error === 'object' ? t(error.id, error.values) : error) || inventoryError}
        </p>
      )}
      {draft.conflict && (
        <div role='alert'>
          {t('productionPlan.draftKept')}
          <button onClick={() => void draft.reload().catch(e => setError(String(e)))}>
            {t('productionPlan.reload')}
          </button>
        </div>
      )}
      <label>
        {t('productionPlan.brief')}
        <textarea
          aria-label={t('productionPlan.brief')}
          value={plan.requirements.brief}
          onChange={event => requirements({ brief: event.target.value })}
        />
      </label>
      <div className='production-plan-fields'>
        <label>
          {t('productionPlan.duration')}
          <Select
            aria-label={t('productionPlan.durationMode')}
            value={plan.requirements.duration.mode}
            onChange={next =>
              requirements({ duration: next === 'fixed' ? { mode: 'fixed', frames: 900 } : { mode: 'derive' } })
            }
            options={[
              { value: 'fixed', label: t('productionPlan.fixed') },
              { value: 'derive', label: t('productionPlan.derive') },
            ]}
          />
        </label>
        {plan.requirements.duration.mode === 'fixed' && (
          <label>
            {t('productionPlan.seconds')}
            <input
              aria-label={t('productionPlan.seconds')}
              type='number'
              min={1 / 30}
              step={1 / 30}
              value={plan.requirements.duration.frames / 30}
              onChange={event => {
                const seconds = Number(event.target.value);
                if (seconds > 0 && seconds <= 3600)
                  requirements({ duration: { mode: 'fixed', frames: Math.max(1, Math.round(seconds * 30)) } });
              }}
            />
          </label>
        )}
        <label>
          {t('productionPlan.ratio')}
          <input
            aria-label={t('productionPlan.ratioLabel')}
            value={plan.requirements.ratio}
            onChange={event => requirements({ ratio: event.target.value })}
          />
        </label>
        <label>
          {t('productionPlan.language')}
          <input
            aria-label={t('productionPlan.languageLabel')}
            value={plan.requirements.language}
            onChange={event => requirements({ language: event.target.value })}
          />
        </label>
        <label>
          {t('productionPlan.audio')}
          <Select
            aria-label={t('productionPlan.audioLabel')}
            value={plan.requirements.audio}
            onChange={next => requirements({ audio: next as ProductionPlan['requirements']['audio'] })}
            options={[
              { value: 'undecided', label: t('productionPlan.audioUndecided') },
              { value: 'existing', label: t('productionPlan.audioExisting') },
              { value: 'user_supplied', label: t('productionPlan.audioSupplied') },
              { value: 'none', label: t('productionPlan.audioNone') },
            ]}
          />
        </label>
      </div>
      <fieldset>
        <legend>{t('productionPlan.delivery')}</legend>
        {(['editable', 'mp4'] as const).map(kind => (
          <label key={kind}>
            <input
              type='checkbox'
              checked={plan.requirements.delivery.includes(kind)}
              onChange={event => {
                const delivery = event.target.checked
                  ? [...plan.requirements.delivery, kind]
                  : plan.requirements.delivery.filter(value => value !== kind);
                if (delivery.length) requirements({ delivery });
              }}
            />
            {t(`productionPlan.delivery.${kind}`)}
          </label>
        ))}
      </fieldset>
      <label>
        {t('productionPlan.assumptions')}
        <textarea
          aria-label={t('productionPlan.assumptionsLabel')}
          value={plan.requirements.assumptions.join('\n')}
          onChange={event => requirements({ assumptions: event.target.value.split('\n').filter(Boolean) })}
        />
      </label>
      <p className={view.durationMatches ? '' : 'production-plan-warning'}>
        {t('productionPlan.planned', { seconds: view.plannedFrames / 30 })}
        {view.targetFrames !== null && t('productionPlan.target', { seconds: view.targetFrames / 30 })} ·{' '}
        {t(view.durationMatches ? 'productionPlan.matches' : 'productionPlan.mismatch')}
        <br />
        {t('productionPlan.sourcesNotReviewed')}
      </p>
      {plan.cutNodeId && (
        <button onClick={() => onOpenCut(plan.cutNodeId!)}>
          {t('productionPlan.openCut')}
          {view.cut?.exists
            ? t('productionPlan.cutActual', { seconds: (view.cut.frames ?? 0) / 30 })
            : t('productionPlan.cutMissing')}
        </button>
      )}
      <div className='production-plan-section'>
        <h3>{t('productionPlan.shots')}</h3>
        <button
          disabled={binding || plan.shots.length >= 100}
          onClick={() =>
            draft.change({
              ...plan,
              shots: [
                ...plan.shots,
                {
                  id: uid(),
                  title: t('productionPlan.shotNumber', { number: plan.shots.length + 1 }),
                  purpose: '',
                  durationInFrames: 150,
                  entry: '',
                  exit: '',
                  sources: [],
                  dependsOn: [],
                  gaps: [],
                },
              ],
            })
          }
        >
          <Plus size={14} />
          {t('productionPlan.addShot')}
        </button>
      </div>
      {plan.shots.map((item, index) => (
        <article key={item.id} className='production-plan-shot'>
          <div className='production-plan-fields'>
            <label>
              {t('productionPlan.shotNumber', { number: index + 1 })}
              <input
                aria-label={t('productionPlan.shotNameLabel', { number: index + 1 })}
                value={item.title}
                onChange={event => shot(item.id, { title: event.target.value })}
              />
            </label>
            <label>
              {t('productionPlan.shotSeconds')}
              <input
                aria-label={t('productionPlan.shotSecondsLabel', { number: index + 1 })}
                type='number'
                min={1 / 30}
                step={1 / 30}
                value={item.durationInFrames / 30}
                onChange={event => {
                  const seconds = Number(event.target.value);
                  if (seconds > 0 && seconds <= 3600)
                    shot(item.id, { durationInFrames: Math.max(1, Math.round(seconds * 30)) });
                }}
              />
            </label>
          </div>
          <label>
            {t('productionPlan.purpose')}
            <textarea value={item.purpose} onChange={event => shot(item.id, { purpose: event.target.value })} />
          </label>
          <div className='production-plan-fields'>
            <label>
              {t('productionPlan.entry')}
              <textarea value={item.entry} onChange={event => shot(item.id, { entry: event.target.value })} />
            </label>
            <label>
              {t('productionPlan.exit')}
              <textarea value={item.exit} onChange={event => shot(item.id, { exit: event.target.value })} />
            </label>
          </div>
          <label>
            {t('productionPlan.gaps')}
            <textarea
              value={item.gaps.join('\n')}
              onChange={event => shot(item.id, { gaps: event.target.value.split('\n').filter(Boolean) })}
            />
          </label>
          <fieldset>
            <legend>{t('productionPlan.depends')}</legend>
            {plan.shots
              .filter(other => other.id !== item.id)
              .map(other => (
                <label key={other.id}>
                  <input
                    type='checkbox'
                    checked={item.dependsOn.includes(other.id)}
                    onChange={event =>
                      shot(item.id, {
                        dependsOn: event.target.checked
                          ? [...item.dependsOn, other.id]
                          : item.dependsOn.filter(id => id !== other.id),
                      })
                    }
                  />
                  {other.title}
                </label>
              ))}
          </fieldset>
          {item.sources.map(source => (
            <div key={`${source.nodeId}:${source.assetId}`} className='production-plan-source'>
              <button onClick={() => onLocate(source.nodeId)}>
                {project.nodes.find(node => node.id === source.nodeId)?.title ?? t('productionPlan.missingSource')}
              </button>
              <span>
                {t('productionPlan.sourceRange', {
                  start: source.sourceInSeconds.toFixed(2),
                  duration: source.durationInFrames / 30,
                })}
              </span>
              <button onClick={() => shot(item.id, { sources: item.sources.filter(value => value !== source) })}>
                {t('productionPlan.unlinkSource')}
              </button>
            </div>
          ))}
          <label>
            {t('productionPlan.linkedMedia')}
            <Select
              aria-label={t('productionPlan.shotMediaLabel', { number: index + 1 })}
              value=''
              placeholder={t('productionPlan.chooseExisting')}
              disabled={binding}
              onChange={next => {
                if (next) void bind(item.id, next);
              }}
              options={[
                { value: '', label: t('productionPlan.chooseExisting') },
                ...project.nodes
                  .filter(node => node.assetId && project.assets[node.assetId])
                  .map(node => ({ value: node.id, label: node.title })),
              ]}
            />
          </label>
          <div className='production-plan-actions'>
            <button
              disabled={binding || !index}
              onClick={() => {
                const next = [...plan.shots];
                [next[index - 1], next[index]] = [next[index], next[index - 1]];
                draft.change({ ...plan, shots: next });
              }}
            >
              {t('productionPlan.up')}
            </button>
            <button
              disabled={binding || index === plan.shots.length - 1}
              onClick={() => {
                const next = [...plan.shots];
                [next[index + 1], next[index]] = [next[index], next[index + 1]];
                draft.change({ ...plan, shots: next });
              }}
            >
              {t('productionPlan.down')}
            </button>
            <button
              onClick={() =>
                draft.change({
                  ...plan,
                  shots: plan.shots
                    .filter(shot => shot.id !== item.id)
                    .map(shot => ({ ...shot, dependsOn: shot.dependsOn.filter(id => id !== item.id) })),
                })
              }
            >
              {t('productionPlan.removeShot')}
            </button>
          </div>
        </article>
      ))}
      <details>
        <summary>
          {t('productionPlan.inventory', {
            count: inventory.total,
            scope: t(`productionPlan.scope.${plan.scope.kind}`),
          })}
        </summary>
        <p>{t('productionPlan.metadataOnly')}</p>
        {inventory.entries.map(row => (
          <div className='production-plan-source' key={`${row.nodeId}:${row.assetId}`}>
            <button onClick={() => onLocate(row.nodeId)}>{row.title}</button>
            <span>
              {t(inventoryKindLabel[row.kind])} ·{' '}
              {row.duration === undefined
                ? t('productionPlan.unknownDuration')
                : t('productionPlan.mediaDuration', { seconds: row.duration })}
            </span>
          </div>
        ))}
        <button disabled={!offset} onClick={() => setOffset(Math.max(0, offset - 20))}>
          {t('productionPlan.previous')}
        </button>
        <button disabled={inventory.nextOffset === null} onClick={() => setOffset(inventory.nextOffset!)}>
          {t('productionPlan.next')}
        </button>
      </details>
      <ProductionReviewPanel
        project={project}
        node={node}
        dispatch={dispatch}
        flush={draft.flush}
        onLocate={onLocate}
        onOpenCut={onOpenCut}
        onSaved={onSaved}
      />
    </section>
  );
}
