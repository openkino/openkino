import { useState } from 'react';
import type { CanvasNode } from '../../../../packages/shared/ipc/types';
import type { DesktopMessage } from '../../../../packages/shared/i18n/desktop-i18n';
import {
  NOTE_COLORS,
  NoteWriteError,
  assertNoteWritable,
  type NoteColor,
} from '../../../../packages/shared/domain/sticky-notes';
import { DOCUMENT_TEXT_WIDTH } from '../../../../packages/shared/media/text-layout';
import type { Dispatch } from '../App';
import { useDesktopMessage } from '../shared-ui/desktop-language';
import { flushProjectDrafts } from './draft-registry';
import { TextAppearanceControls } from './TextAppearanceControls';

export function StickyNoteControls({
  node,
  projectId,
  dispatch,
}: {
  node: CanvasNode;
  projectId: string;
  dispatch: Dispatch;
}) {
  const t = useDesktopMessage();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | DesktopMessage>();
  const sticky = node.textStyle === 'sticky';
  const disabled = busy || node.locked;

  async function update(patch: Partial<CanvasNode>) {
    if (disabled) return;
    setBusy(true);
    setError(undefined);
    try {
      if (patch.textStyle && !(await flushProjectDrafts(projectId)))
        return setError({ id: 'textGuidance.draftConflict' });
      const project = await window.studio.loadProject();
      if (project.id !== projectId) return setError({ id: 'textDocument.appearanceProjectChanged' });
      assertNoteWritable(project, node.id);
      if (!(await dispatch({ type: 'patch_node', id: node.id, patch }, { projectId, revision: project.revision }))) {
        setError({ id: 'stickyNote.saveFailed' });
      }
    } catch (cause) {
      setError(
        cause instanceof NoteWriteError ? { id: cause.id } : cause instanceof Error ? cause.message : String(cause),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className='sticky-controls'
      onPointerDown={event => event.stopPropagation()}
      onDoubleClick={event => event.stopPropagation()}
      onKeyDown={event => event.stopPropagation()}
    >
      {!sticky && (
        <span className='text-format-indicator'>
          {node.textFormat === 'markdown' ? 'Markdown' : t('textDocument.plainText')}
        </span>
      )}
      {!sticky && (
        <button disabled={disabled} onClick={() => void update({ collapsed: !node.collapsed })}>
          {t(node.collapsed ? 'stickyNote.expand' : 'desktop.collapse')}
        </button>
      )}
      <button
        disabled={disabled}
        onClick={() =>
          void update(
            sticky ? { textStyle: 'document', width: DOCUMENT_TEXT_WIDTH } : { textStyle: 'sticky', width: 240 },
          )
        }
      >
        {t(sticky ? 'stickyNote.toDocument' : 'stickyNote.toNote')}
      </button>
      {!sticky && <TextAppearanceControls node={node} projectId={projectId} dispatch={dispatch} />}
      {sticky &&
        (Object.keys(NOTE_COLORS) as NoteColor[]).map(color => (
          <button
            key={color}
            className='note-swatch'
            style={{ background: NOTE_COLORS[color] }}
            aria-label={t('stickyNote.color', { name: t(`stickyNote.color.${color}`) })}
            aria-pressed={(node.noteColor ?? 'yellow') === color}
            disabled={disabled}
            onClick={() => void update({ noteColor: color })}
          />
        ))}
      {error && <span role='alert'>{typeof error === 'string' ? error : t(error.id)}</span>}
    </div>
  );
}
