import { useEffect, useId, useRef, useState } from 'react';
import {
  Activity,
  Bot,
  Check,
  ChevronDown,
  Download,
  Globe,
  HardDriveDownload,
  Info,
  Laptop,
  Plug,
  Search,
  Sparkles,
  User,
  X,
} from 'lucide-react';
import { useDesktopCopy, useDesktopLanguage, useDesktopMessage } from '../shared-ui/desktop-language';
import { DesktopLanguagePicker } from '../shell/DesktopLanguagePicker';
import { desktopModelSettingsCopy } from '../../../../packages/shared/i18n/desktop-model-settings-copy';
import type { Project, ProviderSettings } from '../../../../packages/shared/ipc/types';
import type { AgentSessionConfig, AgentSource } from '../../../../packages/shared/ipc/agent-chat-contract';
import {
  AGENT_SOURCE_OPTIONS,
  resolveDefaultAgentSelection,
} from '../../../../packages/shared/ipc/agent-source-options';
import {
  LOCAL_ASR_MODELS,
  type LocalAsrModelId,
  type LocalAsrModelStatus,
} from '../../../../packages/shared/media/local-asr-model';
import { defaultConfig } from '../../../../packages/shared/domain/domain';
import { MOCK_PROVIDER_ENABLED } from '../../../../packages/shared/models/mock-provider';
import { GENERATION_MODELS, type GenerationSetupIntent } from '../../../../packages/shared/models/generation-ui';
import { hostedGenerationConfig } from '../../../../packages/shared/ipc/platform-generation';
import { Select } from '../shared-ui/Select';
import { ExternalAgentPanel } from '../agent-chat/ExternalAgentConnection';
import { AccountSettings } from './AccountSettings';
import type { CreditsTab } from './PlatformCreditsModal';
import { RuntimeResourceSettings } from './RuntimeResourceSettings';
import { BrowserAccountsSettings } from './BrowserAccountsSettings';
import { Modal } from '../canvas/ui';
import './settings.css';

import { DesktopPowerSettings } from './DesktopPowerSettings';
import { LaunchAtLoginSettings } from './LaunchAtLoginSettings';
import { TurnWebhookSettings } from './TurnWebhookSettings';
import { ExternalApprovalSettings } from './ExternalApprovalSettings';
import { RemoteEditSettings } from './RemoteEditSettings';
import { GenerationApprovalSettings } from './GenerationApprovalSettings';
import { ConnectorSettings } from './ConnectorSettings';
import { StorageSettings } from './StorageSettings';
import { DiagnosticsSettings } from './DiagnosticsSettings';
import { AboutOpenKino } from './AboutOpenKino';

type ProviderOption = { id: 'openkino' | 'local_cli'; name: string };

function ModelSelect({
  kind,
  value,
  providers,
  onChange,
}: {
  kind: 'image' | 'video' | 'audio' | 'text';
  value: string;
  onChange: (value: string) => void;
  providers: ProviderOption[];
}) {
  const id = useId();
  const copy = useDesktopCopy();
  const locale = useDesktopLanguage()?.locale ?? 'en';
  const en = locale === 'en';
  const modelCopy = desktopModelSettingsCopy(locale);
  const options = GENERATION_MODELS.filter(model => model.kind === kind);
  const listed = options.find(model => model.id === value);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const pickerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!pickerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const normalized = query.trim().toLowerCase();
  const grouped = providers.flatMap(provider => {
    const members = options.filter(model => {
      if (model.provider !== provider.id) return false;
      const label = modelCopy.modelLabel(model.label).toLowerCase();
      return (
        label.includes(normalized) ||
        model.id.toLowerCase().includes(normalized) ||
        provider.name.toLowerCase().includes(normalized)
      );
    });
    return members.length ? [{ key: provider.id, label: provider.name, members }] : [];
  });

  const displayLabel = listed ? modelCopy.modelLabel(listed.label) : en ? 'Choose a model' : '请选择模型';

  return (
    <div className='settings-row settings-model-row' data-model-select={kind}>
      <div className='settings-row-main'>
        <span className='settings-row-name'>{copy.defaultModel(kind)}</span>
        {listed && <span className='settings-row-desc'>{listed.id}</span>}
      </div>
      <div className='settings-row-control settings-model-control' ref={pickerRef}>
        <button
          id={id}
          type='button'
          className='settings-picker-trigger'
          aria-haspopup='listbox'
          aria-expanded={open}
          onClick={() => {
            setOpen(prev => !prev);
            setQuery('');
          }}
        >
          <span className='settings-picker-value' title={displayLabel}>
            {displayLabel}
          </span>
          <ChevronDown
            size={14}
            className={open ? 'settings-picker-chevron is-open' : 'settings-picker-chevron'}
            aria-hidden='true'
          />
        </button>

        {open && (
          <div className='settings-picker-popover' role='listbox' aria-label={copy.defaultModel(kind)}>
            <label className='settings-picker-search'>
              <Search size={13} aria-hidden='true' />
              <input
                type='search'
                autoFocus
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder={en ? 'Filter models…' : '搜索模型名称或 ID…'}
              />
            </label>
            <div className='settings-picker-list'>
              {grouped.map(group => (
                <div key={group.key} className='settings-picker-group'>
                  <div className='settings-picker-group-label'>{group.label}</div>
                  {group.members.map(model => {
                    const selected = model.id === value;
                    return (
                      <button
                        key={model.id}
                        type='button'
                        role='option'
                        aria-selected={selected}
                        className='settings-picker-option'
                        data-selected={selected || undefined}
                        onClick={() => {
                          onChange(model.id);
                          setOpen(false);
                        }}
                      >
                        <span className='settings-picker-option-text'>
                          <strong>{modelCopy.modelLabel(model.label)}</strong>
                          <small>{model.id}</small>
                        </span>
                        {selected && <Check size={14} className='settings-picker-check' aria-hidden='true' />}
                      </button>
                    );
                  })}
                </div>
              ))}
              {grouped.length === 0 && (
                <div className='settings-picker-empty'>{en ? 'No matching models' : '未找到匹配模型'}</div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export type SettingsPage =
  'general' | 'account' | 'agent' | 'services' | 'models' | 'resources' | 'browser' | 'diagnostics' | 'about';

export function SettingsModal({
  project,
  initial,
  intent,
  initialPage,
  onClose,
  onOpenCredits,
  onSaved,
  notify,
}: {
  project: Project;
  initial?: ProviderSettings;
  intent?: GenerationSetupIntent;
  initialPage?: SettingsPage;
  onClose: () => void;
  onOpenCredits?: (tab?: CreditsTab) => void;
  onSaved: (settings: ProviderSettings) => void;
  notify: (message: string) => void;
}) {
  const copy = useDesktopCopy();
  const locale = useDesktopLanguage()?.locale ?? 'en';
  const modelCopy = desktopModelSettingsCopy(locale);
  const providers: ProviderOption[] = [
    { id: 'openkino', name: copy.platformService },
    { id: 'local_cli', name: modelCopy.localCliProvider },
  ];
  const t = useDesktopMessage();
  const [provider, setProvider] = useState<ProviderSettings['provider']>(
    MOCK_PROVIDER_ENABLED && !intent && initial?.provider === 'mock' ? 'mock' : 'openkino',
  );
  const [accountVisited, setAccountVisited] = useState(initialPage === 'account');
  const [diagnosticsVisited, setDiagnosticsVisited] = useState(initialPage === 'diagnostics');
  const [imageModel, setImageModel] = useState(
    intent?.kind === 'image' ? intent.model : (initial?.imageModel ?? hostedGenerationConfig('image').model),
  );
  const [audioModel, setAudioModel] = useState(
    intent?.kind === 'audio' ? intent.model : (initial?.audioModel ?? hostedGenerationConfig('audio').model),
  );
  const [videoModel, setVideoModel] = useState(
    intent?.kind === 'video' ? intent.model : (initial?.videoModel ?? hostedGenerationConfig('video').model),
  );
  const [textModel, setTextModel] = useState(initial?.textModel ?? defaultConfig('text', true).model);
  const initialAgent = resolveDefaultAgentSelection(initial);
  const [agentSource, setAgentSource] = useState<AgentSource>(initialAgent.source);
  const [agentModel, setAgentModel] = useState(initialAgent.model);
  const [agentCachedModels, setAgentCachedModels] = useState<
    Partial<Record<AgentSource, { id: string; label: string }[]>>
  >({});
  const [asrStatus, setAsrStatus] = useState<LocalAsrModelStatus>();
  const [asrModel, setAsrModel] = useState<LocalAsrModelId>('base');
  const [asrBusy, setAsrBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState<SettingsPage>(initialPage ?? (intent ? 'models' : 'general'));
  const en = locale === 'en';
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [page]);
  useEffect(() => {
    if (page !== 'models' || !window.studio.localAsrModel) return;
    let active = true;
    void window.studio
      .localAsrModel({ action: 'status' })
      .then(status => {
        if (!active) return;
        setAsrStatus(status);
        setAsrModel(status.preferred);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [page]);
  useEffect(() => {
    if (page !== 'models' || !window.studio.localAsrModel) return;
    if (asrStatus?.state !== 'downloading' && asrStatus?.state !== 'verifying') return;
    let active = true;
    const timer = window.setInterval(() => {
      void window.studio
        .localAsrModel?.({ action: 'status' })
        .then(status => {
          if (active) setAsrStatus(status);
        })
        .catch(() => undefined);
    }, 600);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [page, asrStatus?.state]);
  useEffect(() => {
    if (page !== 'models' || agentSource === 'cloud' || !window.studio.agentInvoke) return;
    if (agentCachedModels[agentSource]) return;
    let active = true;
    void (
      window.studio.agentInvoke({ method: 'agentDefaults', source: agentSource, cachedOnly: true }) as Promise<{
        config?: AgentSessionConfig;
      }>
    )
      .then(defaults => {
        if (!active) return;
        const modelOption = defaults?.config?.options?.find(
          option => option.category === 'model' || option.id === 'model',
        );
        if (!modelOption?.values?.length) return;
        setAgentCachedModels(prev => ({
          ...prev,
          [agentSource]: modelOption.values.map(item => ({ id: item.value, label: item.name || item.value })),
        }));
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [page, agentSource]);
  const pageLabels = {
    general: t('settingsNav.general'),
    account: t('settingsNav.account'),
    agent: t('settingsNav.agent'),
    services: t('settingsNav.services'),
    models: t('settingsNav.models'),
    resources: t('settingsNav.resources'),
    browser: t('settingsNav.browser'),
    diagnostics: t('settingsNav.diagnostics'),
    about: t('settingsNav.about'),
  } as const;
  const chooseModel = (kind: 'image' | 'video' | 'audio' | 'text', model: string) => {
    if (kind === 'audio') setAudioModel(model);
    else if (kind === 'image') setImageModel(model);
    else if (kind === 'video') setVideoModel(model);
    else setTextModel(model);
    if (kind !== 'text') setProvider('openkino');
  };
  const agentSourceOption =
    AGENT_SOURCE_OPTIONS.find(option => option.source === agentSource) ?? AGENT_SOURCE_OPTIONS[0];
  const mergedAgentModels = (() => {
    const base = agentSourceOption.models;
    const cached = agentCachedModels[agentSource] ?? [];
    const seen = new Set<string>();
    const list: { id: string; label: string }[] = [];
    for (const item of [...base, ...cached]) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      list.push(item);
    }
    if (agentModel && !seen.has(agentModel)) list.push({ id: agentModel, label: agentModel });
    return list;
  })();
  const asrReady = asrModel === 'base' ? Boolean(asrStatus?.baseAvailable) : Boolean(asrStatus?.turboAvailable);
  const asrDownloadingCurrent =
    (asrStatus?.state === 'downloading' || asrStatus?.state === 'verifying') && asrStatus.model.id === asrModel;
  const asrPercent =
    asrStatus && asrStatus.totalBytes > 0
      ? Math.min(100, Math.round((asrStatus.downloadedBytes / asrStatus.totalBytes) * 100))
      : 0;
  const triggerAsrDownload = async () => {
    if (!window.studio.localAsrModel || asrBusy) return;
    setAsrBusy(true);
    try {
      setAsrStatus(await window.studio.localAsrModel({ action: 'download', model: asrModel }));
    } catch (error) {
      notify(String(error));
    } finally {
      setAsrBusy(false);
    }
  };
  const triggerAsrCancel = async () => {
    if (!window.studio.localAsrModel || asrBusy) return;
    setAsrBusy(true);
    try {
      setAsrStatus(await window.studio.localAsrModel({ action: 'cancel' }));
    } catch (error) {
      notify(String(error));
    } finally {
      setAsrBusy(false);
    }
  };
  return (
    <Modal title={copy.modelSettings} onClose={onClose}>
      <form
        className='form settings-form'
        onSubmit={async event => {
          event.preventDefault();
          if (saving) return;
          setSaving(true);
          try {
            const result = await window.studio.saveSettings({
              provider,
              imageModel,
              videoModel,
              audioModel,
              textModel,
              agentSource,
              agentModel,
            });
            if (window.studio.localAsrModel && (!asrStatus || asrModel !== asrStatus.preferred)) {
              setAsrStatus(await window.studio.localAsrModel({ action: 'prefer', model: asrModel }));
            }
            onSaved(result);
            notify(copy.settingsSaved);
          } catch (error) {
            notify(String(error));
          } finally {
            setSaving(false);
          }
        }}
      >
        <div className='settings-layout'>
          <nav className='settings-sidebar'>
            <div className='settings-nav-group'>
              <h3>{t('settingsNav.personal')}</h3>
              <button
                type='button'
                className='settings-nav-item'
                data-page='general'
                aria-current={page === 'general' ? 'page' : undefined}
                onClick={() => setPage('general')}
              >
                <Globe size={15} />
                {pageLabels.general}
              </button>
              <button
                type='button'
                className='settings-nav-item'
                data-page='account'
                aria-current={page === 'account' ? 'page' : undefined}
                onClick={() => {
                  setAccountVisited(true);
                  setPage('account');
                }}
              >
                <User size={15} />
                {pageLabels.account}
              </button>
            </div>
            <div className='settings-nav-group'>
              <h3>{t('settingsNav.advanced')}</h3>
              {(['agent', 'services', 'models', 'resources', 'browser'] as const).map((id, index) => {
                const Icon = [Bot, Plug, Sparkles, HardDriveDownload, Laptop][index];
                return (
                  <button
                    type='button'
                    key={id}
                    className='settings-nav-item'
                    data-page={id}
                    aria-current={page === id ? 'page' : undefined}
                    onClick={() => setPage(id)}
                  >
                    <Icon size={15} />
                    {pageLabels[id]}
                  </button>
                );
              })}
            </div>
            <div className='settings-nav-group'>
              <h3>{t('settingsNav.other')}</h3>
              <button
                type='button'
                className='settings-nav-item'
                data-page='diagnostics'
                aria-current={page === 'diagnostics' ? 'page' : undefined}
                onClick={() => {
                  setDiagnosticsVisited(true);
                  setPage('diagnostics');
                }}
              >
                <Activity size={15} />
                {pageLabels.diagnostics}
              </button>
              <button
                type='button'
                className='settings-nav-item'
                data-page='about'
                aria-current={page === 'about' ? 'page' : undefined}
                onClick={() => setPage('about')}
              >
                <Info size={15} />
                {pageLabels.about}
              </button>
            </div>
          </nav>
          <div className='settings-content'>
            <h2 className='settings-page-title'>{pageLabels[page]}</h2>
            <div className='settings-scroll' ref={scrollRef}>
              <section hidden={page !== 'general'} aria-label={pageLabels.general}>
                <DesktopLanguagePicker />
                <RemoteEditSettings projectId={project.id} projectName={project.name} />
                <GenerationApprovalSettings />
                <DesktopPowerSettings />
                <LaunchAtLoginSettings />
              </section>
              <section hidden={page !== 'account'} aria-label={pageLabels.account}>
                {(accountVisited || page === 'account') && (
                  <AccountSettings onOpenCredits={onOpenCredits} onOpenModels={() => setPage('models')} />
                )}
              </section>
              <section hidden={page !== 'agent'} aria-label={pageLabels.agent}>
                <RuntimeResourceSettings agents />
                <ExternalAgentPanel />
                <TurnWebhookSettings />
                <ExternalApprovalSettings />
              </section>
              <section hidden={page !== 'services'} aria-label={pageLabels.services}>
                <ConnectorSettings standalone />
              </section>
              <section hidden={page !== 'browser'} aria-label={pageLabels.browser}>
                <BrowserAccountsSettings />
              </section>
              <section hidden={page !== 'resources'} aria-label={pageLabels.resources}>
                <StorageSettings />
                <RuntimeResourceSettings />
              </section>
              <section hidden={page !== 'diagnostics'} aria-label={pageLabels.diagnostics}>
                {(diagnosticsVisited || page === 'diagnostics') && <DiagnosticsSettings />}
              </section>
              <section hidden={page !== 'about'} aria-label={pageLabels.about}>
                <AboutOpenKino />
              </section>
              <section hidden={page !== 'models'} aria-label={pageLabels.models} className='settings-models-page'>
                <div className='settings-models-section'>
                  <div className='settings-models-heading'>
                    <h3>{en ? 'Default generation models' : '默认生成模型'}</h3>
                    <p>
                      {en
                        ? 'Models preselected when creating new image, audio, video, or text nodes.'
                        : '新建图片、音频、视频或文本节点时默认选用的模型。'}
                    </p>
                  </div>
                  <div className='settings-card settings-models-card'>
                    <ModelSelect
                      kind='image'
                      value={imageModel}
                      providers={providers}
                      onChange={value => chooseModel('image', value)}
                    />
                    <ModelSelect
                      kind='audio'
                      value={audioModel}
                      providers={providers}
                      onChange={value => chooseModel('audio', value)}
                    />
                    <ModelSelect
                      kind='video'
                      value={videoModel}
                      providers={providers}
                      onChange={value => chooseModel('video', value)}
                    />
                    <ModelSelect
                      kind='text'
                      value={textModel}
                      providers={providers}
                      onChange={value => chooseModel('text', value)}
                    />
                  </div>
                </div>
                <div className='settings-models-section'>
                  <div className='settings-models-heading'>
                    <h3>{en ? 'Default speech transcription' : '默认语音转写模型'}</h3>
                    <p>
                      {en
                        ? 'Offline Whisper model used for audio/video transcription on this device.'
                        : '本机离线转写音视频字幕时默认使用的 Whisper 模型。'}
                    </p>
                  </div>
                  <div className='settings-card settings-models-card'>
                    <div className='settings-row settings-model-row' data-model-select='asr'>
                      <div className='settings-row-main'>
                        <span className='settings-row-name'>{en ? 'Transcription model' : '默认语音转写模型'}</span>
                        <span className='settings-row-desc settings-asr-meta'>
                          <span>{LOCAL_ASR_MODELS[asrModel].file}</span>
                          {asrStatus && (
                            <span className={asrReady ? 'settings-asr-badge is-ready' : 'settings-asr-badge'}>
                              {asrDownloadingCurrent
                                ? asrStatus.state === 'verifying'
                                  ? en
                                    ? 'Verifying…'
                                    : '校验中…'
                                  : en
                                    ? `Downloading ${asrPercent}%`
                                    : `下载中 ${asrPercent}%`
                                : asrReady
                                  ? en
                                    ? 'Ready'
                                    : '已就绪'
                                  : en
                                    ? 'Not downloaded'
                                    : '未下载'}
                            </span>
                          )}
                        </span>
                      </div>
                      <div className='settings-row-control settings-asr-control'>
                        <Select
                          aria-label={en ? 'Transcription model' : '默认语音转写模型'}
                          value={asrModel}
                          onChange={next => setAsrModel(next as LocalAsrModelId)}
                          options={[
                            {
                              value: 'base',
                              label: en ? 'Whisper Base (~148 MB · Fast)' : 'Whisper Base（~148 MB · 快速）',
                            },
                            {
                              value: 'large-v3-turbo',
                              label: en
                                ? 'Whisper Large v3 Turbo (~574 MB · Accurate)'
                                : 'Whisper Large v3 Turbo（~574 MB · 高精度）',
                            },
                          ]}
                        />
                        {asrStatus && !asrReady && !asrDownloadingCurrent && (
                          <button
                            type='button'
                            className='account-btn-ghost settings-asr-action'
                            disabled={asrBusy}
                            onClick={() => void triggerAsrDownload()}
                          >
                            <Download size={13} aria-hidden='true' />
                            {en ? 'Download' : '下载'}
                          </button>
                        )}
                        {asrDownloadingCurrent && (
                          <button
                            type='button'
                            className='account-btn-ghost settings-asr-action'
                            disabled={asrBusy}
                            onClick={() => void triggerAsrCancel()}
                          >
                            <X size={13} aria-hidden='true' />
                            {en ? 'Cancel' : '取消'}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
                <div className='settings-models-section'>
                  <div className='settings-models-heading'>
                    <h3>{en ? 'Default Creative Agent' : '默认创作 Agent'}</h3>
                    <p>
                      {en
                        ? 'Default Agent and model preselected on Home, empty projects, and new chats.'
                        : '在首页、空白项目和新建对话时默认选用的 Agent 与模型。'}
                    </p>
                  </div>
                  <div className='settings-card settings-models-card'>
                    <div className='settings-row settings-model-row' data-model-select='agent-source'>
                      <div className='settings-row-main'>
                        <span className='settings-row-name'>{en ? 'Default Agent' : '默认 Agent'}</span>
                        <span className='settings-row-desc'>
                          {agentSource === 'cloud' ? (en ? 'Cloud' : '云端') : en ? 'Local CLI' : '本机 CLI'}
                        </span>
                      </div>
                      <div className='settings-row-control settings-model-control'>
                        <Select
                          aria-label={en ? 'Default Agent' : '默认 Agent'}
                          value={agentSource}
                          onChange={next => {
                            const nextSource = next as AgentSource;
                            setAgentSource(nextSource);
                            const nextOpt =
                              AGENT_SOURCE_OPTIONS.find(option => option.source === nextSource) ??
                              AGENT_SOURCE_OPTIONS[0];
                            setAgentModel(
                              nextOpt.models[0]?.id ?? (nextSource === 'cloud' ? 'claude-sonnet-5-5' : 'acp-auto'),
                            );
                          }}
                          options={AGENT_SOURCE_OPTIONS.map(option => ({
                            value: option.source,
                            label:
                              option.source === 'cloud'
                                ? en
                                  ? 'OpenKino Cloud'
                                  : 'OpenKino 云端'
                                : option.source === 'claude-local'
                                  ? en
                                    ? 'Claude Code (Local)'
                                    : 'Claude Code（本机）'
                                  : option.source === 'codex-local'
                                    ? en
                                      ? 'Codex CLI (Local)'
                                      : 'Codex CLI（本机）'
                                    : en
                                      ? 'Antigravity CLI (Local)'
                                      : 'Antigravity CLI（本机）',
                          }))}
                        />
                      </div>
                    </div>
                    <div className='settings-row settings-model-row' data-model-select='agent-model'>
                      <div className='settings-row-main'>
                        <span className='settings-row-name'>{en ? 'Default Agent model' : '默认 Agent 模型'}</span>
                        <span className='settings-row-desc'>{agentModel}</span>
                      </div>
                      <div className='settings-row-control settings-model-control'>
                        <Select
                          aria-label={en ? 'Default Agent model' : '默认 Agent 模型'}
                          value={agentModel}
                          onChange={setAgentModel}
                          options={mergedAgentModels.map(item => ({
                            value: item.id,
                            label: item.label,
                          }))}
                        />
                      </div>
                    </div>
                  </div>
                </div>
                {MOCK_PROVIDER_ENABLED && (
                  <label>
                    <input
                      type='checkbox'
                      checked={provider === 'mock'}
                      onChange={event => setProvider(event.target.checked ? 'mock' : 'openkino')}
                    />
                    {en ? 'Use local simulation (no credits)' : '本地模拟（不消耗积分）'}
                  </label>
                )}
              </section>
            </div>
            {page === 'models' && (
              <footer className='settings-footer'>
                <button className='primary' disabled={saving}>
                  {saving ? copy.saving : copy.save}
                </button>
              </footer>
            )}
          </div>
        </div>
      </form>
    </Modal>
  );
}
