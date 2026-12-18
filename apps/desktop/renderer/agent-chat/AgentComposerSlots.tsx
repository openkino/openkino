import type { DesktopCopy } from '../../../../packages/shared/i18n/desktop-copy';
import { desktopMessage } from '../../../../packages/shared/i18n/desktop-i18n';
import type { DesktopLocale } from '../../../../packages/shared/ipc/desktop-language';
import { useDesktopCopy, useDesktopLanguage, useDesktopMessage } from '../shared-ui/desktop-language';
import { useEffect, useRef, useState } from 'react';
import {
  Check,
  Circle,
  CircleDot,
  ChevronDown,
  ChevronRight,
  CornerDownRight,
  GripVertical,
  Pause,
  Pencil,
  Play,
  Trash2,
} from 'lucide-react';
import type {
  AgentChatActions,
  AgentChatState,
  AgentPart,
  AgentPlan,
} from '../../../../packages/shared/ipc/agent-chat-contract';
import { toolNameLabel } from '../../../../packages/shared/ipc/agent-tool-activity';
import { displayPaymentApproval, paymentCostLabel } from '../../../../packages/shared/ipc/payment-approval';
import type { AgentPromptQueue } from './runtime';

export type ApprovalPart = Extract<AgentPart, { type: 'approval' }>;

export function approvalHeading(part: ApprovalPart, locale: DesktopLocale) {
  return part.kind === 'payment'
    ? displayPaymentApproval(part.payload, locale).heading
    : (part.payload.title ?? desktopMessage(locale, 'agentApproval.heading'));
}

export function AgentQueueStrip({ queue, onEdit }: { queue: AgentPromptQueue; onEdit(id: string): void }) {
  const t = useDesktopMessage();
  const [dragId, setDragId] = useState<string>();
  const [overId, setOverId] = useState<string>();
  if (queue.items.length === 0) return null;
  const clearDrag = () => {
    setDragId(undefined);
    setOverId(undefined);
  };
  return (
    <div className='openkino-agent-queue' data-testid='agent-queue-strip' data-paused={queue.paused ? 'true' : 'false'}>
      <div className='openkino-agent-queue-header'>
        <span className='openkino-agent-queue-status' data-testid='agent-queue-status'>
          {queue.paused ? t('agentQueue.paused') : t('agentQueue.count', { count: queue.items.length })}
        </span>
        <button
          type='button'
          className='openkino-agent-queue-toggle'
          data-testid='agent-queue-pause-toggle'
          aria-pressed={queue.paused}
          aria-label={t(queue.paused ? 'agentQueue.resumeQueue' : 'agentQueue.pauseQueue')}
          onClick={() => queue.setPaused(!queue.paused)}
        >
          {queue.paused ? (
            <>
              <Play aria-hidden='true' />
              {t('agentQueue.resume')}
            </>
          ) : (
            <>
              <Pause aria-hidden='true' />
              {t('agentQueue.pause')}
            </>
          )}
        </button>
      </div>
      {queue.items.map(item => (
        <div
          key={item.id}
          className='openkino-agent-queue-row'
          data-testid='agent-queued-message'
          data-queue-id={item.id}
          data-dragging={dragId === item.id || undefined}
          data-drop-target={(overId === item.id && dragId !== item.id) || undefined}
          draggable={queue.items.length > 1}
          onDragStart={event => {
            event.stopPropagation();
            setDragId(item.id);
            event.dataTransfer.effectAllowed = 'move';
            event.dataTransfer.setData('text/plain', item.id);
          }}
          onDragOver={event => {
            event.preventDefault();
            event.stopPropagation();
            event.dataTransfer.dropEffect = 'move';
            setOverId(item.id);
          }}
          onDrop={event => {
            event.preventDefault();
            event.stopPropagation();
            const sourceId = dragId ?? event.dataTransfer.getData('text/plain');
            clearDrag();
            if (sourceId && sourceId !== item.id) queue.reorder(sourceId, item.id);
          }}
          onDragEnd={event => {
            event.stopPropagation();
            clearDrag();
          }}
        >
          <GripVertical className='openkino-agent-queue-grip' aria-hidden='true' />
          <span className='openkino-agent-queue-text'>{item.text}</span>
          <button
            type='button'
            className='openkino-agent-queue-steer'
            data-testid='agent-queue-steer'
            disabled={item.queued}
            onClick={() => queue.steer(item.id)}
          >
            <CornerDownRight aria-hidden='true' />
            {t(item.queued ? 'agentQueue.waiting' : 'agentQueue.steer')}
          </button>
          <button
            type='button'
            className='openkino-agent-queue-icon'
            aria-label={t('agentQueue.edit')}
            data-testid='agent-queue-edit'
            onClick={() => onEdit(item.id)}
          >
            <Pencil aria-hidden='true' />
          </button>
          <button
            type='button'
            className='openkino-agent-queue-icon'
            aria-label={t('agentQueue.remove')}
            data-testid='agent-queue-remove'
            onClick={() => queue.remove(item.id)}
          >
            <Trash2 aria-hidden='true' />
          </button>
        </div>
      ))}
    </div>
  );
}

type Choice = {
  id: 'allow' | 'always' | 'reject' | 'adjust';
  label: string;
  approved: boolean;
  always?: boolean;
  adjust?: boolean;
};

function approvalChoices(
  part: ApprovalPart,
  copy: DesktopCopy,
  locale: DesktopLocale,
): { choices: Choice[]; initial: number } {
  const adjust: Choice = { id: 'adjust', label: copy.reviseRequest, approved: false, adjust: true };
  const reject: Choice = { id: 'reject', label: copy.reject, approved: false };
  // Enter on an unread payment card must not spend money, so payment starts on the refusal.
  if (part.kind === 'payment')
    return { choices: [{ id: 'allow', label: copy.approve, approved: true }, reject, adjust], initial: 1 };
  const allow: Choice = { id: 'allow', label: desktopMessage(locale, 'agentApproval.allowOnce'), approved: true };
  const always: Choice = {
    id: 'always',
    label: desktopMessage(locale, 'agentApproval.allowAlways'),
    approved: true,
    always: true,
  };
  return {
    choices: [
      allow,
      ...(part.payload.allowAlways ? [always] : []),
      reject,
      ...(part.payload.allowAdjust ? [adjust] : []),
    ],
    initial: 0,
  };
}

function ApprovalPrompt({ part, actions }: { part: ApprovalPart; actions: AgentChatActions }) {
  const copy = useDesktopCopy();
  const locale = useDesktopLanguage()?.locale ?? 'en';
  const t = useDesktopMessage();
  const { choices, initial } = approvalChoices(part, copy, locale);
  const [selected, setSelected] = useState(initial);
  const container = useRef<HTMLElement>(null);
  const [adjustText, setAdjustText] = useState('');
  const adjustInput = useRef<HTMLInputElement>(null);
  const deny = choices.find(choice => !choice.approved && !choice.adjust)!;
  // An adjustment needs its words; Enter on an empty one stays on the card.
  const answer = (choice: Choice) => {
    if (!choice.adjust) {
      void actions.resolveApproval(part.id, choice.approved, choice.always);
      return;
    }
    if (adjustText.trim()) void actions.resolveApproval(part.id, false, undefined, adjustText.trim());
  };
  useEffect(() => {
    if (choices[selected].adjust) adjustInput.current!.focus();
    else adjustInput.current?.blur();
  }, [selected]);

  // Text already in the composer means the user is mid-sentence; their Enter must not answer the card.
  useEffect(() => {
    const active = document.activeElement as HTMLElement | null;
    if (!active?.isContentEditable || !active.textContent) container.current!.focus();
  }, []);

  // Capture phase: PromptEditor stops keyboard events from bubbling.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || !container.current!.checkVisibility()) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        answer(deny);
        return;
      }
      const target = event.target as HTMLElement;
      if (target.isContentEditable && !container.current!.contains(target)) return;
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Enter') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.key === 'Enter') answer(choices[selected]);
      else setSelected(current => (current + (event.key === 'ArrowDown' ? 1 : choices.length - 1)) % choices.length);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  const payment = part.kind === 'payment' ? displayPaymentApproval(part.payload, locale) : undefined;
  const permission = part.kind === 'permission' ? part.payload : undefined;
  // Canvas tool cards carry no tool name (toolName ""): their title already says what is asked.
  const toolLabel =
    permission?.toolName && permission.toolName !== permission.title
      ? toolNameLabel(permission.toolName, locale)
      : undefined;
  return (
    <section
      ref={container}
      tabIndex={-1}
      className='openkino-agent-approval'
      data-part-type='approval'
      data-approval-id={part.id}
      data-kind={part.kind}
      data-state={part.state}
    >
      <div className='openkino-agent-approval-heading'>{payment?.heading ?? approvalHeading(part, locale)}</div>
      {payment && (
        <>
          {payment.items.map(item => (
            <div key={item.nodeId} className='openkino-agent-approval-item'>
              <div className='openkino-agent-approval-row'>
                <span>{item.title}</span>
                <span title={item.endpoint}>{item.model}</span>
              </div>
              <div className='openkino-agent-approval-meta'>
                {item.effect} · {item.parameters}
              </div>
            </div>
          ))}
          <div className='openkino-agent-approval-row openkino-agent-approval-cost' title={payment.note}>
            <span>{copy.totalCeiling}</span>
            <span>{paymentCostLabel(payment, locale)}</span>
          </div>
        </>
      )}
      {permission && (
        <div className='openkino-agent-approval-item'>
          {toolLabel && (
            <div className='openkino-agent-approval-row'>
              <span>{toolLabel}</span>
            </div>
          )}
          {permission.target && <div className='openkino-agent-approval-target'>{permission.target}</div>}
          {permission.description && <div className='openkino-agent-approval-meta'>{permission.description}</div>}
          {permission.reason && (
            <div className='openkino-agent-approval-meta'>
              {t('agentApproval.reason', { reason: permission.reason })}
            </div>
          )}
        </div>
      )}
      <div className='openkino-agent-approval-choices' role='group' aria-label={copy.approvalOptions}>
        {choices.map((choice, index) =>
          choice.adjust ? (
            <div
              key={choice.id}
              className='openkino-agent-approval-choice'
              data-selected={index === selected}
              onMouseEnter={() => setSelected(index)}
              onClick={() => {
                setSelected(index);
                adjustInput.current!.focus();
              }}
            >
              <span className='openkino-agent-approval-index'>{index + 1}</span>
              <input
                ref={adjustInput}
                type='text'
                className='openkino-agent-approval-adjust'
                data-testid='agent-approval-adjust'
                placeholder={choice.label}
                value={adjustText}
                onChange={event => setAdjustText(event.target.value)}
                onFocus={() => setSelected(index)}
              />
            </div>
          ) : (
            <button
              key={choice.id}
              type='button'
              className='openkino-agent-approval-choice'
              data-selected={index === selected}
              onMouseEnter={() => setSelected(index)}
              onClick={() => answer(choice)}
            >
              <span className='openkino-agent-approval-index'>{index + 1}</span>
              {choice.label}
            </button>
          ),
        )}
      </div>
      <div className='openkino-agent-approval-hint'>{copy.approvalKeys}</div>
    </section>
  );
}

/** The card the running turn is blocked on, kept next to the composer rather than in the transcript. */
export function AgentApprovalSlot({ state, actions }: { state: AgentChatState; actions: AgentChatActions }) {
  const pending = state.messages
    .flatMap(message => message.parts)
    .find((part): part is ApprovalPart => part.type === 'approval' && part.state === 'pending');
  return pending ? <ApprovalPrompt key={pending.id} part={pending} actions={actions} /> : null;
}

export function AgentPlanCard({ plan }: { plan: AgentPlan }) {
  const [expanded, setExpanded] = useState(false);
  const total = plan.entries.length;
  const inProgress = plan.entries.findIndex(entry => entry.status === 'in_progress');
  const pending = plan.entries.findIndex(entry => entry.status !== 'completed');
  const current = inProgress !== -1 ? inProgress : pending !== -1 ? pending : Math.max(0, total - 1);
  return (
    <section className='openkino-agent-plan-card' data-testid='agent-plan-card'>
      <button
        type='button'
        className='openkino-agent-plan-toggle'
        aria-expanded={expanded}
        onClick={() => setExpanded(value => !value)}
      >
        <CircleDot aria-hidden='true' />
        <strong>
          {current + 1}/{total}
        </strong>
        <span className='openkino-agent-plan-current'>{expanded ? '' : plan.entries[current]?.content}</span>
        {expanded ? <ChevronDown aria-hidden='true' /> : <ChevronRight aria-hidden='true' />}
      </button>
      {expanded && (
        <ol>
          {plan.entries.map((entry, i) => (
            <li key={i} data-state={entry.status}>
              {entry.status === 'completed' ? (
                <Check aria-hidden='true' />
              ) : entry.status === 'in_progress' ? (
                <CircleDot aria-hidden='true' />
              ) : (
                <Circle aria-hidden='true' />
              )}
              <span>{entry.content}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

export { AgentElicitationSlot } from './AgentElicitationSlot';
