import { LoaderCircle, X } from 'lucide-react';
import '../shared-ui/preview-close.css';

/** The close control of full-area viewers over the canvas (media preview, text document): a round X at the top
 * right, clear of the macOS window controls at the top left. `busy` shows a spinner while closing saves. */
export function PreviewCloseButton({
  label,
  onClick,
  disabled,
  busy,
  className,
}: {
  label: string;
  onClick(): void;
  disabled?: boolean;
  busy?: boolean;
  className?: string;
}) {
  return (
    <button
      type='button'
      className={'preview-close' + (className ? ' ' + className : '')}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
    >
      {busy ? <LoaderCircle size={18} className='spin' /> : <X size={18} />}
    </button>
  );
}
