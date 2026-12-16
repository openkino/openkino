import { useDesktopCopy } from '../shared-ui/desktop-language';
import { useState, type MouseEvent } from 'react';

export function openProjectActions(event: MouseEvent<HTMLElement>) {
  const menu = event.currentTarget.querySelector('details');
  if (!menu) return;
  event.preventDefault();
  menu.open = true;
  menu.querySelector<HTMLElement>('summary')?.focus();
}

export function ProjectActions({
  id,
  name,
  onDelete,
}: {
  id: string;
  name: string;
  onDelete: (id: string) => Promise<boolean>;
}) {
  const copy = useDesktopCopy();
  const [busy, setBusy] = useState(false);
  return (
    <details
      className='project-actions'
      onKeyDown={event => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          event.currentTarget.open = false;
          event.currentTarget.querySelector('summary')?.focus();
        }
      }}
    >
      <summary aria-label={copy.projectActions(name)}>···</summary>
      <button
        disabled={busy}
        onClick={async event => {
          const menu = event.currentTarget.closest('details');
          if (busy) return;
          setBusy(true);
          try {
            await onDelete(id);
            if (menu) menu.open = false;
          } finally {
            setBusy(false);
          }
        }}
      >
        {copy.deleteProject}
      </button>
    </details>
  );
}
