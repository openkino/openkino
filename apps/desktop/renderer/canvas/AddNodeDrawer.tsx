import type { ReactNode } from 'react';
import { BookOpen, Music, Scissors, Upload, X } from 'lucide-react';
import type { desktopCanvasMenuCopy } from '../../../../packages/shared/i18n/desktop-canvas-menu-copy';
import { useDesktopMessage } from '../shared-ui/desktop-language';
import { IconButton, KindIcon } from './ui';
import { useDrawerEscape } from './use-drawer-escape';
import './add-node-drawer.css';

export type AddNodeDrawerKind = 'text' | 'image' | 'video' | 'audio' | 'html';

const ADD_NODE_KINDS: readonly AddNodeDrawerKind[] = ['text', 'image', 'video', 'audio', 'html'];

type AddNodeDrawerProps = {
  menuCopy: ReturnType<typeof desktopCanvasMenuCopy>;
  busy: boolean;
  onCreateSticky: () => void;
  onCreateKind: (kind: AddNodeDrawerKind) => void;
  onCreateEmptyEdit?: () => void;
  onGenerateMusic?: () => void;
  onUpload: () => void;
  onClose: () => void;
};

type DrawerRowProps = {
  icon: ReactNode;
  label: string;
  hint: string;
  disabled: boolean;
  autoFocus?: boolean;
  onClick: () => void;
};

function DrawerRow({ icon, label, hint, disabled, autoFocus, onClick }: DrawerRowProps) {
  return (
    <button
      type='button'
      className='add-node-item'
      title={hint}
      disabled={disabled}
      autoFocus={autoFocus}
      onClick={onClick}
    >
      <span className='add-node-item-icon' aria-hidden='true'>
        {icon}
      </span>
      <span className='add-node-item-text'>
        <strong>{label}</strong>
        <span>{hint}</span>
      </span>
    </button>
  );
}

export function AddNodeDrawer({
  menuCopy,
  busy,
  onCreateSticky,
  onCreateKind,
  onCreateEmptyEdit,
  onGenerateMusic,
  onUpload,
  onClose,
}: AddNodeDrawerProps) {
  const t = useDesktopMessage();
  useDrawerEscape(true, onClose);

  return (
    <aside
      data-canvas-overlay='ignore'
      className='drawer add-node-drawer'
      aria-label={menuCopy.addNode}
      aria-busy={busy}
      onPointerDown={event => event.stopPropagation()}
    >
      <header>
        <strong role={busy ? 'status' : undefined}>{busy ? menuCopy.creatingNode : menuCopy.addNode}</strong>
        <IconButton label={t('catalog.closeDrawer')} onClick={onClose}>
          <X size={16} />
        </IconButton>
      </header>
      <div className='drawer-scroll add-node-drawer-body'>
        <div className='add-node-section'>
          <div className='add-node-list'>
            <DrawerRow
              icon={<BookOpen size={17} />}
              label={menuCopy.sticky}
              hint={menuCopy.stickyHint}
              disabled={busy}
              autoFocus
              onClick={onCreateSticky}
            />
            {ADD_NODE_KINDS.map(kind => (
              <DrawerRow
                key={kind}
                icon={<KindIcon kind={kind} size={17} />}
                label={menuCopy.kinds[kind].label}
                hint={menuCopy.kinds[kind].hint}
                disabled={busy}
                onClick={() => onCreateKind(kind)}
              />
            ))}
            {onCreateEmptyEdit && (
              <DrawerRow
                icon={<Scissors size={17} />}
                label={menuCopy.emptyEdit}
                hint={menuCopy.emptyEditHint}
                disabled={busy}
                onClick={onCreateEmptyEdit}
              />
            )}
          </div>
        </div>
        <div className='add-node-section'>
          <span className='add-node-section-title'>{menuCopy.addAssets}</span>
          <div className='add-node-list'>
            {onGenerateMusic && (
              <DrawerRow
                icon={<Music size={17} />}
                label={menuCopy.generateMusic}
                hint={menuCopy.generateMusicHint}
                disabled={busy}
                onClick={onGenerateMusic}
              />
            )}
            <DrawerRow
              icon={<Upload size={17} />}
              label={menuCopy.upload}
              hint={menuCopy.uploadHint}
              disabled={busy}
              onClick={onUpload}
            />
          </div>
        </div>
      </div>
    </aside>
  );
}
