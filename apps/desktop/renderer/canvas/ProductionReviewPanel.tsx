import { resolveMediaUrl } from '../../../../packages/shared/media/media-url';
import { useEffect, useState } from 'react';
import type { CanvasNode, Project } from '../../../../packages/shared/ipc/types';
import { productionReviewView, type ProductionReviewInput } from '../../../../packages/shared/domain/production-review';
import type { Dispatch } from '../App';
import { uid } from './ui';
import { registerProjectDraft } from './draft-registry';
import { useDesktopMessage } from '../shared-ui/desktop-language';
import { Select } from '../shared-ui/Select';

const blank = (shotId: string): ProductionReviewInput => ({
  issueId: uid(),
  shotIds: [shotId],
  state: 'open',
  outcome: 'pending',
  expected: '',
  actual: '',
  recommendation: '',
  confidence: 'uncertain',
  evidence: [],
});
const coverageLabel = {
  not_reviewed: 'productionReview.coverage.notReviewed',
  sampled: 'productionReview.coverage.sampled',
  continuous: 'productionReview.coverage.continuous',
  absent: 'productionReview.coverage.absent',
} as const;
const statusLabel = {
  open: 'productionReview.status.open',
  resolved: 'productionReview.status.resolved',
  rechecked: 'productionReview.status.rechecked',
} as const;
const historyStepLabel = {
  open: 'productionReview.history.open',
  resolved: 'productionReview.history.resolved',
  rechecked: 'productionReview.history.rechecked',
} as const;
const outcomeLabel = {
  pending: 'productionReview.outcome.pending',
  pass: 'productionReview.outcome.pass',
  fail: 'productionReview.outcome.fail',
} as const;

type ReviewError =
  | {
      id:
        | 'productionReview.error.unsavedInput'
        | 'productionReview.error.planDraft'
        | 'productionReview.error.projectChanged'
        | 'productionReview.error.planRemoved'
        | 'productionReview.error.saveFailed';
    }
  | { raw: string };

export function ProductionReviewPanel({
  project,
  node,
  dispatch,
  flush,
  onLocate,
  onOpenCut,
  onSaved,
}: {
  project: Project;
  node: CanvasNode;
  dispatch: Dispatch;
  flush(): Promise<boolean>;
  onLocate(id: string): void;
  onOpenCut(id: string): void;
  onSaved(): void;
}) {
  const t = useDesktopMessage();
  const plan = node.productionPlan!;
  const [input, setInput] = useState<ProductionReviewInput>(() => blank(plan.shots[0]?.id ?? ''));
  const [sourceId, setSourceId] = useState(''),
    [error, setError] = useState<ReviewError>(),
    [busy, setBusy] = useState(false);
  const errorText = error && ('id' in error ? t(error.id) : error.raw);
  const source = project.nodes.find(row => row.id === sourceId);
  const asset = source?.assetId ? project.assets[source.assetId] : undefined;
  const patch = (value: Partial<ProductionReviewInput>) => setInput({ ...input, ...value });
  const evidence = input.evidence[0];
  useEffect(() => {
    if (!input.shotIds[0] && plan.shots[0]) setInput(current => ({ ...current, shotIds: [plan.shots[0].id] }));
  }, [input.shotIds, plan.shots]);
  const dirty = Boolean(
    input.expected || input.actual || input.recommendation || input.evidence.length || input.state !== 'open',
  );
  useEffect(
    () =>
      registerProjectDraft(project.id, `${node.id}:review-input`, async () => {
        if (dirty) setError({ id: 'productionReview.error.unsavedInput' });
        return !dirty;
      }),
    [project.id, node.id, dirty],
  );
  const updateEvidence = (value: Partial<NonNullable<typeof evidence>>) => {
    if (evidence) patch({ evidence: [{ ...evidence, ...value }] });
  };
  const choose = (nodeId: string) => {
    setSourceId(nodeId);
    const row = project.nodes.find(row => row.id === nodeId),
      media = row?.assetId ? project.assets[row.assetId] : undefined;
    patch({
      evidence:
        row && media
          ? [
              {
                nodeId,
                assetId: media.id,
                sourceInSeconds: 0,
                sourceOutSeconds: media.kind === 'image' ? 0 : (media.duration ?? 0),
                visual: 'not_reviewed',
                audio: 'not_reviewed',
                sampledTimes: [],
                note: '',
              },
            ]
          : [],
    });
  };
  const save = async () => {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      if (!(await flush())) return setError({ id: 'productionReview.error.planDraft' });
      const current = await window.studio.loadProject();
      if (current.id !== project.id) return setError({ id: 'productionReview.error.projectChanged' });
      const live = current.nodes.find(row => row.id === node.id)?.productionPlan;
      if (!live) return setError({ id: 'productionReview.error.planRemoved' });
      const saved = await dispatch(
        {
          type: 'record_production_review',
          nodeId: node.id,
          expectedPlanRevision: live.revision,
          eventId: uid(),
          createdAt: new Date().toISOString(),
          author: 'human',
          review: input,
        },
        { projectId: current.id, revision: current.revision },
      );
      if (!saved) return setError({ id: 'productionReview.error.saveFailed' });
      setInput(blank(plan.shots[0]?.id ?? ''));
      setSourceId('');
      onSaved();
    } catch (e) {
      setError({ raw: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className='production-review-panel'>
      <h3>{t('productionReview.title')}</h3>
      <p>{t('productionReview.description')}</p>
      {productionReviewView(project, plan).map(row => (
        <article className='production-plan-shot' key={row.id}>
          <strong>{row.input.actual || t('productionReview.placeholder.issue')}</strong>
          <p>
            {row.stale
              ? t('productionReview.status.stale')
              : row.accepted
                ? t('productionReview.status.accepted')
                : t(statusLabel[row.input.state])}{' '}
            · {row.author === 'human' ? t('productionReview.author.human') : t('productionReview.author.agent')}
          </p>
          <p>
            {t('productionReview.record.expected', { expected: row.input.expected })}
            <br />
            {t('productionReview.record.recommendation', { recommendation: row.input.recommendation })}
          </p>
          {row.input.evidence.map((item, index) => (
            <div key={index}>
              <button onClick={() => onLocate(item.nodeId)}>{t('productionReview.action.locateEvidence')}</button>
              <small>
                {t('productionReview.evidence.summary', {
                  start: item.sourceInSeconds,
                  end: item.sourceOutSeconds,
                  visual: t(coverageLabel[item.visual]),
                  audio: t(coverageLabel[item.audio]),
                })}
              </small>
            </div>
          ))}
          {plan.cutNodeId && (
            <button onClick={() => onOpenCut(plan.cutNodeId!)}>{t('productionReview.action.openCut')}</button>
          )}
          <button
            onClick={() => {
              setInput({
                ...row.input,
                state: row.input.state === 'open' ? 'resolved' : 'rechecked',
                outcome: 'pending',
                evidence: [],
              });
              setSourceId('');
            }}
          >
            {t('productionReview.action.continueIssue')}
          </button>
          <details>
            <summary>{t('productionReview.history.title')}</summary>
            {plan.reviews
              ?.filter(event => event.input.issueId === row.input.issueId)
              .map(event => (
                <p key={event.id}>
                  {event.createdAt} · {t(historyStepLabel[event.input.state])} · {t(outcomeLabel[event.input.outcome])}
                  <br />
                  {event.input.actual}
                  <br />
                  {event.input.recommendation}
                </p>
              ))}
          </details>
        </article>
      ))}
      <fieldset>
        <legend>{t('productionReview.form.title')}</legend>
        <div className='production-plan-fields'>
          <label>
            {t('productionReview.form.shot')}
            <Select
              aria-label={t('productionReview.form.shotAria')}
              value={input.shotIds[0] ?? ''}
              onChange={next => patch({ shotIds: [next] })}
              options={[
                { value: '', label: t('productionReview.form.selectShot') },
                ...plan.shots.map(shot => ({ value: shot.id, label: shot.title })),
              ]}
            />
          </label>
          <label>
            {t('productionReview.form.adjacentShot')}
            <Select
              value={input.shotIds[1] ?? ''}
              onChange={next => patch({ shotIds: [input.shotIds[0], ...(next ? [next] : [])] })}
              options={[
                { value: '', label: t('productionReview.form.singleShot') },
                ...plan.shots
                  .filter(shot => shot.id !== input.shotIds[0])
                  .map(shot => ({ value: shot.id, label: shot.title })),
              ]}
            />
          </label>
          <label>
            {t('productionReview.form.step')}
            <Select
              value={input.state}
              onChange={next => patch({ state: next as ProductionReviewInput['state'], outcome: 'pending' })}
              options={[
                { value: 'open', label: t('productionReview.step.open') },
                { value: 'resolved', label: t('productionReview.step.resolved') },
                { value: 'rechecked', label: t('productionReview.step.rechecked') },
              ]}
            />
          </label>
          <label>
            {t('productionReview.form.outcome')}
            <Select
              value={input.outcome}
              onChange={next => patch({ outcome: next as ProductionReviewInput['outcome'] })}
              options={[
                { value: 'pending', label: t(outcomeLabel.pending) },
                { value: 'fail', label: t(outcomeLabel.fail) },
                { value: 'pass', label: t(outcomeLabel.pass), disabled: input.state !== 'rechecked' },
              ]}
            />
          </label>
          <label>
            {t('productionReview.form.confidence')}
            <Select
              value={input.confidence}
              onChange={next => patch({ confidence: next as ProductionReviewInput['confidence'] })}
              options={[
                { value: 'uncertain', label: t('productionReview.confidence.uncertain') },
                { value: 'likely', label: t('productionReview.confidence.likely') },
                { value: 'confirmed', label: t('productionReview.confidence.confirmed') },
              ]}
            />
          </label>
        </div>
        <label>
          {t('productionReview.form.expected')}
          <textarea
            aria-label={t('productionReview.form.expectedAria')}
            value={input.expected}
            onChange={event => patch({ expected: event.target.value })}
          />
        </label>
        <label>
          {t('productionReview.form.actual')}
          <textarea
            aria-label={t('productionReview.form.actualAria')}
            value={input.actual}
            onChange={event => patch({ actual: event.target.value })}
          />
        </label>
        <label>
          {t('productionReview.form.recommendation')}
          <textarea
            aria-label={t('productionReview.form.recommendationAria')}
            value={input.recommendation}
            onChange={event => patch({ recommendation: event.target.value })}
          />
        </label>
        <label>
          {t('productionReview.form.evidence')}
          <Select
            aria-label={t('productionReview.form.evidenceAria')}
            value={sourceId}
            onChange={choose}
            options={[
              { value: '', label: t('productionReview.form.noEvidenceMedia') },
              ...project.nodes
                .filter(row => row.assetId && project.assets[row.assetId])
                .map(row => ({ value: row.id, label: row.title })),
            ]}
          />
        </label>
        {asset && evidence && (
          <>
            <div className='production-review-preview'>
              {asset.kind === 'video' ? (
                <video src={resolveMediaUrl(asset.url)} controls />
              ) : asset.kind === 'audio' ? (
                <audio src={resolveMediaUrl(asset.url)} controls />
              ) : (
                <img src={resolveMediaUrl(asset.url)} alt={t('productionReview.evidence.previewAlt')} />
              )}
            </div>
            <div className='production-plan-fields'>
              <label>
                {t('productionReview.evidence.sourceIn')}
                <input
                  type='number'
                  min='0'
                  step='0.001'
                  value={evidence.sourceInSeconds}
                  onChange={event => updateEvidence({ sourceInSeconds: Number(event.target.value) })}
                />
              </label>
              <label>
                {t('productionReview.evidence.sourceOut')}
                <input
                  type='number'
                  min='0'
                  step='0.001'
                  value={evidence.sourceOutSeconds}
                  onChange={event => updateEvidence({ sourceOutSeconds: Number(event.target.value) })}
                />
              </label>
              <label>
                {t('productionReview.evidence.visual')}
                <Select
                  value={evidence.visual}
                  onChange={next => updateEvidence({ visual: next as typeof evidence.visual })}
                  options={[
                    { value: 'not_reviewed', label: t('productionReview.evidence.visualNotReviewed') },
                    { value: 'sampled', label: t('productionReview.evidence.visualSampled') },
                    { value: 'continuous', label: t('productionReview.evidence.visualContinuous') },
                  ]}
                />
              </label>
              <label>
                {t('productionReview.evidence.audio')}
                <Select
                  value={evidence.audio}
                  onChange={next => updateEvidence({ audio: next as typeof evidence.audio })}
                  options={[
                    { value: 'not_reviewed', label: t('productionReview.evidence.audioNotReviewed') },
                    { value: 'sampled', label: t('productionReview.evidence.audioSampled') },
                    { value: 'continuous', label: t('productionReview.evidence.audioContinuous') },
                    { value: 'absent', label: t('productionReview.evidence.audioAbsent') },
                  ]}
                />
              </label>
            </div>
            <details>
              <summary>{t('productionReview.evidence.advanced')}</summary>
              <label>
                {t('productionReview.evidence.sampledTimes')}
                <input
                  value={evidence.sampledTimes.join(',')}
                  onChange={event =>
                    updateEvidence({
                      sampledTimes: event.target.value
                        .split(',')
                        .filter(value => value.trim())
                        .map(Number),
                    })
                  }
                />
              </label>
              <label>
                {t('productionReview.evidence.note')}
                <textarea value={evidence.note} onChange={event => updateEvidence({ note: event.target.value })} />
              </label>
            </details>
          </>
        )}
        {errorText && <p role='alert'>{errorText}</p>}
        <button className='primary' disabled={busy || !input.shotIds[0]} onClick={() => void save()}>
          {t('productionReview.action.save')}
        </button>
        <button
          disabled={busy}
          onClick={() => {
            setInput(blank(plan.shots[0]?.id ?? ''));
            setSourceId('');
          }}
        >
          {t('productionReview.action.newIssue')}
        </button>
      </fieldset>
    </section>
  );
}
