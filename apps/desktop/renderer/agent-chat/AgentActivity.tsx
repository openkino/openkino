import { useDesktopCopy, useDesktopLanguage, useDesktopMessage } from '../shared-ui/desktop-language';
import { desktopCopy } from '../../../../packages/shared/i18n/desktop-copy';
import { useEffect, useState, type ComponentType } from 'react';
import {
  Brain,
  ChevronRight,
  Eye,
  Globe,
  LoaderCircle,
  PencilLine,
  Search,
  Sparkles,
  Terminal,
  Wrench,
  X,
} from 'lucide-react';
import type { AgentPart } from '../../../../packages/shared/ipc/agent-chat-contract';
import { resolveMediaUrl } from '../../../../packages/shared/media/media-url';
import {
  adaptToolPart,
  formatToolArgs,
  formatToolErrorDetail,
  formatToolResult,
  runningToolLabel,
  settledToolLabel,
  settledToolStatus,
  summarizeToolArgs,
  toolGroupSummary,
  toolIconKind,
  type ToolIconKind,
} from '../../../../packages/shared/ipc/agent-tool-activity';

export type ToolPart = Extract<AgentPart, { type: 'tool' }>;
type ThinkingPart = Extract<AgentPart, { type: 'thinking' }>;

export function formatWorkDuration(durationMs: number, copy = desktopCopy('zh-CN')) {
  const seconds = Math.round(durationMs / 1000);
  return copy.agentElapsed(seconds);
}

function useElapsed(since: number) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return Math.max(0, now - since);
}

function Elapsed({ since }: { since: number }) {
  const copy = useDesktopCopy();
  const elapsed = useElapsed(since);
  return <span className='openkino-agent-elapsed'>{elapsed >= 1000 ? formatWorkDuration(elapsed, copy) : ''}</span>;
}

export function AgentStalledLine({ since }: { since: number }) {
  const copy = useDesktopCopy();
  const minutes = Math.floor(useElapsed(since) / 60_000);
  return (
    <div className='openkino-agent-working-tip' role='status' data-testid='agent-stalled'>
      {copy.agentStalled(minutes)}
    </div>
  );
}

// Outlives the remount that comes with switching chats; a restart goes back to folded.
const expandedRows = new Set<string>();

export function useExpandedRow(rowId: string) {
  const [expanded, setExpanded] = useState(() => expandedRows.has(rowId));
  const toggle = () => {
    if (expanded) expandedRows.delete(rowId);
    else expandedRows.add(rowId);
    setExpanded(!expanded);
  };
  return [expanded, toggle] as const;
}

const WaveDots = () => (
  <span className='openkino-agent-wave' aria-hidden='true'>
    <i />
    <i />
    <i />
  </span>
);

/** Shown from the moment a send starts until the turn has something live of its own to show. */
export function AgentWorkingLine({ label, since, tip }: { label: string; since?: number; tip: string }) {
  const [mounted] = useState(Date.now);
  return (
    <div className='openkino-agent-working' aria-live='polite'>
      <div className='openkino-agent-working-line'>
        <span>{label}</span>
        <Elapsed since={since ?? mounted} />
      </div>
      <div className='openkino-agent-working-tip'>{tip}</div>
    </div>
  );
}

const HEADING = /\*\*(.+?)\*\*/g;

export function ThinkingBlock({ part, rowId, streaming }: { part: ThinkingPart; rowId: string; streaming: boolean }) {
  const copy = useDesktopCopy();
  const [expanded, toggle] = useExpandedRow(rowId);
  const [minimumVisible, setMinimumVisible] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setMinimumVisible(false), 2000);
    return () => clearTimeout(timer);
  }, [part.id]);
  const headings = [...part.text.matchAll(HEADING)].map(match => match[1]!);
  const body = part.text.replace(HEADING, '').trim();
  const duration =
    part.startedAt !== undefined && part.endedAt !== undefined && part.endedAt - part.startedAt >= 1000
      ? formatWorkDuration(part.endedAt - part.startedAt, copy)
      : undefined;
  const label = headings.at(-1) ?? (streaming ? copy.thinking : copy.reasoning);
  return (
    <section
      className='openkino-agent-activity-row'
      data-part-type='thinking'
      data-streaming={streaming || minimumVisible}
    >
      <button
        type='button'
        className='openkino-agent-activity-line'
        aria-expanded={expanded}
        disabled={!body}
        onClick={toggle}
      >
        <Brain className='openkino-agent-activity-icon' aria-hidden='true' />
        <span className='openkino-agent-activity-label'>{label}</span>
        {duration && <span className='openkino-agent-elapsed'>{duration}</span>}
        {streaming && part.startedAt !== undefined && <Elapsed since={part.startedAt} />}
        {body && <ChevronRight className='openkino-agent-chevron' data-open={expanded} aria-hidden='true' />}
      </button>
      {expanded && <div className='openkino-agent-activity-detail'>{body}</div>}
    </section>
  );
}

const ICON_BY_KIND: Record<ToolIconKind, ComponentType<{ className?: string }>> = {
  generate: Sparkles,
  command: Terminal,
  web: Globe,
  search: Search,
  edit: PencilLine,
  read: Eye,
  skill: Wrench,
  other: Wrench,
};

// The chat store keeps each tool image as a file and leaves its URL in the output.
function toolImages(output: unknown): string[] {
  if (!Array.isArray(output)) return [];
  return output.flatMap(item => {
    const block = item as { type?: string; url?: string };
    return block.type === 'image' && block.url ? [block.url] : [];
  });
}

function ToolImageStrip({ output }: { output: unknown }) {
  const t = useDesktopMessage();
  const images = toolImages(output);
  return images.length ? (
    <div className='openkino-agent-tool-images' data-testid='agent-tool-images'>
      {images.map((src, index) => (
        <img key={`${src}-${index}`} src={resolveMediaUrl(src)} alt={t('agentActivity.image')} />
      ))}
    </div>
  ) : null;
}

function ToolStatusIcon({ part, status }: { part: ToolPart; status: 'calling' | 'completed' | 'error' }) {
  const Icon = status === 'calling' ? LoaderCircle : status === 'error' ? X : ICON_BY_KIND[toolIconKind(part)];
  return (
    <span
      className='openkino-agent-tool-status'
      data-status={status === 'calling' ? 'running' : status === 'error' ? 'error' : 'done'}
    >
      <Icon aria-hidden='true' />
    </span>
  );
}

function ToolResultLine({ part, messageId }: { part: ToolPart; messageId: string }) {
  const copy = useDesktopCopy();
  const t = useDesktopMessage();
  const locale = useDesktopLanguage()?.locale ?? 'en';
  const rowId = `${messageId}:${part.id}`;
  const [expanded, toggle] = useExpandedRow(rowId);
  const [errorShown, toggleError] = useExpandedRow(`${rowId}:error`);
  const activity = adaptToolPart(part);
  const status = settledToolStatus(part);
  const running = status === 'calling';
  const label = running ? runningToolLabel(part, locale) : settledToolLabel(part, locale);
  const summary = summarizeToolArgs(activity.name, activity.args);
  const args = running ? '' : formatToolArgs(activity.name, activity.args);
  const result = running || activity.result == null ? undefined : formatToolResult(activity.result);
  const errorDetail =
    status === 'error' && activity.result != null
      ? formatToolErrorDetail(
          activity.result,
          /^(?:mcp\.openkino_desktop\.|mcp__openkino_desktop__|openkino_desktop\.)/.test(part.name)
            ? locale
            : undefined,
        )
      : null;
  const canExpand = !running && (args !== '' || result !== undefined);
  const duration =
    part.startedAt !== undefined && part.endedAt !== undefined && part.endedAt - part.startedAt >= 1000
      ? formatWorkDuration(part.endedAt - part.startedAt, copy)
      : undefined;
  return (
    <div className='openkino-agent-activity-row' data-tool-row={part.id}>
      <button
        type='button'
        className='openkino-agent-activity-line'
        aria-expanded={expanded}
        disabled={!canExpand}
        onClick={toggle}
      >
        <ToolStatusIcon part={part} status={status} />
        <span
          className='openkino-agent-activity-label'
          data-fill='true'
          title={summary ? `${activity.name} · ${summary}` : activity.name}
        >
          {label}
        </span>
        {status === 'error' && <span className='openkino-agent-activity-failed'>{t('agentActivity.failed')}</span>}
        {running && part.startedAt !== undefined && <Elapsed since={part.startedAt} />}
        {canExpand && (
          <ChevronRight
            className='openkino-agent-chevron'
            data-open={expanded}
            data-hover-only='true'
            aria-hidden='true'
          />
        )}
      </button>
      {status === 'error' && errorDetail && (
        <>
          <button
            type='button'
            className='openkino-agent-error-toggle'
            aria-expanded={errorShown}
            onClick={toggleError}
          >
            <ChevronRight className='openkino-agent-chevron' data-open={errorShown} aria-hidden='true' />
            {t(errorShown ? 'agentActivity.errorHide' : 'agentActivity.errorShow')}
          </button>
          {errorShown && (
            <pre className='openkino-agent-activity-detail' data-error='true' data-testid='agent-tool-error'>
              {errorDetail}
            </pre>
          )}
        </>
      )}
      {expanded && canExpand && (
        <div className='openkino-agent-activity-detail' data-testid='agent-tool-detail'>
          <div className='openkino-agent-tool-meta' data-testid='agent-tool-name'>
            {[activity.name, duration].filter(Boolean).join(' · ')}
          </div>
          {args !== '' && <pre className='openkino-agent-tool-args'>{args}</pre>}
          {result?.type === 'empty' && <span className='openkino-agent-tool-empty'>{t('agentMessage.completed')}</span>}
          {result && result.type !== 'empty' && (
            <pre className='openkino-agent-tool-result' data-result-type={result.type}>
              {result.content}
            </pre>
          )}
        </div>
      )}
      <ToolImageStrip output={part.output} />
    </div>
  );
}

/**
 * One line per run of tools and thoughts (reference ToolGroupLine): the live tool or thought heading while the
 * turn runs, the group summary afterwards; expanded, the tools and thoughts in order.
 */
export function ToolGroup({
  items,
  messageId,
  running: turnRunning,
}: {
  items: Array<ToolPart | ThinkingPart>;
  messageId: string;
  running: boolean;
}) {
  const copy = useDesktopCopy();
  const t = useDesktopMessage();
  const locale = useDesktopLanguage()?.locale ?? 'en';
  const tools = items.filter((item): item is ToolPart => item.type === 'tool');
  const [expanded, toggle] = useExpandedRow(`${messageId}:group:${tools[0]!.id}`);
  const last = tools.at(-1)!;
  const common = {
    'data-testid': 'agent-tool-card',
    'data-part-type': 'tool',
    'data-tool-name': tools.map(tool => adaptToolPart(tool).name).join(' '),
    'data-tool-status': last.status,
  } as const;
  if (items.length === 1)
    return (
      <section className='openkino-agent-tool-group' {...common}>
        <ToolResultLine part={last} messageId={messageId} />
      </section>
    );
  // Like findRunningItem: the latest unfinished tool or thought of a live turn.
  const liveItem = turnRunning
    ? [...items]
        .reverse()
        .find(item => (item.type === 'tool' ? settledToolStatus(item) === 'calling' : item.endedAt === undefined))
    : undefined;
  const failed = tools.filter(tool => settledToolStatus(tool) === 'error').length;
  const liveHeading =
    liveItem?.type === 'thinking'
      ? ([...liveItem.text.matchAll(HEADING)].map(match => match[1]!).at(-1) ?? copy.thinking)
      : undefined;
  return (
    <section className='openkino-agent-tool-group' {...common}>
      <button type='button' className='openkino-agent-activity-line' aria-expanded={expanded} onClick={toggle}>
        {liveItem?.type === 'thinking' ? (
          <span className='openkino-agent-tool-status' data-status='running'>
            <LoaderCircle aria-hidden='true' />
          </span>
        ) : (
          <ToolStatusIcon part={liveItem ?? last} status={settledToolStatus(liveItem ?? last)} />
        )}
        <span className='openkino-agent-activity-label'>
          {liveItem === undefined
            ? toolGroupSummary(tools, locale)
            : (liveHeading ?? runningToolLabel(liveItem as ToolPart, locale))}
        </span>
        {liveItem?.startedAt !== undefined && <Elapsed since={liveItem.startedAt} />}
        {failed > 0 && (
          <span className='openkino-agent-activity-failed'>{t('agentActivity.failures', { count: failed })}</span>
        )}
        <ChevronRight className='openkino-agent-chevron' data-open={expanded} aria-hidden='true' />
      </button>
      {expanded && (
        <div className='openkino-agent-tool-group-items'>
          {items.map((item, index) =>
            item.type === 'tool' ? (
              <ToolResultLine key={item.id} part={item} messageId={messageId} />
            ) : (
              <ThinkingBlock
                key={item.id ?? `thinking-${index}`}
                part={item}
                rowId={`${messageId}:group:${tools[0]!.id}:thinking:${index}`}
                streaming={item === liveItem}
              />
            ),
          )}
        </div>
      )}
    </section>
  );
}

/** Tool calls that run a subagent: Claude's Agent (Task in older versions). */
export const SUBAGENT_TOOLS = new Set(['Agent', 'Task']);

function subagentName(part: ToolPart) {
  const input = (part.input ?? {}) as { description?: unknown; subagent_type?: unknown };
  return typeof input.description === 'string' && input.description
    ? input.description
    : typeof input.subagent_type === 'string'
      ? input.subagent_type
      : part.name;
}

/** Like a terminal's subagent line: name, the step it is on while it runs, how long; expanded, its steps and its report. */
function SubagentRow({
  part,
  children,
  messageId,
  turnRunning,
}: {
  part: ToolPart;
  children: readonly AgentPart[];
  messageId: string;
  turnRunning: boolean;
}) {
  const t = useDesktopMessage();
  const copy = useDesktopCopy();
  const locale = useDesktopLanguage()?.locale ?? 'en';
  const [expanded, toggle] = useExpandedRow(`${messageId}:subagent:${part.id}`);
  const status = settledToolStatus(part);
  const running = status === 'calling' && turnRunning;
  const steps = children.filter((child): child is ToolPart => child.type === 'tool');
  const current = running
    ? ([...steps].reverse().find(step => settledToolStatus(step) === 'calling') ?? steps.at(-1))
    : undefined;
  const report = status === 'calling' || part.output == null ? undefined : formatToolResult(adaptToolPart(part).result);
  const duration =
    part.startedAt !== undefined && part.endedAt !== undefined && part.endedAt - part.startedAt >= 1000
      ? formatWorkDuration(part.endedAt - part.startedAt, copy)
      : undefined;
  return (
    <div className='openkino-agent-activity-row' data-subagent-row={part.id}>
      <button type='button' className='openkino-agent-activity-line' aria-expanded={expanded} onClick={toggle}>
        <ToolStatusIcon part={part} status={status} />
        <span className='openkino-agent-activity-label' data-fill='true' title={subagentName(part)}>
          {subagentName(part)}
        </span>
        {current && (
          <span className='openkino-agent-subagent-step'>
            {settledToolStatus(current) === 'calling'
              ? runningToolLabel(current, locale)
              : settledToolLabel(current, locale)}
          </span>
        )}
        {!running && steps.length > 0 && (
          <span className='openkino-agent-subagent-step'>
            {toolGroupSummary(steps, locale)}
            {duration ? ` · ${duration}` : ''}
          </span>
        )}
        {status === 'error' && <span className='openkino-agent-activity-failed'>{t('agentActivity.failed')}</span>}
        {running && part.startedAt !== undefined && <Elapsed since={part.startedAt} />}
        <ChevronRight className='openkino-agent-chevron' data-open={expanded} aria-hidden='true' />
      </button>
      {expanded && (
        <div className='openkino-agent-tool-group-items'>
          {children.map((child, index) =>
            child.type === 'tool' ? (
              <ToolResultLine key={child.id} part={child} messageId={messageId} />
            ) : child.type === 'thinking' ? (
              <ThinkingBlock
                key={child.id ?? index}
                part={child}
                rowId={`${messageId}:subagent:${part.id}:${index}`}
                streaming={running && child.endedAt === undefined}
              />
            ) : child.type === 'text' ? (
              <pre key={child.id ?? index} className='openkino-agent-activity-detail'>
                {child.text}
              </pre>
            ) : null,
          )}
          {report && report.type !== 'empty' && (
            <div className='openkino-agent-activity-detail' data-testid='agent-subagent-report'>
              <div className='openkino-agent-tool-meta'>{t('agentActivity.subagentReport')}</div>
              <pre className='openkino-agent-tool-result'>{report.content}</pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** A run of subagent calls, kept apart from the main conversation's tools: one line each, their own steps folded inside. */
export function SubagentGroup({
  calls,
  childrenOf,
  messageId,
  running,
}: {
  calls: ToolPart[];
  childrenOf: ReadonlyMap<string, AgentPart[]>;
  messageId: string;
  running: boolean;
}) {
  const t = useDesktopMessage();
  return (
    <section className='openkino-agent-tool-group openkino-agent-subagents' data-testid='agent-subagents'>
      {calls.length > 1 && (
        <div className='openkino-agent-subagents-title'>
          {t('agentActivity.parallelTasks', { count: calls.length })}
        </div>
      )}
      {calls.map(call => (
        <SubagentRow
          key={call.id}
          part={call}
          children={childrenOf.get(call.id) ?? []}
          messageId={messageId}
          turnRunning={running}
        />
      ))}
    </section>
  );
}
