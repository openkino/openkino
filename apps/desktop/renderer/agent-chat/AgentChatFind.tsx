import {
  createContext,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { ChevronDown, ChevronUp, Search, X } from 'lucide-react';
import { useDesktopMessage } from '../shared-ui/desktop-language';

export const AgentFindQueryContext = createContext('');

const MATCH_CLASS = 'openkino-agent-find-match';

function splitByMatches(text: string, query: string) {
  const lower = text.toLowerCase();
  const needle = query.toLowerCase();
  const pieces: { text: string; match: boolean }[] = [];
  let from = 0;
  for (let index = lower.indexOf(needle); index >= 0; index = lower.indexOf(needle, from)) {
    if (index > from) pieces.push({ text: text.slice(from, index), match: false });
    pieces.push({ text: text.slice(index, index + query.length), match: true });
    from = index + query.length;
  }
  if (from < text.length) pieces.push({ text: text.slice(from), match: false });
  return pieces;
}

export function highlightFindText(text: string, query: string): ReactNode {
  if (!query) return text;
  return splitByMatches(text, query).map((piece, index) =>
    piece.match ? (
      <mark key={index} className={MATCH_CLASS} data-testid='agent-find-match'>
        {piece.text}
      </mark>
    ) : (
      piece.text
    ),
  );
}

type HastNode = {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
};

function highlightHast(node: HastNode, query: string) {
  if (!node.children) return;
  node.children = node.children.flatMap((child): HastNode[] => {
    if (child.type !== 'text') {
      highlightHast(child, query);
      return [child];
    }
    return splitByMatches(child.value!, query).map(piece =>
      piece.match
        ? {
            type: 'element',
            tagName: 'mark',
            properties: { className: MATCH_CLASS, 'data-testid': 'agent-find-match' },
            children: [{ type: 'text', value: piece.text }],
          }
        : { type: 'text', value: piece.text },
    );
  });
}

export function rehypeFindHighlight(query: string) {
  return (tree: HastNode) => highlightHast(tree, query);
}

// Text inside a folded turn stays mounted but out of sight, so it is not a match the reader can reach.
const reachableMarks = (viewport: HTMLElement) =>
  [...viewport.querySelectorAll<HTMLElement>(`mark.${MATCH_CLASS}`)].filter(mark => !mark.closest('[hidden]'));

function markActive(marks: readonly HTMLElement[], activeIndex: number) {
  marks.forEach((mark, index) => {
    if (index === activeIndex) mark.setAttribute('data-active', 'true');
    else mark.removeAttribute('data-active');
  });
}

export function useAgentChatFind({
  frameRef,
  viewportRef,
  onRevealMatch,
}: {
  frameRef: RefObject<HTMLDivElement | null>;
  viewportRef: RefObject<HTMLDivElement | null>;
  onRevealMatch: (mark: HTMLElement) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [matchCount, setMatchCount] = useState(0);
  const [activeIndex, setActiveIndex] = useState(0);
  // Bumped when the transcript's DOM changes: streaming text, a fold opening, a turn folding away.
  const [revision, setRevision] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const previousQueryRef = useRef('');
  const activeQuery = open ? query : '';

  const close = useCallback(() => {
    const panel = frameRef.current!.closest<HTMLElement>('.openkino-agent-chat')!;
    const previous = previousFocusRef.current;
    previousFocusRef.current = null;
    setOpen(false);
    setQuery('');
    if (previous?.isConnected && panel.contains(previous)) previous.focus({ preventScroll: true });
    else panel.querySelector<HTMLElement>('[data-testid="agent-input"]')!.focus({ preventScroll: true });
  }, [frameRef]);

  // Registered once, so it runs before the approval card's per-render window listener,
  // which would otherwise take an Enter or Esc typed in the find bar as its answer.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || !frameRef.current!.closest('.openkino-agent-chat')!.contains(event.target as Node))
        return;
      const { open, matchCount, step, close } = latest.current;
      if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'f') {
        // The canvas listens for the same key on window to open its own search.
        event.preventDefault();
        event.stopImmediatePropagation();
        if (inputRef.current) {
          inputRef.current.focus();
          inputRef.current.select();
          return;
        }
        previousFocusRef.current = document.activeElement as HTMLElement;
        setOpen(true);
        return;
      }
      if (open && event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        close();
        return;
      }
      if (event.target !== inputRef.current || !['Enter', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
      event.stopImmediatePropagation();
      if (event.key !== 'Enter') return;
      event.preventDefault();
      if (matchCount > 0) step(event.shiftKey ? -1 : 1);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [frameRef]);

  useEffect(() => {
    if (!activeQuery) return;
    const observer = new MutationObserver(() => setRevision(value => value + 1));
    observer.observe(viewportRef.current!, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['hidden'],
    });
    return () => observer.disconnect();
  }, [activeQuery, viewportRef]);

  useLayoutEffect(() => {
    const marks = activeQuery ? reachableMarks(viewportRef.current!) : [];
    const queryChanged = previousQueryRef.current !== activeQuery;
    previousQueryRef.current = activeQuery;
    const nextIndex = queryChanged ? 0 : Math.max(0, Math.min(activeIndex, marks.length - 1));
    setMatchCount(marks.length);
    setActiveIndex(nextIndex);
    markActive(marks, nextIndex);
    if (queryChanged && marks.length) onRevealMatch(marks[nextIndex]!);
  }, [activeIndex, activeQuery, onRevealMatch, revision, viewportRef]);

  const step = useCallback(
    (direction: 1 | -1) => {
      const marks = reachableMarks(viewportRef.current!);
      const nextIndex = (activeIndex + direction + marks.length) % marks.length;
      markActive(marks, nextIndex);
      setActiveIndex(nextIndex);
      onRevealMatch(marks[nextIndex]!);
    },
    [activeIndex, onRevealMatch, viewportRef],
  );

  const latest = useRef({ open, matchCount, step, close });
  latest.current = { open, matchCount, step, close };

  return { open, query, activeQuery, matchCount, activeIndex, inputRef, setQuery, step, close };
}

export function AgentChatFindBar({
  query,
  matchCount,
  activeIndex,
  inputRef,
  onQueryChange,
  onStep,
  onClose,
}: {
  query: string;
  matchCount: number;
  activeIndex: number;
  inputRef: RefObject<HTMLInputElement | null>;
  onQueryChange: (query: string) => void;
  onStep: (direction: 1 | -1) => void;
  onClose: () => void;
}) {
  const t = useDesktopMessage();
  useEffect(() => inputRef.current!.focus(), [inputRef]);

  return (
    <div
      className='openkino-agent-find-bar'
      role='search'
      aria-label={t('agentFind.title')}
      data-testid='agent-find-bar'
      onMouseDown={event => {
        // A click on the bar's padding must not drop focus out of the panel, or Esc stops closing it.
        if ((event.target as Element).closest('button, input')) return;
        event.preventDefault();
        inputRef.current!.focus();
      }}
    >
      <Search className='openkino-agent-find-icon' aria-hidden='true' />
      <input
        ref={inputRef}
        type='text'
        className='openkino-agent-find-input'
        data-testid='agent-find-input'
        value={query}
        placeholder={t('agentFind.query')}
        aria-label={t('agentFind.query')}
        onChange={event => onQueryChange(event.target.value)}
      />
      <span className='openkino-agent-find-count' data-testid='agent-find-count' aria-live='polite'>
        {t('agentFind.count', { index: matchCount ? activeIndex + 1 : 0, count: matchCount })}
      </span>
      <span className='openkino-agent-find-divider' aria-hidden='true' />
      <button
        type='button'
        className='openkino-agent-icon-btn'
        data-testid='agent-find-prev'
        aria-label={t('agentFind.previous')}
        title={t('agentFind.previousShortcut')}
        disabled={matchCount === 0}
        onClick={() => onStep(-1)}
      >
        <ChevronUp aria-hidden='true' />
      </button>
      <button
        type='button'
        className='openkino-agent-icon-btn'
        data-testid='agent-find-next'
        aria-label={t('agentFind.next')}
        title={t('agentFind.nextShortcut')}
        disabled={matchCount === 0}
        onClick={() => onStep(1)}
      >
        <ChevronDown aria-hidden='true' />
      </button>
      <button
        type='button'
        className='openkino-agent-icon-btn'
        data-testid='agent-find-close'
        aria-label={t('agentFind.close')}
        title={t('agentFind.closeShortcut')}
        onClick={onClose}
      >
        <X aria-hidden='true' />
      </button>
    </div>
  );
}
