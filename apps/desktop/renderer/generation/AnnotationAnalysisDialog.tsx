import { useEffect, useState } from 'react';
import type { Project } from '../../../../packages/shared/ipc/types';
import type {
  AnnotationAnalysisConfig,
  AnnotationAnalysisStatus,
} from '../../../../packages/shared/media/annotation-analysis-control';
import { containerAnnotationSnapshot } from '../../../../packages/shared/domain/node-annotation';
import { flushProjectDrafts } from '../canvas/draft-registry';
import { Modal } from '../canvas/ui';
import { useDesktopMessage } from '../shared-ui/desktop-language';
import { Select } from '../shared-ui/Select';
import '../canvas/node-annotation.css';
export function AnnotationAnalysisDialog({
  project,
  nodeId,
  onClose,
}: {
  project: Project;
  nodeId?: string;
  onClose: () => void;
}) {
  const t = useDesktopMessage();
  const [config, setConfig] = useState<AnnotationAnalysisConfig>(),
    [model, setModel] = useState(''),
    [scope, setScope] = useState(nodeId ? 'node' : 'project'),
    [calls, setCalls] = useState(15),
    [budget, setBudget] = useState(1),
    [perCall, setPerCall] = useState(0.1),
    [times, setTimes] = useState(''),
    [status, setStatus] = useState<AnnotationAnalysisStatus>(),
    [error, setError] = useState(''),
    [pending, setPending] = useState(false);
  const refresh = async () => {
    try {
      setStatus(await window.studio.annotationAnalysisStatus?.(project.id));
    } catch (error) {
      setError(String(error));
    }
  };
  useEffect(() => {
    let mounted = true;
    void window.studio
      .annotationAnalysisConfig?.()
      .then(c => {
        if (mounted) {
          setConfig(c);
          setModel(c.defaultModel || c.models[0]?.id || '');
        }
      })
      .catch(e => {
        if (mounted) setError(String(e));
      });
    void refresh();
    return () => {
      mounted = false;
    };
  }, [project.id]);
  const node = project.nodes.find(n => n.id === nodeId);
  const nodeIds = node
    ? [
        node.id,
        ...(['group', 'stack'].includes(node.kind)
          ? containerAnnotationSnapshot(node, project.nodes).members.map(n => n.nodeId)
          : []),
      ]
    : [];
  const active = status?.state === 'enabled' || status?.working;
  const start = async () => {
    setPending(true);
    setError('');
    try {
      if (!window.studio.startAnnotationAnalysis) throw new Error(t('annotation.analysisUnsupported'));
      if (!(await flushProjectDrafts(project.id))) throw new Error(t('annotation.saveInputs'));
      setStatus(
        await window.studio.startAnnotationAnalysis({
          projectId: project.id,
          ...(scope === 'node' ? { nodeIds } : {}),
          model,
          maxCalls: calls,
          maxCostUSD: budget,
          perCallUSD: perCall,
          ...(times.trim()
            ? {
                videoTimes: times
                  .split(/[,，\s]+/)
                  .filter(Boolean)
                  .map(Number),
              }
            : {}),
        }),
      );
    } catch (e) {
      setError(String(e));
    } finally {
      setPending(false);
    }
  };
  return (
    <Modal title={t('annotation.analysisTitle')} onClose={onClose} wide>
      <div className='node-annotation-form'>
        <div className='node-annotation-fields'>
          <p>{t('annotation.analysisHelp')}</p>
          <label>
            {t('annotation.provider')}
            <small>{config?.provider ?? t('annotation.loadingConfig')}</small>
          </label>
          <label>
            {t('annotation.model')}
            <Select
              aria-label={t('annotation.modelAria')}
              value={model}
              disabled={pending || active}
              onChange={setModel}
              options={(config?.models ?? []).map(m => ({
                value: m.id,
                label: m.id === config?.defaultModel ? t('annotation.configuredDefault', { model: m.label }) : m.label,
              }))}
            />
          </label>
          <label>
            {t('annotation.scope')}
            <Select
              aria-label={t('annotation.scopeAria')}
              value={scope}
              disabled={pending || active}
              onChange={setScope}
              options={[
                ...(node ? [{ value: 'node', label: t('annotation.nodeScope') }] : []),
                { value: 'project', label: t('annotation.projectScope') },
              ]}
            />
          </label>
          <div className='node-annotation-grid'>
            <label>
              {t('annotation.maxCalls')}
              <input
                aria-label={t('annotation.callsAria')}
                type='number'
                min={1}
                max={200}
                value={calls}
                disabled={pending || active}
                onChange={e => setCalls(Number(e.target.value))}
              />
            </label>
            <label>
              {t('annotation.totalBudget')}
              <input
                aria-label={t('annotation.budgetAria')}
                type='number'
                min={0.01}
                max={100}
                step={0.01}
                value={budget}
                disabled={pending || active}
                onChange={e => setBudget(Number(e.target.value))}
              />
            </label>
          </div>
          <label>
            {t('annotation.perCall')}
            <input
              aria-label={t('annotation.perCallAria')}
              type='number'
              min={0.01}
              max={5}
              step={0.01}
              value={perCall}
              disabled={pending || active}
              onChange={e => setPerCall(Number(e.target.value))}
            />
          </label>
          <label>
            {t('annotation.sampleTimes')}
            <input
              aria-label={t('annotation.timesAria')}
              value={times}
              disabled={pending || active}
              onChange={e => setTimes(e.target.value)}
            />
          </label>
          <small>
            {t('annotation.softBudget')} {config?.unavailableReason}
          </small>
          {status && (
            <p>
              {t('annotation.analysisSummary', {
                state: t(`annotation.analysis.${status.state}`),
                calls: status.submittedCalls,
                applied: status.appliedNodes,
                cost: status.reportedUSD.toFixed(4),
                unknown: status.unknownRequests,
              })}
              {status.working && ` · ${t('annotation.analysis.working')}`}
            </p>
          )}
          {(error || status?.error) && <p role='alert'>{error || status?.error}</p>}
        </div>
        <footer>
          <button disabled={pending} onClick={() => void refresh()}>
            {t('annotation.refresh')}
          </button>
          <button
            disabled={pending || !status || !active}
            onClick={async () => {
              if (!status) return;
              setPending(true);
              try {
                setStatus(
                  await window.studio.cancelAnnotationAnalysis?.({ projectId: project.id, runId: status.runId }),
                );
              } catch (e) {
                setError(String(e));
              } finally {
                setPending(false);
              }
            }}
          >
            {t('annotation.stop')}
          </button>
          <button
            disabled={pending || active || !model || !config || !!config.unavailableReason}
            onClick={() => void start()}
          >
            {t('annotation.start')}
          </button>
        </footer>
      </div>
    </Modal>
  );
}
