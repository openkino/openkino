import { useDesktopCopy, useDesktopLanguage } from '../shared-ui/desktop-language';
import { useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { ChevronDown, Link2 } from 'lucide-react';
import openkinoMark from '../../../../assets/brand/openkino-mark.svg';
import { WindowDragStrip } from '../shell/WindowDragStrip';
import '../home/home.css';

type CanvasTitle = {
  name: string;
  open: boolean;
  onToggle: (button: HTMLButtonElement) => void;
  onHome: () => void;
  /** Always shown: copies this desktop/window/project identity for pasting into an Agent. */
  onCopyConnection: () => void;
  menuRef: RefObject<HTMLDivElement | null>;
  inactive?: boolean;
  hidden?: boolean;
  /** When a built-in browser tab is active, clicking the project name returns to the canvas. */
  browserActive?: boolean;
  onReturnToCanvas?: () => void;
};

/** One titlebar owns the native drag area, logo geometry and typography on both pages. */
export function TopBar({
  canvas,
  afterChip,
  children,
}: {
  canvas?: CanvasTitle;
  afterChip?: ReactNode;
  children?: ReactNode;
}) {
  const copy = useDesktopCopy();
  const zh = useDesktopLanguage()?.locale === 'zh-CN';
  const menuOpen = canvas?.open;
  const menuRef = canvas?.menuRef;
  const focusMenuOnOpen = useRef(false);
  useEffect(() => {
    if (!menuOpen) return;
    const openedFromChip =
      document.activeElement instanceof HTMLElement && document.activeElement.closest('.project-chip');
    if (!focusMenuOnOpen.current && !openedFromChip) return;
    const dialog =
      menuRef?.current?.querySelector('[role="menu"], [role="dialog"]') ??
      document.getElementById('titlebar-project-menu');
    // Home's "我的项目" opens directly into search; retain that input's autofocus.
    (
      dialog?.querySelector<HTMLInputElement>('input[type="search"]') ??
      dialog?.querySelector<HTMLButtonElement>('button')
    )?.focus();
    focusMenuOnOpen.current = false;
  }, [menuOpen, menuRef]);
  return (
    <header className={`home-header app-titlebar${canvas ? ' canvas-titlebar' : ''}`}>
      <WindowDragStrip />
      {canvas ? (
        <div
          className='project-chip'
          data-canvas-overlay='block'
          ref={canvas.menuRef}
          inert={canvas.inactive}
          style={{ visibility: canvas.hidden ? 'hidden' : undefined }}
        >
          <button
            type='button'
            className='titlebar-logo'
            aria-label={copy.backHome}
            title={copy.backHome}
            onClick={canvas.onHome}
          >
            <img src={openkinoMark} alt='' aria-hidden='true' />
          </button>
          <span className='titlebar-separator' aria-hidden='true'>
            /
          </span>
          <button
            type='button'
            className='project-name'
            aria-label={canvas.browserActive ? (zh ? '返回画布' : 'Return to canvas') : copy.projectMenu}
            aria-haspopup='dialog'
            title={canvas.browserActive ? (zh ? '返回画布' : 'Return to canvas') : undefined}
            data-popover-anchor
            data-canvas-active={canvas.browserActive ? 'false' : 'true'}
            aria-expanded={canvas.open}
            aria-controls={canvas.open ? 'titlebar-project-menu' : undefined}
            onClick={event => {
              if (canvas.browserActive && canvas.onReturnToCanvas) {
                canvas.onReturnToCanvas();
                return;
              }
              canvas.onToggle(event.currentTarget);
            }}
            onKeyDown={event => {
              if (event.key === 'ArrowDown' && !canvas.open) {
                event.preventDefault();
                focusMenuOnOpen.current = true;
                canvas.onToggle(event.currentTarget);
              }
            }}
          >
            <span>{canvas.name}</span>
            <ChevronDown size={12} />
          </button>
          <button
            type='button'
            className='titlebar-copy-connection'
            aria-label='复制本桌面本项目的标识给 Agent'
            title='复制本桌面本项目的标识给 Agent'
            onClick={canvas.onCopyConnection}
          >
            <Link2 size={14} />
          </button>
          {/* The canvas renders the open folder's path here, continuing 项目名 › 文件夹. */}
          <span className='titlebar-folder-slot' />
          {children}
        </div>
      ) : (
        <>
          <div className='home-brand'>
            <img src={openkinoMark} alt='' />
            <strong>OpenKino</strong>
          </div>
          {children}
        </>
      )}
      {canvas && afterChip}
    </header>
  );
}
