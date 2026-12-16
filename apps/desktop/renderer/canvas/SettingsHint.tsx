import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Info } from 'lucide-react';

/** In-flow click-toggle disclosure so help text reserves layout space instead of covering rows below. */
export function SettingsHint({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const bodyRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      if (triggerRef.current?.closest('[hidden]')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setOpen(false);
      const active = document.activeElement;
      if (!active || active === document.body || active === triggerRef.current || bodyRef.current?.contains(active)) {
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [open]);

  return (
    <span className='settings-hint'>
      <button
        ref={triggerRef}
        type='button'
        className='settings-hint-trigger'
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(current => !current)}
      >
        <Info size={14} aria-hidden='true' />
      </button>
      {open && (
        <span ref={bodyRef} id={id} className='settings-hint-body' role='note'>
          {children}
        </span>
      )}
    </span>
  );
}
