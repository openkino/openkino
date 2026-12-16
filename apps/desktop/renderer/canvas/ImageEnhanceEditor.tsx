import { resolveMediaUrl } from '../../../../packages/shared/media/media-url';
import { useEffect, useRef, useState } from 'react';
import { X, LoaderCircle, Check } from 'lucide-react';
import type { CanvasNode, Project } from '../../../../packages/shared/ipc/types';
import type { ImageEnhanceInfo } from '../../../../packages/shared/media/image-upscale';
import { UPSCALE_INPUT_PIXELS, UPSCALE_OUTPUT_PIXELS } from '../../../../packages/shared/media/image-upscale';
import { uid } from './ui';
import { useDesktopMessage } from '../shared-ui/desktop-language';
import { Select } from '../shared-ui/Select';
import type { DesktopMessage } from '../../../../packages/shared/i18n/desktop-i18n';
import { stepRunErrorMessage } from '../../../../packages/shared/domain/step-run-errors';
import type {
  ImageProtectionRegion,
  ImageUpscaleProcessingMode,
} from '../../../../packages/shared/media/image-upscale';
import { ImageEnhanceProtection } from './ImageEnhanceProtection';
import './image-cutout.css';
interface Props {
  project: Project;
  node: CanvasNode;
  onClose: () => void;
  onCreated?: (ids: string[]) => void;
  notify: (text: DesktopMessage) => void;
}
export function ImageEnhanceEditor({ project, node, onClose, onCreated, notify }: Props) {
  const t = useDesktopMessage();
  const [source] = useState(() => ({ projectId: project.id, nodeId: node.id, asset: project.assets[node.assetId!] }));
  const [info, setInfo] = useState<ImageEnhanceInfo>(),
    [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false),
    [uncertain, setUncertain] = useState(false),
    [error, setError] = useState<string | DesktopMessage>('');
  const [scale, setScale] = useState<2 | 4>(2),
    [strength, setStrength] = useState(0.5),
    [cancelled, setCancelled] = useState(false);
  const [regions, setRegions] = useState<ImageProtectionRegion[]>([]),
    [drawing, setDrawing] = useState(false),
    [feather, setFeather] = useState(8);
  const [processingMode, setProcessingMode] = useState<ImageUpscaleProcessingMode>('auto');
  const mounted = useRef(false),
    generation = useRef(0),
    operation = useRef<string | undefined>(undefined),
    running = useRef(false),
    dialog = useRef<HTMLDivElement>(null);
  const valid =
    project.id === source.projectId &&
    project.nodes.some(n => n.id === source.nodeId && n.assetId === source.asset.id) &&
    JSON.stringify(project.assets[source.asset.id]) === JSON.stringify(source.asset);
  useEffect(() => {
    mounted.current = true;
    dialog.current?.focus();
    const request = ++generation.current;
    void window.studio
      .prepareImageEnhance({ projectId: source.projectId, nodeId: source.nodeId, assetId: source.asset.id })
      .then(value => {
        if (mounted.current && request === generation.current) setInfo(value);
      })
      .catch(e => {
        if (mounted.current && request === generation.current) setError(String(e));
      })
      .finally(() => {
        if (mounted.current && request === generation.current) setLoading(false);
      });
    return () => {
      mounted.current = false;
      if (running.current && operation.current)
        void window.studio
          .cancelImageEnhance({ projectId: source.projectId, operationId: operation.current })
          .catch(() => {});
    };
  }, [source]);
  const limit = info
    ? info.width * info.height > UPSCALE_INPUT_PIXELS || Math.max(info.width, info.height) > 4096
      ? t('imageEnhance.inputLimit')
      : info.width * info.height * scale * scale > UPSCALE_OUTPUT_PIXELS
        ? t('imageEnhance.outputLimit')
        : strength > 0 && !info.available
          ? t('imageEnhance.missingHelper')
          : ''
    : '';
  const close = () => {
    if (!busy) onClose();
  };
  const complete = (ids: string[]) => {
    notify(strength === 0 ? { id: 'imageEnhance.scaled' } : { id: 'imageEnhance.enhanced' });
    onCreated?.(ids);
    onClose();
  };
  const apply = async () => {
    if (!info || busy || uncertain || !valid || limit) return;
    operation.current ??= uid();
    running.current = true;
    setBusy(true);
    setError('');
    setCancelled(false);
    try {
      const result = await window.studio.commitImageEnhance({
        projectId: source.projectId,
        nodeId: source.nodeId,
        assetId: source.asset.id,
        expectedVersion: info.expectedVersion,
        operationId: operation.current,
        scale,
        strength,
        processingMode,
        ...(regions.length ? { protectedRegions: regions, protectionFeather: feather } : {}),
      });
      if (!mounted.current) return;
      if (result.state === 'completed') complete(result.nodeIds ?? []);
      else {
        setError(result.message ?? { id: 'imageEnhance.unknownSave' });
        setUncertain(result.state !== 'failed');
        if (result.state === 'failed') operation.current = undefined;
      }
    } catch (e) {
      if (mounted.current) {
        setError(String(e));
        setUncertain(true);
      }
    } finally {
      running.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  const cancel = async () => {
    if (!operation.current) return;
    try {
      const result = await window.studio.cancelImageEnhance({
        projectId: source.projectId,
        operationId: operation.current,
      });
      if (mounted.current) {
        setCancelled(result.cancelled);
        if (!result.cancelled) setError({ id: 'imageEnhance.unknownCancel' });
      }
    } catch (e) {
      if (mounted.current) setError(String(e));
    }
  };
  const status = async () => {
    if (!operation.current) return;
    setBusy(true);
    try {
      const result = await window.studio.imageEnhanceStatus({
        projectId: source.projectId,
        operationId: operation.current,
      });
      if (!mounted.current) return;
      if (result.state === 'completed') complete(result.nodeIds ?? []);
      else if (result.state === 'failed') {
        setUncertain(false);
        operation.current = undefined;
        setError(result.message ?? { id: 'imageEnhance.notSaved' });
      } else setError({ id: 'imageEnhance.stillUnknown' });
    } catch (e) {
      if (mounted.current) setError(String(e));
    } finally {
      if (mounted.current) setBusy(false);
    }
  };
  return (
    <div
      ref={dialog}
      tabIndex={-1}
      role='dialog'
      aria-modal='true'
      aria-label={t('imageEnhance.title')}
      className='cutout-editor image-enhance-editor'
      onKeyDown={e => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          close();
        }
        if (e.key === 'Tab') {
          const items = [
            ...e.currentTarget.querySelectorAll<HTMLElement>(
              'button:not(:disabled),input:not(:disabled),select:not(:disabled)',
            ),
          ];
          if (
            items.length &&
            ((e.shiftKey && (document.activeElement === items[0] || document.activeElement === dialog.current)) ||
              (!e.shiftKey && document.activeElement === items.at(-1)))
          ) {
            e.preventDefault();
            (e.shiftKey ? items.at(-1) : items[0])?.focus();
          }
        }
      }}
    >
      <header>
        <div>
          <strong>{t('imageEnhance.title')}</strong>
          <span>{t('imageEnhance.local')}</span>
        </div>
        <button aria-label={t('imageEnhance.close')} disabled={busy} onClick={close}>
          <X size={18} />
        </button>
      </header>
      <div className='cutout-workspace'>
        {info ? (
          <ImageEnhanceProtection
            src={resolveMediaUrl(source.asset.url)}
            width={info.width}
            height={info.height}
            regions={regions}
            drawing={drawing}
            disabled={busy || uncertain || !valid}
            onAdd={r => {
              setRegions(previous => [...previous, r]);
              setDrawing(false);
            }}
          />
        ) : (
          <section className='cutout-stage cutout-bg-checker' aria-label={t('imageEnhance.sourcePreview')}>
            {t('imageEnhance.sourceLoading')}
          </section>
        )}
        <aside>
          <fieldset disabled={loading || busy || uncertain}>
            <legend>{t('imageEnhance.output')}</legend>
            <label>
              {t('imageEnhance.scale')}
              <Select
                size='sm'
                aria-label={t('imageEnhance.scaleLabel')}
                disabled={loading || busy || uncertain}
                value={String(scale)}
                onChange={v => setScale(Number(v) as 2 | 4)}
                options={[
                  { value: '2', label: t('imageEnhance.scaleTwo') },
                  { value: '4', label: t('imageEnhance.scaleFour') },
                ]}
              />
            </label>
            <label>
              {t('imageEnhance.strength')}
              <input
                aria-label={t('imageEnhance.strengthLabel')}
                type='range'
                min='0'
                max='1'
                step='.05'
                value={strength}
                onChange={e => setStrength(Number(e.target.value))}
              />
            </label>
            <small>
              {Math.round(strength * 100)}%
              {strength === 0 ? t('imageEnhance.interpolation') : t('imageEnhance.blended')}
            </small>
            <small>
              {info
                ? `${info.width} × ${info.height} → ${info.width * scale} × ${info.height * scale}`
                : t('imageEnhance.sourceLoading')}
            </small>
          </fieldset>
          <fieldset disabled={loading || busy || uncertain || !valid}>
            <legend>{t('imageEnhance.mode')}</legend>
            <Select
              size='sm'
              aria-label={t('imageEnhance.modeLabel')}
              disabled={loading || busy || uncertain || !valid || strength === 0}
              value={processingMode}
              onChange={v => setProcessingMode(v as ImageUpscaleProcessingMode)}
              options={[
                { value: 'auto', label: t('imageEnhance.auto') },
                { value: 'compatibility', label: t('imageEnhance.compatible') },
                { value: 'balanced', label: t('imageEnhance.balanced') },
              ]}
            />
            <small>{t('imageEnhance.modeHelp')}</small>
          </fieldset>
          <fieldset disabled={loading || busy || uncertain || !valid}>
            <legend>{t('imageEnhance.protect')}</legend>
            <button aria-pressed={drawing} disabled={regions.length >= 20} onClick={() => setDrawing(value => !value)}>
              {t('imageEnhance.drawRegion')}
            </button>
            <small>{t('imageEnhance.protectHelp')}</small>
            {regions.length > 0 && (
              <>
                <label>
                  {t('imageEnhance.feather')}
                  <input
                    aria-label={t('imageEnhance.featherLabel')}
                    type='range'
                    min='0'
                    max='64'
                    step='1'
                    value={feather}
                    onChange={e => setFeather(Number(e.target.value))}
                  />
                </label>
                <small>{t('imageEnhance.featherDescription', { pixels: feather })}</small>
                <ol className='enhance-protection-list'>
                  {regions.map((r, i) => (
                    <li key={r.id}>
                      <span>{t('imageEnhance.region', { ...r, index: i + 1 })}</span>
                      <button
                        aria-label={t('imageEnhance.removeRegion', { index: i + 1 })}
                        onClick={() => setRegions(values => values.filter(v => v.id !== r.id))}
                      >
                        {t('imageEnhance.remove')}
                      </button>
                    </li>
                  ))}
                </ol>
                <button
                  onClick={() => {
                    setRegions([]);
                    setDrawing(false);
                  }}
                >
                  {t('imageEnhance.clearRegions')}
                </button>
              </>
            )}
          </fieldset>
          <p>{t('imageEnhance.aiChanges')}</p>
          <small>{t('imageEnhance.limits')}</small>
        </aside>
      </div>
      <footer>
        <div>
          {!valid ? (
            <span role='alert'>{t('imageEnhance.sourceChanged')}</span>
          ) : error || limit ? (
            <span role='alert'>
              {typeof error === 'object' ? t(error.id, error.values) : error ? stepRunErrorMessage(error) : limit}
            </span>
          ) : (
            <span>
              {loading
                ? t('imageEnhance.checking')
                : busy
                  ? cancelled
                    ? t('imageEnhance.cancelling')
                    : t('imageEnhance.working')
                  : t('imageEnhance.saveHelp')}
            </span>
          )}
          {uncertain && operation.current && <small>{t('imageEnhance.operation', { id: operation.current })}</small>}
        </div>
        {(busy || uncertain) && (
          <button disabled={cancelled} onClick={() => void cancel()}>
            {t('imageEnhance.cancel')}
          </button>
        )}
        {uncertain && (
          <button disabled={busy} onClick={() => void status()}>
            {t('imageEnhance.check')}
          </button>
        )}
        <button
          disabled={loading || busy || uncertain || !info || !valid || Boolean(limit)}
          className='cutout-save'
          onClick={() => void apply()}
        >
          {busy ? <LoaderCircle size={16} /> : <Check size={16} />}
          {t('imageEnhance.save')}
        </button>
      </footer>
    </div>
  );
}
