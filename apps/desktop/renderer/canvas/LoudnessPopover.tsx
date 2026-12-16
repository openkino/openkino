import { useRef, useState } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import type { DesktopMessage } from '../../../../packages/shared/i18n/desktop-i18n';
import { useDesktopMessage } from '../shared-ui/desktop-language';
import { canvasNodeSnapshot } from '../../../../packages/shared/domain/canvas-node-snapshot';
import type { CanvasNode } from '../../../../packages/shared/ipc/types';
import type { DesktopLocalMediaResult } from '../../../../packages/shared/media/local-media';
import { IconButton, Popover } from './ui';
import { flushProjectDrafts } from './draft-registry';

export function LoudnessPopover({
  projectId,
  node,
  disabledReason,
}: {
  projectId: string;
  node: CanvasNode;
  disabledReason?: string;
}) {
  const t = useDesktopMessage();
  const [open, setOpen] = useState(false);
  const [gainDb, setGainDb] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | DesktopMessage>();
  const [unresolved, setUnresolved] = useState(false);
  const running = useRef(false);
  const operationId = useRef<string | undefined>(undefined);

  const settle = (result: DesktopLocalMediaResult) => {
    if (result.state === 'completed') {
      operationId.current = undefined;
      setUnresolved(false);
      setOpen(false);
    } else {
      setMessage({
        id: result.message ? 'localMedia.receiptDetail' : 'localMedia.receiptPending',
        values: { state: result.state, detail: result.message, operationId: operationId.current },
      });
      if (result.state === 'failed' || result.state === 'not_found') {
        operationId.current = undefined;
        setUnresolved(false);
      }
    }
  };

  const apply = async (mode: 'normalize' | 'gain') => {
    if (running.current || operationId.current) return;
    running.current = true;
    setBusy(true);
    setMessage(undefined);
    try {
      if (!(await flushProjectDrafts(projectId))) {
        setMessage({ id: 'loudness.finishEditing' });
        return;
      }
      const project = await window.studio.loadProject();
      const live = project.nodes.find(item => item.id === node.id);
      if (project.id !== projectId || !live || live.assetId !== node.assetId) {
        setMessage({ id: 'loudness.nodeChanged' });
        return;
      }
      const digest = await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(JSON.stringify(canvasNodeSnapshot(project, live))),
      );
      const expectedVersion = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join('');
      const edit =
        mode === 'normalize'
          ? { operation: 'loudness' as const, mode }
          : { operation: 'loudness' as const, mode, gainDb };
      const id = crypto.randomUUID();
      operationId.current = id;
      setUnresolved(true);
      const result = await window.studio.localMediaEdit({
        projectId,
        nodeId: live.id,
        assetId: live.assetId!,
        expectedVersion,
        operationId: id,
        edit,
      });
      settle(result);
    } catch (error) {
      setMessage(
        operationId.current
          ? { id: 'localMedia.checkResult', values: { detail: String(error), operationId: operationId.current } }
          : String(error),
      );
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  const check = async () => {
    if (running.current || !operationId.current) return;
    running.current = true;
    setBusy(true);
    try {
      settle(await window.studio.localMediaStatus({ projectId, operationId: operationId.current }));
    } catch (error) {
      setMessage({ id: 'localMedia.checkResult', values: { detail: String(error), operationId: operationId.current } });
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  return (
    <div
      className='relative'
      onKeyDown={event => {
        if (event.key !== 'Escape') event.stopPropagation();
      }}
    >
      <IconButton
        label={t('nodeAction.loudness')}
        title={disabledReason ?? ''}
        disabled={!!disabledReason || busy}
        active={open}
        aria-expanded={open}
        data-popover-anchor
        onClick={() => setOpen(!open)}
      >
        <SlidersHorizontal size={16} />
      </IconButton>
      {open && (
        <Popover
          label={t('nodeAction.loudness')}
          className='media-more loudness-popover'
          onClose={() => {
            if (!busy) setOpen(false);
          }}
        >
          <button type='button' disabled={busy || unresolved} onClick={() => void apply('normalize')}>
            {t('loudness.normalize')}
          </button>
          <label>
            {t('loudness.gain')}{' '}
            <span>
              {gainDb > 0 ? '+' : ''}
              {gainDb} dB
            </span>
            <input
              aria-label={t('loudness.gain')}
              type='range'
              min={-12}
              max={12}
              step={1}
              value={gainDb}
              disabled={busy || unresolved}
              onChange={event => setGainDb(Number(event.target.value))}
            />
          </label>
          <button type='button' disabled={busy || unresolved} onClick={() => void apply('gain')}>
            {t(busy ? 'localMedia.running' : 'loudness.apply')}
          </button>
          {message && <p role='status'>{typeof message === 'string' ? message : t(message.id, message.values)}</p>}
          {unresolved && (
            <button type='button' disabled={busy} onClick={() => void check()}>
              {t('localMedia.checkReceipt')}
            </button>
          )}
        </Popover>
      )}
    </div>
  );
}
