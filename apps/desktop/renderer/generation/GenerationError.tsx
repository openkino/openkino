import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { CanvasNode, GenerationTask } from '../../../../packages/shared/ipc/types';
import { desktopMessage } from '../../../../packages/shared/i18n/desktop-i18n';
import type { DesktopLocale } from '../../../../packages/shared/ipc/desktop-language';
import { generationStageLabel } from '../../../../packages/shared/models/generation-stage';
import { canResumeCloudTask } from '../../../../packages/shared/models/generation-submission';
import { useDesktopCopy, useDesktopLanguage } from '../shared-ui/desktop-language';
import {
  describeGenerationError,
  type GenerationErrorAction,
} from '../../../../packages/shared/models/generation-error-copy';
import './generation-error.css';

export function generationErrorReport(
  projectId: string,
  node: CanvasNode,
  task: GenerationTask,
  locale: DesktopLocale,
) {
  const { mode, ratio, resolution, duration, count, draft } = task.config;
  return desktopMessage(locale, 'generation.diagnostics.report', {
    error: task.error || desktopMessage(locale, 'generation.diagnostics.noError'),
    projectId,
    node: node.title || node.kind,
    nodeId: node.id,
    taskId: task.id,
    requestId: task.providerRequestId || desktopMessage(locale, 'generation.diagnostics.noRequest'),
    provider: task.config.provider,
    model: task.config.model,
    status: task.status,
    parameters: JSON.stringify({ mode, ratio, resolution, duration, count, draft }),
    references: task.referenceAssetIds.join(', ') || desktopMessage(locale, 'generation.diagnostics.noReferences'),
    stage: task.stage
      ? generationStageLabel(locale, task.stage)
      : desktopMessage(locale, 'generation.diagnostics.noStage'),
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
  });
}

export function GenerationError({
  projectId,
  node,
  task,
  badge = false,
  compact = false,
  onAction,
}: {
  projectId: string;
  node: CanvasNode;
  task: GenerationTask;
  badge?: boolean;
  onAction?: (action: NonNullable<GenerationErrorAction>) => void;
  /** Two-line summary for the composer; full text and copying live in the dialog. */
  compact?: boolean;
}) {
  const locale = useDesktopLanguage()?.locale ?? 'en';
  const labels = useDesktopCopy();
  const copy = labels.generationError;
  const [open, setOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  const [recoveryError, setRecoveryError] = useState<string>();
  const recoverable = canResumeCloudTask(task);
  const zh = locale === 'zh-CN';
  const recoveryTitle = task.missingLastFrame
    ? zh
      ? '尾帧待取回'
      : 'Last frame pending'
    : zh
      ? '任务已中断'
      : 'Task interrupted';
  const recoveryHint = zh
    ? '只查询原任务，不会重新生成或重复扣费。'
    : 'Checks the original task without generating or charging again.';

  async function recover() {
    setChecking(true);
    setRecoveryError(undefined);
    try {
      await window.studio.resumeTask(task.id, projectId);
    } catch (error) {
      setRecoveryError((error as Error).message);
    } finally {
      setChecking(false);
    }
  }

  const [copyState, setCopyState] = useState<'copied' | 'copyFailed'>();
  const copyNotice = copyState && copy[copyState];
  const dialog = useRef<HTMLElement>(null);
  const description = describeGenerationError(task.error, task.config.provider, locale);
  const { headline, billing, category, charged, action, actionLabel } = description;
  const shortReason = copy.reasons[category];
  const title = recoverable
    ? recoveryTitle
    : category === 'unknown'
      ? copy.unfinished
      : `${charged === 'no' ? `${copy.notCharged} · ` : ''}${shortReason}`;
  const actionButton = recoverable ? (
    <button
      type='button'
      className='generation-error-primary-action'
      disabled={checking}
      title={recoveryHint}
      onClick={() => void recover()}
    >
      {checking
        ? desktopMessage(locale, 'history.checking')
        : task.missingLastFrame
          ? zh
            ? '补取尾帧'
            : 'Get frame'
          : zh
            ? '恢复查询'
            : 'Resume'}
    </button>
  ) : action && onAction && actionLabel ? (
    <button className='generation-error-primary-action' onClick={() => onAction(action)}>
      {actionLabel}
    </button>
  ) : null;
  const report = generationErrorReport(projectId, node, task, locale);
  useEffect(() => {
    setCopyState(undefined);
    setRecoveryError(undefined);
  }, [task.id, task.error]);
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    dialog.current?.focus();
    return () => previous?.focus();
  }, [open]);
  const copyReport = async () => {
    try {
      await window.studio.copyText(report);
      setCopyState('copied');
    } catch {
      setCopyState('copyFailed');
    }
  };
  return (
    <>
      {badge && recoverable ? (
        <div
          className='node-error node-recovery'
          onPointerDown={e => e.stopPropagation()}
          onClick={e => e.stopPropagation()}
          onDoubleClick={e => e.stopPropagation()}
        >
          <button type='button' onClick={() => setOpen(true)} title={copy.showDetails}>
            {recoveryTitle}
          </button>
          {actionButton}
          {recoveryError && <span role='alert'>{recoveryError}</span>}
        </div>
      ) : badge ? (
        <button
          className='node-error'
          onPointerDown={e => e.stopPropagation()}
          onClick={e => {
            e.stopPropagation();
            setOpen(true);
          }}
        >
          {copy.failed} · {shortReason}
        </button>
      ) : compact ? (
        <section
          className='generation-error-panel compact'
          aria-label={copy.error}
          onPointerDown={e => e.stopPropagation()}
          onWheel={e => e.stopPropagation()}
        >
          <div className='generation-error-actions'>
            <strong title={headline}>{title}</strong>
            {actionButton}
            <button onClick={() => setOpen(true)}>{copy.details}</button>
          </div>
          <p
            className='generation-error-headline'
            title={recoverable ? recoveryError || recoveryHint : billing ? `${headline}\n${billing}` : headline}
          >
            {recoverable ? (
              recoveryError || recoveryHint
            ) : (
              <>
                {headline} {billing}
              </>
            )}
          </p>
        </section>
      ) : (
        <section
          className='generation-error-panel'
          aria-label={copy.error}
          onPointerDown={e => e.stopPropagation()}
          onWheel={e => e.stopPropagation()}
        >
          <div className='generation-error-actions'>
            <strong>{title}</strong>
            {actionButton}
            <button onClick={() => setOpen(true)}>{copy.showDetails}</button>
            <button onClick={() => void copyReport()}>{copy.copy}</button>
          </div>
          <p className='generation-error-headline' style={{ margin: '4px 0 0' }}>
            {headline}
          </p>
          {billing && <p className='generation-error-charge'>{billing}</p>}
          <pre>{task.error}</pre>
          <span role='status'>{copyNotice}</span>
        </section>
      )}
      {open &&
        createPortal(
          <div
            className='generation-error-shade'
            onPointerDown={e => {
              e.stopPropagation();
              if (e.target === e.currentTarget) setOpen(false);
            }}
            onClick={e => e.stopPropagation()}
            onWheel={e => e.stopPropagation()}
            onKeyDown={e => {
              e.stopPropagation();
              if (e.key === 'Escape') {
                e.preventDefault();
                setOpen(false);
              }
              if (e.key === 'Tab') {
                const buttons = Array.from(dialog.current?.querySelectorAll<HTMLButtonElement>('button') ?? []);
                const first = buttons[0],
                  last = buttons.at(-1);
                if (e.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) {
                  e.preventDefault();
                  last?.focus();
                } else if (!e.shiftKey && document.activeElement === last) {
                  e.preventDefault();
                  first?.focus();
                }
              }
            }}
          >
            <section
              ref={dialog}
              tabIndex={-1}
              className='generation-error-dialog'
              role='dialog'
              aria-modal='true'
              aria-label={copy.dialog}
            >
              <header>
                <h2>{copy.dialog}</h2>
                <button onClick={() => setOpen(false)}>{labels.close}</button>
              </header>
              <p className='generation-error-headline'>{recoverable ? recoveryError || recoveryHint : headline}</p>
              {!recoverable && billing && <p className='generation-error-charge'>{billing}</p>}
              <pre tabIndex={0}>{report}</pre>
              <footer>
                <span role='status'>{copyNotice || copy.hint}</span>
                {actionButton}
                <button onClick={() => void copyReport()}>{copy.copy}</button>
              </footer>
            </section>
          </div>,
          document.body,
        )}
    </>
  );
}
