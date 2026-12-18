import { useDesktopMessage } from '../shared-ui/desktop-language';
import { useEffect, useRef, useState } from 'react';
import { ArrowUp, FolderPlus, ImagePlus, MousePointerClick, Scissors, Video, X } from 'lucide-react';
import openkinoMark from '../../../../assets/brand/openkino-mark.svg';

/** LibTV-style empty canvas: "double-click to create", four start cards, and a one-line prompt that hands a task to the Agent. */
export function EmptyCanvasGuide({
  onCreate,
  onImport,
  onAgentTask,
  onCreateEdit,
}: {
  onCreate: (kind: 'image' | 'video') => Promise<unknown>;
  onImport: () => Promise<unknown>;
  onAgentTask?: (text: string) => void;
  onCreateEdit?: () => void;
}) {
  const t = useDesktopMessage();
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState('');
  const run = async (operation: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    try {
      await operation();
    } finally {
      setBusy(false);
    }
  };
  // An empty prompt sends its placeholder, the suggested task.
  const send = () => onAgentTask!(text.trim() || t('canvasEmpty.prompt'));
  return (
    <div
      className='empty-canvas'
      onPointerDown={event => event.stopPropagation()}
      onDoubleClick={event => event.stopPropagation()}
    >
      <div className='empty-canvas-hint'>
        {t('canvasEmpty.doubleClick')}
        <MousePointerClick size={18} />
        {t('canvasEmpty.create')}
      </div>
      <div className='empty-canvas-tasks'>
        <button type='button' disabled={busy} onClick={() => void run(onImport)}>
          <FolderPlus size={20} />
          {t('canvasEmpty.import')}
        </button>
        <button type='button' disabled={busy} onClick={() => void run(() => onCreate('image'))}>
          <ImagePlus size={20} />
          {t('canvasEmpty.image')}
        </button>
        <button type='button' disabled={busy} onClick={() => void run(() => onCreate('video'))}>
          <Video size={20} />
          {t('canvasEmpty.video')}
        </button>
        {onCreateEdit && (
          <button type='button' disabled={busy} onClick={onCreateEdit}>
            <Scissors size={20} />
            {t('canvasEmpty.edit')}
          </button>
        )}
      </div>
      {onAgentTask && (
        <form
          className='empty-canvas-prompt'
          onSubmit={event => {
            event.preventDefault();
            send();
          }}
        >
          <span className='empty-canvas-orb' aria-hidden='true'>
            <img src={openkinoMark} alt='' />
          </span>
          <input
            value={text}
            placeholder={t('canvasEmpty.prompt')}
            aria-label={t('canvasEmpty.send')}
            onChange={event => setText(event.target.value)}
          />
          <button type='submit' aria-label={t('canvasEmpty.send')}>
            <ArrowUp size={16} />
          </button>
        </form>
      )}
    </div>
  );
}
export function EmptyCanvasSuggestion({ onTask }: { onTask: (text: string) => void }) {
  const t = useDesktopMessage();
  const [dismissed, setDismissed] = useState(false);
  const [claimed, setClaimed] = useState(false);
  const claim = useRef<Promise<boolean> | undefined>(undefined);
  useEffect(() => {
    let active = true;
    // Reuse the same claim during StrictMode's effect replay. Native persistence
    // completes before the bubble is shown; dismiss needs no second write.
    claim.current ??= window.studio.claimEmptyCanvasSuggestion?.() ?? Promise.resolve(false);
    void claim.current
      .then(value => {
        if (active) setClaimed(value);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);
  if (dismissed || !claimed) return null;
  return (
    <div
      data-canvas-overlay='ignore'
      className='empty-agent-suggestion canvas-overlay'
      onPointerDown={event => event.stopPropagation()}
      onDoubleClick={event => event.stopPropagation()}
    >
      <button
        onClick={() => {
          setDismissed(true);
          onTask(t('canvasUi.agentSuggestionPrompt'));
        }}
      >
        {t('canvasUi.agentSuggestion')}
      </button>
      <button aria-label={t('canvasUi.dismissAgentSuggestion')} onClick={() => setDismissed(true)}>
        <X size={13} />
      </button>
    </div>
  );
}
