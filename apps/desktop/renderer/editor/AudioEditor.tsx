import { useDesktopMessage } from '../shared-ui/desktop-language';
import type { DesktopMessage } from '../../../../packages/shared/i18n/desktop-i18n';
import { resolveMediaUrl } from '../../../../packages/shared/media/media-url';
import { useEffect, useRef, useState } from 'react';
import { LoaderCircle } from 'lucide-react';
import { derivedMediaCommand, validAudioTrim } from '../../../../packages/shared/media/media-edits';
import type { CanvasNode, Project } from '../../../../packages/shared/ipc/types';
import type { Dispatch } from '../App';
import { registerProjectDraft } from '../canvas/draft-registry';
import { Modal, uid } from '../canvas/ui';
import './audio-editor.css';

export function AudioEditor({
  project,
  node,
  onClose,
  dispatch,
  notify,
}: {
  project: Project;
  node: CanvasNode;
  onClose: () => void;
  dispatch: Dispatch;
  notify: (message: DesktopMessage) => void;
}) {
  const t = useDesktopMessage();
  const [source] = useState(() => ({ projectId: project.id, nodeId: node.id, assetId: node.assetId! }));
  const [asset] = useState(() => project.assets[source.assetId]);
  const [duration, setDuration] = useState(asset?.duration ?? 0);
  const [start, setStart] = useState('0'),
    [end, setEnd] = useState(String(duration));
  const range = { in: start.trim() ? Number(start) : NaN, out: end.trim() ? Number(end) : NaN };
  const valid = validAudioTrim(range, duration);
  const [playing, setPlaying] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const audioRef = useRef<HTMLAudioElement>(null),
    dialogRef = useRef<HTMLElement>(null);
  const pending = useRef(false),
    alive = useRef(true),
    currentRange = useRef(range);
  currentRange.current = range;
  useEffect(() => {
    alive.current = true;
    const previous = document.activeElement,
      audio = audioRef.current;
    dialogRef.current?.focus();
    return () => {
      alive.current = false;
      if (audio) {
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
      }
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);
  const stopAtBoundary = () => {
    const audio = audioRef.current,
      selected = currentRange.current;
    if (
      audio &&
      (!validAudioTrim(selected, duration) || audio.currentTime >= selected.out || audio.currentTime < selected.in)
    ) {
      audio.pause();
      if (Number.isFinite(selected.out) && audio.currentTime >= selected.out) audio.currentTime = selected.out;
      setPlaying(false);
    }
  };
  useEffect(() => {
    if (!playing) return;
    let frame: number;
    const tick = () => {
      stopAtBoundary();
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, duration]);
  const play = async () => {
    const audio = audioRef.current;
    if (!audio || pending.current || !valid) return;
    if (!audio.paused) {
      audio.pause();
      setPlaying(false);
      return;
    }
    audio.currentTime = range.in;
    try {
      await audio.play();
      if (alive.current) setPlaying(true);
    } catch {
      if (alive.current) setError(t('mediaTrim.audioPlayback'));
    }
  };
  const finish = async () => {
    if (pending.current || !asset || !valid) return;
    pending.current = true;
    const release = registerProjectDraft(source.projectId, 'audio-editor-apply:' + uid(), async () => false);
    setBusy(true);
    setError('');
    audioRef.current?.pause();
    setPlaying(false);
    try {
      const result = await window.studio.trimAudio({ assetId: source.assetId, projectId: source.projectId, ...range });
      const fresh = await window.studio.loadProject();
      if (!alive.current) {
        notify({ id: 'mediaTrim.audioUnattached' });
        return;
      }
      const command = derivedMediaCommand(
        fresh,
        source,
        result,
        t('mediaTrim.clipName', { start: range.in, end: range.out }),
      );
      const saved = await dispatch(command, { projectId: fresh.id, revision: fresh.revision });
      if (!saved) throw new Error(t('mediaTrim.audioSourceChanged'));
      notify({ id: 'mediaTrim.audioSaved' });
      if (alive.current) onClose();
    } catch (cause) {
      if (alive.current) setError(String(cause).replace(/^Error: /, ''));
    } finally {
      release();
      pending.current = false;
      if (alive.current) setBusy(false);
    }
  };
  if (!asset || asset.kind !== 'audio') return null;
  return (
    <Modal
      title={t('mediaTrim.audioTitle')}
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <section
        className='audio-editor'
        ref={dialogRef}
        tabIndex={-1}
        onPointerDown={event => event.stopPropagation()}
        onWheel={event => event.stopPropagation()}
        onKeyDown={event => {
          event.stopPropagation();
          if (event.key === 'Escape' && !pending.current) onClose();
          if (event.key === 'Tab') {
            const controls = [
              ...event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled)'),
            ];
            const first = controls[0],
              last = controls.at(-1);
            if (!first) {
              event.preventDefault();
              return;
            }
            if (
              event.shiftKey &&
              (document.activeElement === first || document.activeElement === event.currentTarget)
            ) {
              event.preventDefault();
              last?.focus();
            } else if (
              !event.shiftKey &&
              (document.activeElement === last || document.activeElement === event.currentTarget)
            ) {
              event.preventDefault();
              first.focus();
            }
          }
        }}
      >
        <button
          type='button'
          className='audio-editor-close'
          aria-label={t('mediaTrim.closeAudio')}
          disabled={busy}
          onClick={onClose}
        />
        <p
          className='audio-editor-source'
          title={t('mediaTrim.audioDuration', { name: node.title, duration: duration.toFixed(3) })}
        >
          {node.title}
        </p>
        <audio
          ref={audioRef}
          src={resolveMediaUrl(asset.url)}
          preload='metadata'
          onTimeUpdate={stopAtBoundary}
          onPause={() => setPlaying(false)}
          onEnded={() => setPlaying(false)}
          onError={() => setError(t('mediaTrim.audioPlayback'))}
          onLoadedMetadata={event => {
            const actual = event.currentTarget.duration;
            if (Number.isFinite(actual) && actual > 0 && actual < duration) {
              setDuration(actual);
              setEnd(value => (Number(value) > actual ? String(actual) : value));
            }
          }}
        />
        <div className='audio-editor-selection' aria-label={t('mediaTrim.audioSelection')}>
          {valid && (
            <span
              style={{
                left: `${(range.in / duration) * 100}%`,
                width: `${((range.out - range.in) / duration) * 100}%`,
              }}
            />
          )}
        </div>
        <div className='audio-editor-boundaries'>
          <label>
            {t('mediaTrim.audioStartLabel')}
            <input
              aria-label={t('mediaTrim.audioStart')}
              type='number'
              step='0.001'
              min='0'
              max={duration}
              value={start}
              disabled={busy}
              onChange={event => {
                audioRef.current?.pause();
                setStart(event.target.value);
              }}
            />
          </label>
          <label>
            {t('mediaTrim.audioEndLabel')}
            <input
              aria-label={t('mediaTrim.audioEnd')}
              type='number'
              step='0.001'
              min='0'
              max={duration}
              value={end}
              disabled={busy}
              onChange={event => {
                audioRef.current?.pause();
                setEnd(event.target.value);
              }}
            />
          </label>
        </div>
        {!valid && <p className='audio-editor-hint'>{t('mediaTrim.audioRangeHelp')}</p>}
        {error && <p role='alert'>{error}</p>}
        <footer>
          <button className='audio-editor-secondary' disabled={!valid || busy} onClick={() => void play()}>
            {playing ? t('mediaTrim.pausePreview') : t('mediaTrim.playRange')}
          </button>
          <button
            className='audio-editor-primary'
            title={valid ? t('mediaTrim.saveWav', { duration: (range.out - range.in).toFixed(3) }) : undefined}
            disabled={!valid || busy}
            onClick={() => void finish()}
          >
            {busy ? (
              <>
                <LoaderCircle size={16} className='spin' />
                {t('mediaTrim.audioWorking')}
              </>
            ) : (
              t('mediaTrim.saveAudio')
            )}
          </button>
        </footer>
      </section>
    </Modal>
  );
}
