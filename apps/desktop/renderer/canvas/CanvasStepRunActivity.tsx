import { useEffect, useState } from 'react';
import type { DesktopStepRun, DesktopStepRunList } from '../../../../packages/shared/domain/canvas-step-runs';
import { parseCanvasLink } from '../../../../packages/shared/domain/canvas-link';
import type { DesktopMessage } from '../../../../packages/shared/i18n/desktop-i18n';
import { stepRunErrorMessage } from '../../../../packages/shared/domain/step-run-errors';
import { useDesktopLanguage, useDesktopMessage } from '../shared-ui/desktop-language';
import './canvas-step-run-activity.css';

type Step = DesktopStepRun['items'][number]['steps'][number];
type Translate = ReturnType<typeof useDesktopMessage>;

// Translate known app stages from the journal. External diagnostics remain literal.
const stageMessages = new Map<string, Parameters<Translate>[0]>([
  ['准备音频对齐', 'stepRun.stage.prepareAlignment'],
  ['识别词时间', 'stepRun.stage.wordTiming'],
  ['对齐参考音频', 'stepRun.stage.alignReference'],
  ['分析节拍', 'stepRun.stage.beats'],
  ['逐帧测量嘴部与人声', 'stepRun.stage.lipSync'],
  ['保存分析结果', 'stepRun.stage.saveAnalysis'],
  ['准备合成素材', 'stepRun.stage.prepareMedia'],
  ['准备镜头', 'stepRun.stage.shots'],
  ['截图透明图形', 'stepRun.stage.graphics'],
  ['合成画面', 'stepRun.stage.pixels'],
  ['准备整片音频母带', 'stepRun.stage.audio'],
  ['编码视频', 'stepRun.stage.encode'],
  ['核验输出', 'stepRun.stage.verify'],
  ['处理合成', 'stepRun.stage.composition'],
  ['结果已保存', 'stepRun.stage.saved'],
  ['分析主体与人物蒙版', 'stepRun.operation.analyze_subjects'],
  ['处理媒体', 'stepRun.operation.process_media'],
]);

function stepLabel(step: Step, t: Translate) {
  const edit = step.edit;
  if (!edit) return t(`stepRun.operation.${step.operation}`);
  switch (edit.operation) {
    case 'resize':
      return t(edit.fit === 'inside' ? 'stepRun.fit' : 'stepRun.resize', { width: edit.width, height: edit.height });
    case 'crop':
      return t('stepRun.crop', { width: edit.width, height: edit.height });
    case 'transform':
      return [
        t('stepRun.rotate', { angle: edit.rotation }),
        edit.flipHorizontal && t('stepRun.flipHorizontal'),
        edit.flipVertical && t('stepRun.flipVertical'),
      ]
        .filter(Boolean)
        .join(' / ');
    case 'convert':
      return edit.format === 'jpeg'
        ? t('stepRun.convertJpeg', { color: edit.background ?? '#ffffff' })
        : t('stepRun.convert', { format: edit.format.toUpperCase() });
    case 'upscale_image':
      return t('stepRun.enhance', { scale: edit.scale, strength: Math.round(edit.strength * 100) });
  }
}

function StepProgress({ progress, t }: { progress: NonNullable<Step['progress']>; t: Translate }) {
  const stageId = stageMessages.get(progress.stage);
  const stage = stageId ? t(stageId) : progress.stage;
  const elapsed = progress.elapsedSeconds;
  return (
    <div role='status'>
      <progress aria-label={stage} max={progress.total} value={progress.done} />
      <span>
        {progress.done}/{progress.total} · {stage}
        {progress.layer && ` · ${t('stepRun.layer', { name: progress.layer })}`}
        {progress.shot && ` · ${t('stepRun.shot', { name: progress.shot })}`}
        {progress.cumulativeFrames !== undefined && ` · ${t('stepRun.frames', { count: progress.cumulativeFrames })}`}
        {elapsed !== undefined &&
          ` · ${t('stepRun.elapsed', { time: `${Math.floor(elapsed / 60)}:${String(Math.floor(elapsed % 60)).padStart(2, '0')}` })}`}
      </span>
    </div>
  );
}

const active = (run: DesktopStepRun) => run.status === 'running' || run.status === 'pending';

export function CanvasStepRunActivity({ projectId }: { projectId: string }) {
  const t = useDesktopMessage();
  const locale = useDesktopLanguage()?.locale ?? 'en';
  const [list, setList] = useState<DesktopStepRunList>({ runs: [], truncated: false, unreadable: 0 });
  const [error, setError] = useState<string | DesktopMessage>('');
  const [cancelling, setCancelling] = useState<string[]>([]);
  useEffect(() => {
    let mounted = true,
      reading = false,
      dirty = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setList({ runs: [], truncated: false, unreadable: 0 });
    setError('');
    setCancelling([]);
    const read = async () => {
      dirty = true;
      if (reading || !window.studio?.canvasStepRuns) return;
      reading = true;
      try {
        while (dirty && mounted) {
          dirty = false;
          const result = await window.studio.canvasStepRuns({ action: 'list', projectId });
          if (mounted) {
            setList(result);
            setError('');
          }
        }
      } catch (e) {
        if (mounted) setError(e instanceof Error ? e.message : { id: 'stepRun.readError' });
      } finally {
        reading = false;
      }
    };
    const unsubscribe = window.studio?.onCanvasStepRuns?.(id => {
      if (id !== projectId || timer) return;
      timer = setTimeout(() => {
        timer = undefined;
        void read();
      }, 50);
    });
    void read();
    return () => {
      mounted = false;
      if (timer) clearTimeout(timer);
      unsubscribe?.();
    };
  }, [projectId]);
  const cancel = async (runId: string) => {
    if (!window.studio?.canvasStepRuns) return;
    setCancelling(ids => [...ids, runId]);
    setError('');
    try {
      await window.studio.canvasStepRuns({ action: 'cancel', projectId, runId });
    } catch (e) {
      setError(e instanceof Error ? e.message : { id: 'stepRun.cancelError' });
    } finally {
      setCancelling(ids => ids.filter(id => id !== runId));
    }
  };
  const resume = async (runId: string) => {
    if (!window.studio?.runImageBatch) return;
    setCancelling(ids => [...ids, runId]);
    setError('');
    try {
      setList(await window.studio.runImageBatch({ action: 'resume', projectId, runId }));
    } catch (e) {
      setError(e instanceof Error ? e.message : { id: 'stepRun.resumeError' });
    } finally {
      setCancelling(ids => ids.filter(id => id !== runId));
    }
  };
  if (!list.runs.length && !error && !list.unreadable && !list.truncated) return null;
  return (
    <section className='canvas-step-runs' aria-label={t('stepRun.region')}>
      <header>
        {t('stepRun.heading')} <small>{t('stepRun.external')}</small>
      </header>
      {error && (
        <p role='alert'>{typeof error === 'string' ? stepRunErrorMessage(error, locale) : t(error.id, error.values)}</p>
      )}
      <div className='canvas-step-run-list'>
        {list.runs
          .filter(run => run.projectId === projectId)
          .map(run => {
            const complete = run.items.filter(item => item.status === 'completed').length;
            const failed = run.items.filter(item => item.status === 'failed' || item.status === 'uncertain').length;
            return (
              <article key={run.runId} data-run-id={run.runId} data-state={run.status}>
                <div className='canvas-step-run-heading'>
                  <strong>{t(`stepRun.status.${run.status}`)}</strong>
                  {active(run) && (
                    <button
                      disabled={run.cancelRequested || cancelling.includes(run.runId)}
                      onClick={() => void cancel(run.runId)}
                    >
                      {run.cancelRequested || cancelling.includes(run.runId)
                        ? t('stepRun.cancelling')
                        : t('stepRun.cancel')}
                    </button>
                  )}
                </div>
                <p role='status'>
                  {t('stepRun.progress', { count: complete, total: run.items.length })}
                  {failed > 0 && ` · ${t('stepRun.failures', { count: failed })}`}
                </p>
                <progress aria-label={t('stepRun.completedItems')} max={run.items.length} value={complete} />
                {run.cancelRequested && active(run) && <p>{t('stepRun.cancelNotice')}</p>}
                <details>
                  <summary>{t('stepRun.details')}</summary>
                  {run.items.map(item => (
                    <div className='canvas-step-run-item' key={item.itemId}>
                      <span>{item.itemId}</span>
                      <ol>
                        {item.steps.map(step => (
                          <li key={step.stepId}>
                            {stepLabel(step, t)} · {t(`stepRun.status.${step.status}`)}
                            {step.progress && <StepProgress progress={step.progress} t={t} />}
                            {step.error && <p>{stepRunErrorMessage(step.error, locale)}</p>}
                          </li>
                        ))}
                      </ol>
                    </div>
                  ))}
                  {run.outputs.map((output, index) => (
                    <p key={output.nodeId}>
                      {output.status !== 'missing' && parseCanvasLink(output.deepLink) ? (
                        <a
                          href={output.deepLink}
                          onClick={event => {
                            event.preventDefault();
                            void window.studio
                              .openAgentLink(output.deepLink)
                              .catch(e => setError(e instanceof Error ? e.message : { id: 'stepRun.locateError' }));
                          }}
                        >
                          {t('stepRun.locate', { index: index + 1 })}
                        </a>
                      ) : (
                        t('stepRun.removed', { index: index + 1 })
                      )}
                      {output.status === 'changed' && ` · ${t('stepRun.changed')}`}
                    </p>
                  ))}
                </details>
                {active(run) &&
                  run.items.flatMap(item =>
                    item.steps
                      .filter(step => step.status === 'running')
                      .map(step => (
                        <p key={`${item.itemId}-${step.stepId}`}>
                          {item.itemId} · {t('stepRun.current', { step: stepLabel(step, t) })}
                        </p>
                      )),
                  )}
                {run.status === 'completed' && <small>{t('stepRun.saved')}</small>}
                {run.status === 'uncertain' && <small>{t('stepRun.uncertain')}</small>}
                {['failed', 'cancelled', 'interrupted'].includes(run.status) && (
                  <>
                    <small>
                      {run.items.every(item => item.steps.every(step => step.operation === 'edit_image'))
                        ? t('stepRun.continueImages')
                        : t('stepRun.continueAgent')}
                    </small>
                    {window.studio?.runImageBatch &&
                      run.items.every(item => item.steps.every(step => step.operation === 'edit_image')) && (
                        <button disabled={cancelling.includes(run.runId)} onClick={() => void resume(run.runId)}>
                          {t('stepRun.resume')}
                        </button>
                      )}
                  </>
                )}
              </article>
            );
          })}
      </div>
      {list.truncated && <p>{t('stepRun.truncated')}</p>}
      {list.unreadable > 0 && <p role='alert'>{t('stepRun.unreadable', { count: list.unreadable })}</p>}
    </section>
  );
}
