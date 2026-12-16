import { useDesktopMessage } from '../shared-ui/desktop-language';
import { Plus } from 'lucide-react';
import { createPortal } from 'react-dom';
import type { CanvasNode, Project } from '../../../../packages/shared/ipc/types';
import { Modal } from './ui';
import { EditMediaStack, useEditMediaPreviews } from './Node';
import './canvas-edit-chooser.css';

const clock = (seconds: number) =>
  `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(Math.round(seconds % 60)).padStart(2, '0')}`;

/** The one edit picker: a large dialog of edit-node cards (cover, title, length) and, when offered, 新建剪辑. */
function EditCover({ projectId, edit, assets }: { projectId: string; edit: CanvasNode; assets: Project['assets'] }) {
  const { previews, loading } = useEditMediaPreviews(projectId, edit);
  return (
    <EditMediaStack
      previews={previews}
      loading={loading}
      coverAsset={edit.edit!.coverAssetId ? assets[edit.edit!.coverAssetId] : undefined}
    />
  );
}

/** One edit as a card: its stacked cover with the length, the title and the clip count. */
export function EditCard({
  projectId,
  edit,
  assets,
  current,
  disabled,
  onChoose,
  onOpen,
}: {
  projectId: string;
  edit: CanvasNode;
  assets: Project['assets'];
  current?: boolean;
  disabled?: boolean;
  onChoose: (edit: CanvasNode) => void;
  onOpen?: (edit: CanvasNode) => void;
}) {
  const t = useDesktopMessage();
  const summary = edit.edit!.summary;
  return (
    <button
      type='button'
      className='edit-card'
      data-current={current || undefined}
      disabled={disabled}
      onClick={() => onChoose(edit)}
      onDoubleClick={onOpen && (() => onOpen(edit))}
    >
      <span className='canvas-edit-chooser-cover'>
        <EditCover projectId={projectId} edit={edit} assets={assets} />
        {summary && <em>{clock(summary.durationSeconds)}</em>}
        {current && <i className='edit-card-last'>{t('canvas.editChooser.lastOpened')}</i>}
      </span>
      <strong title={edit.title}>{edit.title}</strong>
      <small>
        {summary
          ? t(summary.clips === 1 ? 'canvas.editChooser.clipOne' : 'canvas.editChooser.clips', { clips: summary.clips })
          : t('canvas.editChooser.noSummary')}
        {edit.locked && ` · ${t('canvas.editChooser.locked')}`}
      </small>
    </button>
  );
}

export function NewEditCard({ hint, disabled, onCreate }: { hint: string; disabled?: boolean; onCreate: () => void }) {
  const label = useDesktopMessage()('canvas.editChooser.create');
  return (
    <button
      type='button'
      className='edit-card canvas-edit-chooser-new'
      aria-label={label}
      disabled={disabled}
      onClick={onCreate}
    >
      <span className='canvas-edit-chooser-cover'>
        <Plus size={28} />
      </span>
      <strong>{label}</strong>
      <small>{hint}</small>
    </button>
  );
}

export function EditPicker({
  projectId,
  title,
  edits,
  assets,
  current,
  busy = false,
  lockedDisabled = false,
  createHint,
  onChoose,
  onCreate,
  onClose,
}: {
  projectId: string;
  title: string;
  edits: CanvasNode[];
  assets: Project['assets'];
  current?: string;
  busy?: boolean;
  /** Writing into a locked edit is refused, so its card cannot be chosen. */
  lockedDisabled?: boolean;
  onChoose: (edit: CanvasNode) => void;
  onCreate?: () => void;
  createHint?: string;
  onClose: () => void;
}) {
  const t = useDesktopMessage();
  return createPortal(
    <div
      onPointerDown={event => event.stopPropagation()}
      onClick={event => event.stopPropagation()}
      onDoubleClick={event => event.stopPropagation()}
      onWheel={event => event.stopPropagation()}
    >
      <Modal title={title} wide onClose={onClose}>
        <div className='canvas-edit-chooser' aria-busy={busy}>
          {edits.map(edit => (
            <EditCard
              key={edit.id}
              projectId={projectId}
              edit={edit}
              assets={assets}
              current={edit.id === current}
              disabled={busy || (lockedDisabled && edit.locked)}
              onChoose={onChoose}
            />
          ))}
          {onCreate && (
            <NewEditCard
              hint={createHint ?? t('canvas.editChooser.newFromMedia')}
              disabled={busy}
              onCreate={onCreate}
            />
          )}
        </div>
      </Modal>
    </div>,
    document.body,
  );
}

export function CanvasEditChooser({
  projectId,
  edits,
  assets,
  mode,
  busy,
  onChoose,
  onCreate,
  onClose,
}: {
  projectId: string;
  edits: CanvasNode[];
  assets: Project['assets'];
  mode: 'add' | 'cut' | 'focus';
  busy: boolean;
  onChoose: (edit: CanvasNode) => void;
  onCreate: () => void;
  onClose: () => void;
}) {
  const t = useDesktopMessage();
  return (
    <EditPicker
      projectId={projectId}
      title={t(
        mode === 'add'
          ? 'canvas.editChooser.add'
          : mode === 'cut'
            ? 'canvas.editChooser.cut'
            : 'canvas.editChooser.focus',
      )}
      edits={edits}
      assets={assets}
      busy={busy}
      lockedDisabled={mode !== 'focus'}
      onChoose={onChoose}
      onCreate={mode !== 'focus' ? onCreate : undefined}
      onClose={onClose}
    />
  );
}
