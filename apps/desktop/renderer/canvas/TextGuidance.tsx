import { useState } from 'react';
import type { CanvasNode, Project } from '../../../../packages/shared/ipc/types';
import type { DesktopMessage } from '../../../../packages/shared/i18n/desktop-i18n';
import { useDesktopMessage } from '../shared-ui/desktop-language';
import { Select } from '../shared-ui/Select';
import { flushProjectDrafts } from './draft-registry';
import type { Dispatch } from '../App';
import './text-document.css';

/** An affordance for the existing create/connect commands, with no generation call. */
export function TextGuidance({
  project,
  source,
  dispatch,
  create,
  select,
  notify,
}: {
  project: Project;
  source: CanvasNode;
  dispatch: Dispatch;
  create: (kind: 'image' | 'video') => Promise<CanvasNode | undefined>;
  select: (ids: string[]) => void;
  notify: (message: string | DesktopMessage) => void;
}) {
  const t = useDesktopMessage();
  const [open, setOpen] = useState(false),
    [busy, setBusy] = useState(false),
    [targetId, setTargetId] = useState('');

  async function run(kind?: 'image' | 'video') {
    if (busy) return;
    setBusy(true);
    try {
      if (!(await flushProjectDrafts(project.id))) return notify({ id: 'textGuidance.draftConflict' });
      const fresh = await window.studio.loadProject();
      if (fresh.id !== project.id) return notify({ id: 'textGuidance.canvasChanged' });
      const text = fresh.nodes.find(node => node.id === source.id);
      if (!text?.text?.trim()) return notify({ id: 'textGuidance.emptySource' });
      if (kind) {
        const target = await create(kind);
        if (!target) return notify({ id: 'textGuidance.createFailed' });
      } else {
        const target = fresh.nodes.find(node => node.id === targetId);
        if (!target || !['image', 'video'].includes(target.kind)) return notify({ id: 'textGuidance.invalidTarget' });
        let ancestor: CanvasNode | undefined = target;
        const seen = new Set<string>();
        while (ancestor) {
          if (ancestor.locked || seen.has(ancestor.id)) return notify({ id: 'textGuidance.targetLocked' });
          seen.add(ancestor.id);
          ancestor = fresh.nodes.find(node => node.id === (ancestor!.stackId ?? ancestor!.parentId));
        }
        if (
          fresh.tasks.some(
            task =>
              ['queued', 'running'].includes(task.status) &&
              (task.nodeId === target.id || task.resultNodeId === target.id),
          )
        )
          return notify({ id: 'textGuidance.targetBusy' });
        if (
          !fresh.edges.some(edge => edge.source === source.id && edge.target === target.id && edge.role === 'reference')
        ) {
          if (
            !(await dispatch(
              {
                type: 'connect',
                edge: {
                  id: `guidance-${crypto.randomUUID()}`,
                  source: source.id,
                  target: target.id,
                  role: 'reference',
                },
              },
              { projectId: fresh.id, revision: fresh.revision },
            ))
          )
            return notify({ id: 'textGuidance.connectFailed' });
        }
        select([target.id]);
      }
      setOpen(false);
      notify({ id: 'textGuidance.connected' });
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className='text-guidance'>
      <button type='button' aria-expanded={open} onClick={() => setOpen(!open)}>
        {t('textGuidance.open')}
      </button>
      {open && (
        <div className='text-guidance-menu' role='group' aria-label={t('textGuidance.group')}>
          <p>{t('textGuidance.hint')}</p>
          <button disabled={busy} onClick={() => void run('image')}>
            {t('textGuidance.imageDraft')}
          </button>
          <button disabled={busy} onClick={() => void run('video')}>
            {t('textGuidance.videoDraft')}
          </button>
          <label>
            {t('textGuidance.existingTarget')}
            <Select
              aria-label={t('textGuidance.targetLabel')}
              value={targetId}
              onChange={setTargetId}
              options={[
                { value: '', label: t('textGuidance.chooseTarget') },
                ...project.nodes
                  .filter(node => ['image', 'video'].includes(node.kind) && !node.stackId)
                  .map(node => ({
                    value: node.id,
                    label: `${node.title} · ${t(node.kind === 'image' ? 'nodeSearch.kind.image' : 'nodeSearch.kind.video')}`,
                  })),
              ]}
            />
          </label>
          <button disabled={busy || !targetId} onClick={() => void run()}>
            {t('textGuidance.connect')}
          </button>
        </div>
      )}
    </div>
  );
}
