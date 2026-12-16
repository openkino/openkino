import { useRef, useState } from 'react';
import type { CanvasNode } from '../../../../packages/shared/ipc/types';
import type { DesktopMessage } from '../../../../packages/shared/i18n/desktop-i18n';
import { TEXT_FONT_SIZES, TEXT_THEMES, textAppearance } from '../../../../packages/shared/media/text-appearance';
import { NoteWriteError, assertNoteWritable } from '../../../../packages/shared/domain/sticky-notes';
import type { Dispatch } from '../App';
import { useDesktopMessage } from '../shared-ui/desktop-language';

export function TextAppearanceControls({
  node,
  projectId,
  dispatch,
}: {
  node: CanvasNode;
  projectId: string;
  dispatch: Dispatch;
}) {
  const t = useDesktopMessage();
  const [open, setOpen] = useState(false),
    [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: DesktopMessage['id'] } | { detail: string }>();
  const pending = useRef(false);
  const appearance = textAppearance(node);

  async function update(patch: Partial<NonNullable<CanvasNode['textAppearance']>>) {
    if (pending.current || node.locked) return;
    pending.current = true;
    setBusy(true);
    setError(undefined);
    try {
      const project = await window.studio.loadProject();
      if (project.id !== projectId) {
        setError({ message: 'textDocument.appearanceProjectChanged' });
        return;
      }
      const live = assertNoteWritable(project, node.id);
      const next = { ...textAppearance(live), ...patch };
      const saved = await dispatch(
        { type: 'patch_node', id: node.id, patch: { textAppearance: next } },
        { projectId, revision: project.revision },
      );
      const result = saved?.nodes.find(item => item.id === node.id)?.textAppearance;
      if (saved?.id !== projectId || result?.theme !== next.theme || result?.fontSize !== next.fontSize)
        setError({ message: 'textDocument.appearanceSaveFailed' });
    } catch (error) {
      setError(
        error instanceof NoteWriteError
          ? { message: error.id }
          : { detail: error instanceof Error ? error.message : String(error) },
      );
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return (
    <div
      className='text-appearance-control'
      onPointerDown={event => event.stopPropagation()}
      onKeyDown={event => {
        event.stopPropagation();
        if (event.key === 'Escape') setOpen(false);
      }}
    >
      <button
        type='button'
        aria-label={t('textDocument.appearanceLabel')}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {t('textDocument.appearance')}
      </button>
      {open && (
        <div className='text-appearance-popover' role='group' aria-label={t('textDocument.appearanceGroup')}>
          <p>{t('textDocument.background')}</p>
          <div className='text-theme-options'>
            {(Object.keys(TEXT_THEMES) as (keyof typeof TEXT_THEMES)[]).map(theme => {
              const label = t(`textDocument.theme.${theme}`);
              return (
                <button
                  key={theme}
                  type='button'
                  aria-label={t('textDocument.themeLabel', { theme: label })}
                  aria-pressed={appearance.theme === theme}
                  disabled={busy || node.locked}
                  onClick={() => void update({ theme })}
                >
                  <i style={{ background: TEXT_THEMES[theme].background }} />
                  {label}
                </button>
              );
            })}
          </div>
          <p>{t('textDocument.readingSize')}</p>
          <div className='text-size-options'>
            {Object.entries(TEXT_FONT_SIZES).map(([fontSize, size]) => (
              <button
                key={fontSize}
                type='button'
                aria-label={t('textDocument.readingSizeLabel', { size })}
                aria-pressed={appearance.fontSize === fontSize}
                disabled={busy || node.locked}
                onClick={() => void update({ fontSize: fontSize as keyof typeof TEXT_FONT_SIZES })}
              >
                {size}px
              </button>
            ))}
          </div>
          {error && <p role='alert'>{'message' in error ? t(error.message) : error.detail}</p>}
        </div>
      )}
    </div>
  );
}
