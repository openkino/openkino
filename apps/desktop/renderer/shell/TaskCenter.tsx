import { useCallback, useEffect, useRef, useState } from 'react';
import { Bot, CircleCheck, ListChecks, RefreshCw, X, Film, Files } from 'lucide-react';
import type {
  ActivityAction,
  BackgroundWrites,
  ActivityJob,
  ActivitySignal,
  ProjectActivity,
} from '../../../../packages/shared/ipc/project-activity';
import { useDesktopMessage } from '../shared-ui/desktop-language';
import './task-center.css';

function useActivity() {
  const [policy, setPolicy] = useState<BackgroundWrites>();
  const [projects, setProjects] = useState<ProjectActivity[]>();
  const [offline, setOffline] = useState(false);
  const reload = useRef<() => void>(() => {});
  useEffect(() => {
    let active = true;
    let reading = false;
    let version = 0;
    const seen = new Map<string, { ids: Set<string>; sequence: number }>();
    // At most one read at a time. Drop even a successful response if an
    // invalidation (including a change of user) overtook it in transit.
    const refresh = () => {
      version++;
      if (!active || reading) return;
      const request = version;
      reading = true;
      void Promise.all([window.studio.listProjectActivity(), window.studio.getBackgroundWrites()])
        .then(
          ([snapshot, policy]) => {
            if (!active || request !== version) return;
            setPolicy(policy);
            setProjects(snapshot);
            setOffline(false);
          },
          () => {
            if (!active || request !== version) return;
            setProjects(undefined);
            setPolicy(undefined);
            setOffline(true);
          },
        )
        .finally(() => {
          reading = false;
          if (request !== version) refresh();
        });
    };
    const reset = () => {
      seen.clear();
      setProjects(undefined);
      setPolicy(undefined);
      refresh();
    };
    const notify = (event: ActivitySignal | null) => {
      if (!event) {
        unsubscribe = window.studio.onProjectActivity(notify);
        reset();
        return;
      }
      const { instanceId, eventId, sequence } = event;
      const log = seen.get(instanceId) ?? { ids: new Set<string>(), sequence: 0 };
      // Each wake reads the full current snapshot, including earlier waits.
      if (log.ids.has(eventId) || sequence <= log.sequence) return;
      log.sequence = sequence;
      if (log.ids.size >= 128) log.ids.clear();
      log.ids.add(eventId);
      seen.set(instanceId, log);
      refresh();
    };
    let unsubscribe = window.studio.onProjectActivity(notify);
    const account = window.studio.onPlatformAccountChanged?.(reset);
    window.addEventListener('focus', refresh);
    reload.current = refresh;
    refresh();
    return () => {
      active = false;
      unsubscribe();
      account?.();
      window.removeEventListener('focus', refresh);
    };
  }, []);
  return { projects, policy, offline, refresh: useCallback(() => reload.current(), []) };
}

const jobStatus = (job: ActivityJob) => {
  if (job.jobPhase === 'cancel_pending') return 'cancelPending';
  if (job.jobPhase === 'submit_unknown') return 'confirm';
  if (job.jobPhase === 'awaiting_authorization') return 'authorize';
  if (job.writeConflict === 'BACKGROUND_PAUSED') return 'held';
  if (job.writeConflict) return 'detached';
  return job.status;
};

export function TaskCenter() {
  const message = useDesktopMessage();
  const { projects, policy, offline, refresh } = useActivity();
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [busy, setBusy] = useState(false);
  const surface = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      if (!surface.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', escape);
    // A lost final invalidation has no successor to reveal the gap.
    const check = setInterval(refresh, 15000);
    return () => {
      clearInterval(check);
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', escape);
    };
  }, [open, refresh]);
  // The emergency switch remains usable while an approval is in flight.
  const perform = async (action: () => Promise<void>, setting = false) => {
    if (setting ? switching : busy) return;
    const pending = setting ? setSwitching : setBusy;
    pending(true);
    setFailed(false);
    try {
      await action();
    } catch {
      setFailed(true);
    } finally {
      pending(false);
      refresh();
    }
  };
  const act = (request: ActivityAction) => perform(() => window.studio.actOnProjectActivity(request));
  const count = projects?.reduce(
    (sum, p) =>
      sum +
      p.turns.reduce((n, t) => n + (t.status === 'waiting_user' ? Math.max(t.cards.length, 1) : 0), 0) +
      p.jobs.filter(j => j.writeConflict || j.agentDeliveryPending || j.status === 'interrupted').length,
    0,
  );
  const title = message('desktop.activity.title');
  return (
    <div
      ref={surface}
      className='task-center'
      onMouseDown={event => {
        // A pointer click on the popover must not blur the canvas's active
        // draft. Keyboard users can still tab through all available actions.
        if (event.button === 0) event.preventDefault();
      }}
    >
      <button
        type='button'
        className='task-toggle'
        data-testid='task-center-toggle'
        title={title}
        aria-label={title}
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
          setFailed(false);
          if (!open) refresh();
        }}
      >
        <ListChecks size={19} />
        {!!count && <b>{count}</b>}
      </button>
      {open && (
        <section className='task-panel' aria-label={title} data-testid='task-center'>
          <div className='task-header'>
            <strong>{title}</strong>
            <button
              type='button'
              data-testid='task-refresh'
              aria-label={message('desktop.activity.refresh')}
              onClick={() => {
                setFailed(false);
                refresh();
              }}
            >
              <RefreshCw size={15} />
            </button>
            <button type='button' aria-label={message('desktop.activity.close')} onClick={() => setOpen(false)}>
              <X size={16} />
            </button>
          </div>
          {policy && (
            <div className='task-policy'>
              <button
                type='button'
                role='switch'
                aria-checked={policy.paused}
                aria-label={message('desktop.activity.pause')}
                aria-describedby='task-policy-note'
                disabled={switching}
                onClick={() =>
                  void perform(() => window.studio.setBackgroundWrites({ ...policy, paused: !policy.paused }), true)
                }
              >
                <i aria-hidden='true' />
                {message('desktop.activity.pause')}
              </button>
              <small id='task-policy-note'>
                {message(
                  policy.sessionOnly
                    ? 'desktop.activity.temporary'
                    : policy.paused
                      ? 'desktop.activity.paused'
                      : 'desktop.activity.policy',
                )}
              </small>
            </div>
          )}
          {failed && <p role='alert'>{message('desktop.activity.recheck')}</p>}
          {!projects?.length && (
            <p role='status'>
              {message(
                offline
                  ? 'desktop.activity.unavailable'
                  : projects
                    ? 'desktop.activity.empty'
                    : 'desktop.activity.loading',
              )}
            </p>
          )}
          {projects?.map(({ projectId, name, instanceId, sequence, turns, jobs }) => {
            const scope = { projectId, instanceId };
            return (
              <section
                className='task-project'
                key={instanceId}
                data-project={projectId}
                data-instance={instanceId}
                data-sequence={sequence}
              >
                <h3>
                  <Files size={15} />
                  {name}
                  <small title={projectId}>{projectId.slice(-8)}</small>
                </h3>
                {turns.map(({ chatId, turnId, status, cards, canStop, waitIds, readOnly }) => {
                  const turn = { ...scope, chatId, turnId };
                  return (
                    <div
                      className='task-record'
                      data-turn={turnId}
                      data-chat={chatId}
                      data-status={status}
                      data-waits={waitIds.length}
                      key={turnId}
                    >
                      <div className='task-line'>
                        <Bot size={16} />
                        <div>
                          {message('desktop.activity.turn')} <small title={turnId}>{turnId.slice(0, 8)}</small>
                          <span>
                            {message(`desktop.activity.${status}`)}
                            {readOnly && ` · ${message('desktop.activity.readOnly')}`}
                            {waitIds.length > 0 && ` · ${message('desktop.activity.waits')} ${waitIds.length}`}
                          </span>
                        </div>
                        {canStop && (
                          <button
                            type='button'
                            disabled={busy}
                            data-action='stop'
                            onClick={() => void act({ ...turn, action: 'stop' })}
                          >
                            {message('desktop.activity.stop')}
                          </button>
                        )}
                      </div>
                      {cards.map(card => {
                        const { fingerprint } = card;
                        const respond = (action: 'approve' | 'deny') =>
                          fingerprint && void act({ ...turn, action, approvalId: card.id, fingerprint });
                        return (
                          <div key={card.id} className='task-card' data-approval={card.id}>
                            <strong>
                              {message('desktop.activity.decision')} · {card.title}
                            </strong>
                            {card.toolName && <p>{card.toolName}</p>}
                            {card.target && <p>{card.target}</p>}
                            {card.items?.map((item, index) => (
                              <p key={index}>
                                {item.title} · {item.model} × {item.count}
                              </p>
                            ))}
                            {card.description && <p>{card.description}</p>}
                            {card.paid && (
                              <strong>
                                {card.credits !== undefined
                                  ? `${card.credits} ${message('desktop.activity.credits')}`
                                  : message('desktop.activity.unknown')}
                              </strong>
                            )}
                            {fingerprint ? (
                              <div className='task-actions'>
                                <button
                                  type='button'
                                  disabled={busy}
                                  data-action='deny'
                                  onClick={() => respond('deny')}
                                >
                                  {message('desktop.activity.deny')}
                                </button>
                                <button
                                  type='button'
                                  disabled={busy}
                                  data-action='approve'
                                  onClick={() => respond('approve')}
                                >
                                  {message('desktop.activity.approve')}
                                </button>
                              </div>
                            ) : (
                              <p>{message('desktop.activity.form')}</p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  );
                })}
                {jobs.map(job => (
                  <div className='task-record task-line' key={job.id} data-job={job.id} data-status={jobStatus(job)}>
                    {job.status === 'succeeded' ? <CircleCheck size={15} /> : <Film size={15} />}
                    <div>
                      {message('desktop.activity.job')} · {job.name} <small title={job.id}>{job.id.slice(0, 8)}</small>
                      <span>
                        {message(`desktop.activity.${jobStatus(job)}`)}
                        {job.agentDeliveryPending && ` · ${message('desktop.activity.return')}`}
                      </span>
                    </div>
                    {job.canCancel && (
                      <button
                        type='button'
                        disabled={busy}
                        data-action='cancel'
                        onClick={() => void act({ ...scope, action: 'cancel', taskId: job.id })}
                      >
                        {message('desktop.activity.cancel')}
                      </button>
                    )}
                  </div>
                ))}
              </section>
            );
          })}
        </section>
      )}
    </div>
  );
}
