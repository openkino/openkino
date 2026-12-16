import { useDesktopCopy } from '../shared-ui/desktop-language';
import { DesktopLanguagePicker } from '../shell/DesktopLanguagePicker';
import { desktopCopy, type DesktopCopy } from '../../../../packages/shared/i18n/desktop-copy';
import { useDesktopLanguage } from '../shared-ui/desktop-language';
import { resolveMediaUrl } from '../../../../packages/shared/media/media-url';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { HomeTaskOptions } from '../../../../packages/shared/domain/home-composer';
import { HomeAttachmentChips } from './HomeComposerTools';
import type { SkillDraft } from './skill-draft-consumer';
import { useHomeInspiration } from './home-inspiration';
import * as Menu from '@radix-ui/react-dropdown-menu';
import {
  ArrowLeft,
  ArrowUp,
  Clapperboard,
  Folder,
  FolderOpen,
  Gem,
  House,
  Layers,
  Mic,
  MonitorPlay,
  Paperclip,
  Plus,
  Scissors,
  Search,
  Settings2,
  Terminal,
  Trash2,
  UserRound,
  Workflow,
  type LucideIcon,
} from 'lucide-react';
import { DeletedProjects } from '../canvas/DeletedProjects';
import type { NativeAPI, ProviderSettings } from '../../../../packages/shared/ipc/types';
import { homeOnboardingKey, homeSkills } from './home-onboarding';
import { homeAgentModels, homeModelSources, type HomeAgentModel, type ReadyHomeModel } from './home-models';
import { AgentModelMenu } from '../agent-chat/AgentModelMenu';
import '../agent-chat/agent-chat.css';
import {
  AGENT_SOURCE_OPTIONS,
  resolveDefaultAgentSelection,
} from '../../../../packages/shared/ipc/agent-source-options';
import type {
  AgentChatActions,
  AgentChatState,
  AgentSessionConfig,
  AgentSessionModes,
  AgentSource,
} from '../../../../packages/shared/ipc/agent-chat-contract';
import { HomeOnboarding } from './HomeOnboarding';
import { HomeSources } from './HomeSources';
import type { SettingsPage } from '../settings/SettingsModal';
import { CloudRestoreDialog } from '../settings/CloudPanel';
import type { HomeSection } from '../canvas/window-navigation';
import { HomeAssets } from '../shell/HomeAssets';
import { HomeBanner } from '../shell/HomeBanner';
import { HomeCommunityMenu } from '../shell/HomeCommunityMenu';
import { HomePlugins } from '../shell/HomePlugins';
import { WindowDragStrip } from '../shell/WindowDragStrip';
import { ProjectActions, openProjectActions } from '../canvas/ProjectActions';
import openkinoMark from '../../../../assets/brand/openkino-mark.svg';
import './home.css';
import '../shell/home-shell.css';

type Props = {
  projectId: string;
  settings?: ProviderSettings;
  /** Which home page shows; the window keeps it across reloads. */
  section?: HomeSection;
  onSection?: (section: HomeSection) => void;
  pendingSkillDraft?: SkillDraft | null;
  onSkillDraftConsumed?: () => void;
  onModelSetup: () => void;
  onSettings?: (page?: SettingsPage) => void;
  onCredits?: () => void;
  onAccount?: () => void;
  onCloudRestore?: () => void;
  projects: Awaited<ReturnType<NativeAPI['listProjects']>>;
  ready: boolean;
  error: boolean;
  onRefresh: () => void;
  onSubmit: (text: string, model?: HomeAgentModel, options?: HomeTaskOptions) => Promise<boolean>;
  onNew: () => Promise<unknown>;
  onNewEdit?: () => Promise<unknown>;
  onOpen: (id: string) => Promise<unknown>;
  onDelete: (id: string) => Promise<boolean>;
};
const skillIcons: Record<(typeof homeSkills)[number]['id'], LucideIcon> = {
  'talking-head-edit': Mic,
  'screen-demo': MonitorPlay,
  'video-shot-breakdown': Scissors,
  'storyboard-film': Clapperboard,
};
const sameSource = (a?: HomeAgentModel, b?: HomeAgentModel) => a && b && a.source === b.source;

/** Project cards show the calendar day of the last edit (YYYY-MM-DD, local time). */
function projectDate(value: string) {
  const date = new Date(value);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function projectTime(value: string, now = new Date(), copy: DesktopCopy = desktopCopy('en')) {
  const minutes = Math.floor((now.getTime() - new Date(value).getTime()) / 60000);
  if (minutes < 1) return copy.editedNow;
  if (minutes < 60) return copy.editedMinutes(minutes);
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? copy.editedHours(hours) : copy.editedDays(Math.floor(hours / 24));
}
// Returning to the home page shows the last known availability at once and
// refreshes it in the background, instead of flashing every source as 检测中.
// The user's explicit model choice also survives leaving and returning to home.
const lastHomeStatus: {
  models: ReadyHomeModel[];
  sources?: string[];
  explicitModel?: HomeAgentModel;
  defaults: Partial<Record<AgentSource, AgentDefaults>>;
} = { models: [], defaults: {} };
/** What a new chat of an agent starts with (main process: its last options with the user's choices on top), shown and chosen without starting the agent. */
type AgentDefaults = { config?: AgentSessionConfig; modes?: AgentSessionModes };

export function Home({
  projectId,
  settings,
  section = 'home',
  onSection,
  pendingSkillDraft,
  onSkillDraftConsumed,
  onModelSetup,
  onSettings,
  onCredits,
  onAccount,
  onCloudRestore,
  projects,
  ready,
  error,
  onRefresh,
  onSubmit,
  onNew,
  onNewEdit,
  onOpen,
  onDelete,
}: Props) {
  const copy = useDesktopCopy();
  const english = useDesktopLanguage()?.locale === 'en';
  const [paths, setPaths] = useState<string[]>([]);
  const [dragging, setDragging] = useState(false);
  const [attachmentError, setAttachmentError] = useState('');
  const configuredAgent = resolveDefaultAgentSelection(settings);
  const configuredHomeModel: HomeAgentModel = homeAgentModels.find(
    item => item.source === configuredAgent.source && item.model === configuredAgent.model,
  ) ?? { source: configuredAgent.source, model: configuredAgent.model };
  const [model, setModel] = useState<HomeAgentModel>(() => lastHomeStatus.explicitModel ?? configuredHomeModel),
    [models, setModels] = useState<ReadyHomeModel[]>(() =>
      lastHomeStatus.models.length ? lastHomeStatus.models : homeAgentModels,
    ),
    [sources, setSources] = useState<string[] | undefined>(() => lastHomeStatus.sources);
  const [defaults, setDefaults] = useState(lastHomeStatus.defaults),
    [pickerRoot, setPickerRoot] = useState<HTMLElement | null>(null);
  const modelSelectionLock = useRef(false);
  const modelChoiceVersion = useRef(0);
  const previousDefaultKey = useRef(`${configuredAgent.source}\0${configuredAgent.model}`);
  useEffect(() => {
    const nextKey = `${configuredAgent.source}\0${configuredAgent.model}`;
    if (previousDefaultKey.current === nextKey) return;
    previousDefaultKey.current = nextKey;
    lastHomeStatus.explicitModel = undefined;
    modelChoiceVersion.current += 1;
    setModel(configuredHomeModel);
  }, [configuredAgent.source, configuredAgent.model]);
  const [cloudRestoreOpen, setCloudRestoreOpen] = useState(false);
  const [projectQuery, setProjectQuery] = useState('');
  const [projectView, setProjectView] = useState<'all' | 'trash'>('all');
  const content = useRef<HTMLDivElement>(null);
  const backToTop = () => content.current!.scrollTo({ top: 0, behavior: 'smooth' });
  const [modelStatus, setModelStatus] = useState(''),
    [account, setAccount] = useState(''),
    [magpieIcon, setMagpieIcon] = useState<string | null>(null);
  const inspectModels = async () =>
    (await window.studio.agentInvoke!({ method: 'listChatSummaries' })) as {
      source: HomeAgentModel['source'];
      model: string;
    }[];
  const applyModels = (chats: { source: HomeAgentModel['source']; model: string }[]) => {
    const available = homeAgentModels;
    const validChat = chats.find(chat => AGENT_SOURCE_OPTIONS.some(option => option.source === chat.source));
    const selected =
      lastHomeStatus.explicitModel ?? (settings?.agentSource ? configuredHomeModel : validChat) ?? configuredHomeModel;
    setModels(available);
    lastHomeStatus.models = available;
    lastHomeStatus.sources = homeModelSources(available);
    setSources(lastHomeStatus.sources);
    setModel(selected);
    setModelStatus('');
    return selected;
  };
  useEffect(() => {
    let active = true;
    let refreshSequence = 0;
    const refresh = () => {
      const sequence = ++refreshSequence;
      const choiceVersion = modelChoiceVersion.current;
      void inspectModels()
        .then(value => {
          if (
            active &&
            sequence === refreshSequence &&
            choiceVersion === modelChoiceVersion.current &&
            !modelSelectionLock.current
          )
            applyModels(value);
        })
        .catch(() => {
          if (
            active &&
            sequence === refreshSequence &&
            choiceVersion === modelChoiceVersion.current &&
            !modelSelectionLock.current
          )
            applyModels([]);
        });
    };
    refresh();
    window.addEventListener('focus', refresh);
    void window.studio
      .getMagpieIcon?.()
      .then(value => {
        if (active) setMagpieIcon(value);
      })
      .catch(() => {});
    let unsubscribe: (() => void) | undefined;
    if (onAccount) {
      const readAccount = () => {
        void window.studio
          .platformCommand?.({ action: 'account' })
          .then(value => {
            if (active) setAccount(value.email ?? '');
          })
          .catch(() => {});
      };
      readAccount();
      unsubscribe = window.studio.onPlatformAccountChanged?.(readAccount);
    }
    return () => {
      active = false;
      window.removeEventListener('focus', refresh);
      unsubscribe?.();
    };
  }, [projectId, onAccount]);
  const source = model?.source;
  const modelName = model && copy.agentSources[model.source];
  const keepDefaults = (of: AgentSource, value: AgentDefaults) => {
    lastHomeStatus.defaults = { ...lastHomeStatus.defaults, [of]: value };
    setDefaults(lastHomeStatus.defaults);
  };
  // Every local agent's options load once in the background, so switching agents in the menu shows them at once.
  useEffect(() => {
    for (const { source: each } of AGENT_SOURCE_OPTIONS)
      if (each !== 'codex-local' && !lastHomeStatus.defaults[each]?.config) {
        void (window.studio.agentInvoke!({ method: 'agentDefaults', source: each }) as Promise<AgentDefaults>)
          .then(value => keepDefaults(each, value))
          .catch(() => undefined);
      }
    let active = true;
    let pending = false;
    const refreshCodex = async () => {
      if (pending) return;
      pending = true;
      try {
        const read = (cachedOnly: boolean) =>
          window.studio.agentInvoke!({
            method: 'agentDefaults',
            source: 'codex-local',
            cachedOnly,
          }) as Promise<AgentDefaults>;
        if (!lastHomeStatus.defaults['codex-local']?.config) {
          const cached = await read(true);
          if (active && cached.config) keepDefaults('codex-local', cached);
        }
        const latest = await read(false);
        if (active) keepDefaults('codex-local', latest);
      } catch (error) {
        console.warn('Codex catalog refresh failed', error);
      } finally {
        pending = false;
      }
    };
    void refreshCodex();
    const onFocus = () => {
      void refreshCodex();
    };
    window.addEventListener('focus', onFocus);
    return () => {
      active = false;
      window.removeEventListener('focus', onFocus);
    };
  }, []);
  // The same menu as the panel's; its choices become what the new chat starts with.
  const menuState: AgentChatState | undefined = model && {
    sessionId: 'home',
    source: model.source,
    model: model.model,
    messages: [],
    running: false,
    ...defaults[model.source],
  };
  const menuActions = {
    selectSource: (next: AgentSource, id: string) => {
      modelChoiceVersion.current++;
      lastHomeStatus.explicitModel = { source: next, model: id };
      setModel(lastHomeStatus.explicitModel);
    },
    setConfigOption: async (id: string, value: string) => {
      await window.studio.agentInvoke!({ method: 'setDefaultConfig', source: source!, id, value });
      const current = lastHomeStatus.defaults[source!]!;
      keepDefaults(source!, {
        ...current,
        config: {
          options: current.config!.options.map(option =>
            option.id === id ? { ...option, currentValue: value } : option,
          ),
        },
      });
    },
    setMode: async (modeId: string) => {
      await window.studio.agentInvoke!({ method: 'setDefaultMode', source: source!, modeId });
      const current = lastHomeStatus.defaults[source!]!;
      keepDefaults(source!, { ...current, modes: { ...current.modes!, currentModeId: modeId } });
    },
  } as AgentChatActions;
  const [draft, setDraft] = useState(() => {
    try {
      return localStorage.getItem('openkino:home-draft') ?? '';
    } catch {
      return '';
    }
  });
  const [busy, setBusy] = useState(false),
    lock = useRef(false),
    input = useRef<HTMLTextAreaElement>(null);
  const [focused, setFocused] = useState(false);
  const inspiration = useHomeInspiration(focused || draft.length > 0 || paths.length > 0 || busy, copy.inspiration);
  // Prewarm Studio + hidden editor view while on Home so opening Video editing feels instant.
  const hasEdit = Boolean(onNewEdit);
  const editorWarmed = useRef(false);
  useEffect(() => {
    if (section !== 'home' || !hasEdit || editorWarmed.current || !window.studio.videoEditor) return;
    const timer = window.setTimeout(() => {
      editorWarmed.current = true;
      void window.studio.videoEditor?.({ action: 'warm' }).catch(() => {
        editorWarmed.current = false;
      });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [section, hasEdit]);
  // Auto-grow the multi-line composer box so longer prompts stay readable without clipping.
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(Math.max(el.scrollHeight, 76), 196)}px`;
  }, [draft]);
  const change = (text: string) => {
    setDraft(text);
    try {
      localStorage.setItem('openkino:home-draft', text);
    } catch {
      /* Preserve live draft. */
    }
  };
  useEffect(() => {
    if (!pendingSkillDraft) return;
    change(pendingSkillDraft.prompt);
    onSection?.('home');
    onSkillDraftConsumed?.();
    requestAnimationFrame(() => input.current?.focus());
  }, [pendingSkillDraft]);
  const perform = async (action: () => Promise<unknown>) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      await action();
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  /** Hands a task to the chosen model; true once it is handed off. */
  const send = async (text: string, files: string[], name?: string) => {
    try {
      const current = applyModels(await inspectModels());
      setModelStatus('');
      if (!(await onSubmit(text, current, { paths: files, ...(name ? { name } : {}) }))) return false;
      try {
        localStorage.setItem(homeOnboardingKey, 'done');
      } catch {
        /* Already handed off. */
      }
      return true;
    } catch {
      setModelStatus(copy.modelsCheckFailed);
      return false;
    }
  };
  const submit = () =>
    perform(async () => {
      if (!draft.trim() || modelSelectionLock.current) return;
      if (await send(draft.trim(), paths)) {
        change('');
        setPaths([]);
      }
    });
  const addPaths = (incoming: string[]) => {
    setPaths(previous => {
      const next = [...new Set([...previous, ...incoming])];
      return next;
    });
    setAttachmentError('');
  };
  const pasteFiles = async (files: File[]) => {
    if (busy || !files.length) return;
    try {
      addPaths(await window.studio.prepareClipboardAttachments());
    } catch (error) {
      setAttachmentError(copy.pasteFilesFailed + (error as Error).message);
    }
  };
  const pickFiles = async () => {
    try {
      addPaths(await window.studio.pickImportFiles());
    } catch {
      setAttachmentError(copy.pickFilesFailed);
    }
  };
  const shell = copy.shell;
  const projectCard = (project: Props['projects'][number]) => (
    <div
      key={project.id}
      className='home-project-item'
      data-current={project.id === projectId || undefined}
      onContextMenu={openProjectActions}
    >
      <button
        className='home-project-card'
        disabled={busy}
        aria-label={copy.openProject(project.name)}
        onClick={() => void perform(() => onOpen(project.id))}
      >
        <div className='home-project-cover' data-empty={!project.thumbnailAssetId || undefined}>
          {!project.thumbnailAssetId && <Workflow size={32} strokeWidth={1.6} aria-hidden='true' />}
          {project.thumbnailAssetId && (
            <img
              src={resolveMediaUrl(`studio-media://asset/${encodeURIComponent(project.thumbnailAssetId)}`)}
              alt=''
              onError={event => {
                event.currentTarget.hidden = true;
              }}
            />
          )}
        </div>
        <strong title={project.name}>{project.name}</strong>
        <time dateTime={project.updatedAt} title={projectTime(project.updatedAt, new Date(), copy)}>
          {projectDate(project.updatedAt)}
        </time>
      </button>
      <ProjectActions id={project.id} name={project.name} onDelete={onDelete} />
    </div>
  );
  const newProjectCard = (
    <button className='home-project-card home-new' disabled={busy} onClick={() => void perform(onNew)}>
      <div className='home-project-cover'>
        <Plus size={20} aria-hidden='true' />
        <span>{shell.startCreating}</span>
      </div>
      <small>{shell.startCreatingHint}</small>
    </button>
  );
  const projectStatus = (
    <>
      {!ready && <p role='status'>{copy.projectLoading}</p>}
      {error && (
        <p role='alert'>
          {copy.projectLoadFailed} <button onClick={onRefresh}>{copy.reloadProjects}</button>
        </p>
      )}
    </>
  );
  const query = projectQuery.trim().toLocaleLowerCase();
  const searchBox = (
    <label className='home-search'>
      <Search size={16} aria-hidden='true' />
      <input
        type='search'
        value={projectQuery}
        placeholder={shell.searchProjects}
        aria-label={shell.searchProjects}
        onChange={event => setProjectQuery(event.target.value)}
      />
    </label>
  );
  const matching = query ? projects.filter(project => project.name.toLocaleLowerCase().includes(query)) : projects;
  const nav: { id: HomeSection; label: string; icon: LucideIcon }[] = [
    { id: 'home', label: shell.navHome, icon: House },
    { id: 'projects', label: shell.navProjects, icon: Layers },
    { id: 'assets', label: shell.navAssets, icon: Folder },
    { id: 'plugins', label: shell.navPlugins, icon: Terminal },
  ];
  return (
    <main
      className='home home-shell openkino-agent-theme'
      ref={setPickerRoot}
      aria-label={copy.homeLabel}
      data-window-hidden={inspiration.hidden}
    >
      <aside className='home-sidebar'>
        <WindowDragStrip />
        <button
          type='button'
          className='home-sidebar-brand'
          aria-label='OpenKino'
          onClick={() => {
            onSection?.('home');
            content.current?.scrollTo({ top: 0, behavior: 'smooth' });
          }}
        >
          <img src={openkinoMark} alt='' aria-hidden='true' />
          <span className='home-sidebar-wordmark'>
            <span className='home-sidebar-wordmark-open'>Open</span>
            <span className='home-sidebar-wordmark-kino'>Kino</span>
          </span>
        </button>
        <nav aria-label={shell.navLabel}>
          {nav.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type='button'
              aria-current={section === id ? 'page' : undefined}
              onClick={() => {
                onSection?.(id);
                content.current?.scrollTo({ top: 0 });
              }}
            >
              <Icon size={20} aria-hidden='true' />
              <span>{label}</span>
            </button>
          ))}
        </nav>
        <div className='home-sidebar-footer'>
          {onCredits && (
            <button type='button' className='home-sidebar-row' data-testid='home-open-credits' onClick={onCredits}>
              <Gem size={20} aria-hidden='true' />
              <span>{english ? 'Credits' : '积分中心'}</span>
            </button>
          )}
          {onSettings && (
            <button type='button' className='home-sidebar-row' onClick={() => onSettings()}>
              <Settings2 size={20} aria-hidden='true' />
              <span>{shell.settings}</span>
            </button>
          )}
          <HomeCommunityMenu english={english} />
          <DesktopLanguagePicker compact />
          {onAccount && (
            <button
              type='button'
              className='home-sidebar-row home-account'
              aria-label={account ? copy.account(account) : copy.signInToAccount}
              title={account || copy.signInToAccount}
              onClick={onAccount}
            >
              <span className='home-avatar'>{account ? account[0].toUpperCase() : <UserRound size={13} />}</span>
              <span>{account || copy.signInToAccount}</span>
            </button>
          )}
        </div>
      </aside>
      <div className='home-content' ref={content}>
        {section === 'home' && (
          <>
            <HomeBanner english={english} onTryModel={() => void perform(onNew)} busy={busy} />
            <div className='home-hero-cards' data-has-edit={onNewEdit ? 'true' : undefined}>
              <button
                type='button'
                className='home-hero-card'
                title={shell.startCreatingHint}
                disabled={busy}
                onClick={() => void perform(onNew)}
              >
                <span className='home-hero-icon'>
                  <Plus size={22} aria-hidden='true' />
                </span>
                <strong>{shell.newCanvas}</strong>
              </button>
              {onNewEdit && (
                <button
                  type='button'
                  className='home-hero-card home-hero-edit'
                  title={copy.videoEditing}
                  disabled={busy}
                  onClick={() => void perform(onNewEdit)}
                >
                  <span className='home-hero-icon' aria-hidden='true'>
                    <svg className='home-hero-clapper' viewBox='0 0 64 50' width='56' height='44' fill='none'>
                      <rect className='home-hero-clapper-body' x='6' y='13' width='52' height='33' rx='8' />
                      <path
                        className='home-hero-clapper-top'
                        d='M6 12C6 7.58 9.58 4 14 4H50C54.42 4 58 7.58 58 12V16H6V12Z'
                      />
                      <path
                        className='home-hero-clapper-stripe'
                        d='M18 4L13 16H20L25 4H18ZM33 4L28 16H35L40 4H33ZM48 4L43 16H50L55 4H48Z'
                      />
                      <path
                        className='home-hero-clapper-play'
                        d='M27.5 24.4C27.5 23.15 28.88 22.4 29.93 23.07L39.6 29.17C40.58 29.79 40.58 31.21 39.6 31.83L29.93 37.93C28.88 38.6 27.5 37.85 27.5 36.6V24.4Z'
                      />
                    </svg>
                  </span>
                  <strong>{copy.videoEditing}</strong>
                </button>
              )}
              <button
                type='button'
                className='home-hero-card home-hero-import'
                title={shell.importLocalHint}
                disabled={busy}
                onClick={() => void pickFiles().then(() => input.current?.focus())}
              >
                <span className='home-hero-icon' aria-hidden='true'>
                  <svg className='home-hero-folder' viewBox='0 0 64 50' width='56' height='44' fill='none'>
                    <path
                      className='home-hero-folder-back'
                      d='M6 10.5C6 6.91 8.91 4 12.5 4H24.2C26.15 4 27.99 4.88 29.22 6.39L31.4 9.08C32.16 10.02 33.3 10.56 34.5 10.56H51.5C55.09 10.56 58 13.47 58 17.06V39.5C58 43.09 55.09 46 51.5 46H12.5C8.91 46 6 43.09 6 39.5V10.5Z'
                    />
                    <rect className='home-hero-folder-front' x='6' y='14.5' width='52' height='31.5' rx='7.5' />
                    <rect className='home-hero-folder-ridge' x='12' y='17.5' width='40' height='1.5' rx='0.75' />
                  </svg>
                </span>
                <strong>{shell.importLocal}</strong>
              </button>
            </div>
            <div className='home-composer-shell'>
              <form
                className={`home-composer openkino-agent-composer-surface${dragging ? ' home-composer-dragging' : ''}`}
                onDragOver={event => {
                  if (!Array.from(event.dataTransfer.types).includes('Files')) return;
                  event.preventDefault();
                  event.dataTransfer.dropEffect = busy ? 'none' : 'copy';
                  setDragging(!busy);
                }}
                onDragLeave={event => {
                  if (!event.currentTarget.contains(event.relatedTarget as Node)) setDragging(false);
                }}
                onDrop={async event => {
                  event.preventDefault();
                  setDragging(false);
                  if (busy) return;
                  try {
                    const incoming = await Promise.all(
                      Array.from(event.dataTransfer.files, file => Promise.resolve(window.studio.getPathForFile(file))),
                    );
                    if (incoming.some(path => !path)) throw new Error('missing path');
                    addPaths(incoming);
                  } catch {
                    setAttachmentError(copy.dropFilesFailed);
                  }
                }}
                onSubmit={event => {
                  event.preventDefault();
                  void submit();
                }}
              >
                <div className='home-input-wrap'>
                  {inspiration.active && (
                    <span className='home-typing-placeholder' aria-hidden='true'>
                      {inspiration.text}
                      <i />
                    </span>
                  )}
                  <textarea
                    ref={input}
                    aria-label={copy.creativeTask}
                    placeholder={inspiration.active ? '' : inspiration.sentence}
                    aria-description={copy.fillSuggestion}
                    onFocus={() => setFocused(true)}
                    onBlur={() => setFocused(false)}
                    value={draft}
                    disabled={busy}
                    onChange={event => change(event.target.value)}
                    onPaste={event => {
                      const files = Array.from(event.clipboardData.files);
                      if (!files.length) return;
                      event.preventDefault();
                      void pasteFiles(files);
                    }}
                    onKeyDown={event => {
                      if (
                        event.key === 'Tab' &&
                        !event.shiftKey &&
                        !event.altKey &&
                        !event.ctrlKey &&
                        !event.metaKey &&
                        !event.nativeEvent.isComposing &&
                        !draft &&
                        !paths.length
                      ) {
                        event.preventDefault();
                        change(inspiration.sentence);
                        return;
                      }
                      if (
                        event.key === 'Enter' &&
                        !event.shiftKey &&
                        !event.nativeEvent.isComposing &&
                        event.keyCode !== 229
                      ) {
                        event.preventDefault();
                        void submit();
                      }
                    }}
                  />
                </div>
                <HomeAttachmentChips
                  paths={paths}
                  busy={busy}
                  remove={path => {
                    setPaths(paths.filter(item => item !== path));
                    setAttachmentError('');
                  }}
                />
                <div className='home-composer-footer openkino-agent-composer-footer'>
                  <div
                    className='openkino-agent-composer-status'
                    style={models.length ? undefined : { display: 'none' }}
                  >
                    {menuState && (
                      <AgentModelMenu
                        state={menuState}
                        actions={menuActions}
                        sourceOptions={AGENT_SOURCE_OPTIONS}
                        container={pickerRoot}
                      />
                    )}
                  </div>
                  <Menu.Root modal={false}>
                    <Menu.Trigger asChild>
                      <button
                        type='button'
                        className='openkino-agent-composer-tool home-tool-button'
                        aria-label={copy.addAttachments}
                        disabled={busy}
                      >
                        <Plus size={16} aria-hidden='true' />
                      </button>
                    </Menu.Trigger>
                    <Menu.Portal container={pickerRoot}>
                      <Menu.Content
                        className='openkino-agent-menu'
                        side='top'
                        align='end'
                        sideOffset={6}
                        collisionPadding={12}
                      >
                        <Menu.Item className='openkino-agent-menu-item' onSelect={() => void pickFiles()}>
                          <Paperclip aria-hidden='true' />
                          <span className='openkino-agent-menu-label-text'>{copy.addFiles}</span>
                        </Menu.Item>
                      </Menu.Content>
                    </Menu.Portal>
                  </Menu.Root>
                  <button
                    type='submit'
                    className='openkino-agent-btn-send home-send'
                    aria-label={copy.sendNewProject}
                    disabled={busy || !draft.trim()}
                  >
                    <ArrowUp size={16} aria-hidden='true' />
                  </button>
                </div>
                {modelStatus && (
                  <span className='home-model-error' role='alert'>
                    {modelStatus}
                  </span>
                )}
                {attachmentError && (
                  <span className='home-model-error' role='alert'>
                    {attachmentError}
                  </span>
                )}
              </form>
              <div className='home-composer-strip'>
                <div className='home-skills' aria-label={copy.skillShortcuts}>
                  {homeSkills.map((skill, index) => {
                    const Icon = skillIcons[skill.id];
                    return (
                      <button
                        key={skill.id}
                        disabled={busy}
                        onClick={() => {
                          change(english ? copy.homeSkillPrompts[index] : skill.prompt);
                          input.current?.focus();
                        }}
                      >
                        <span className='home-skill-icon'>
                          <Icon aria-hidden='true' />
                        </span>
                        {copy.agentStarters[index][0]}
                      </button>
                    );
                  })}
                </div>
                <HomeSources magpieIcon={magpieIcon} onExternalAgent={() => onSettings?.('agent')} />
              </div>
            </div>
            <section className='home-projects' aria-label={shell.recentProjects}>
              <div className='home-section-heading'>
                <h2>{shell.recentProjects}</h2>
                {searchBox}
              </div>
              <div className='home-project-grid'>{(query ? matching : projects.slice(0, 8)).map(projectCard)}</div>
              {query && !matching.length && <p className='home-page-note'>{shell.noProjectMatch}</p>}
              {projectStatus}
            </section>
          </>
        )}
        {section === 'projects' && (
          <section className='home-page home-projects' aria-label={shell.allProjects}>
            <header className='home-page-header'>
              {projectView === 'trash' ? (
                <h1>
                  <button
                    type='button'
                    className='home-page-back'
                    aria-label={shell.allProjects}
                    onClick={() => setProjectView('all')}
                  >
                    <ArrowLeft size={18} aria-hidden='true' />
                  </button>
                  {shell.trash}
                </h1>
              ) : (
                <h1>{shell.allProjects}</h1>
              )}
              {projectView === 'all' && (
                <>
                  {searchBox}
                  <button type='button' className='home-page-action' onClick={() => setProjectView('trash')}>
                    <Trash2 size={16} aria-hidden='true' />
                    {shell.trash}
                  </button>
                  <button
                    type='button'
                    className='home-page-action'
                    onClick={() => (onCloudRestore ? onCloudRestore() : setCloudRestoreOpen(true))}
                  >
                    <FolderOpen size={16} aria-hidden='true' />
                    {copy.restoreCloud}
                  </button>
                </>
              )}
            </header>
            {projectView === 'trash' ? (
              <DeletedProjects page onRefresh={onRefresh} />
            ) : (
              <>
                <div className='home-project-grid'>
                  {!query && newProjectCard}
                  {matching.map(projectCard)}
                </div>
                {query && !matching.length && <p className='home-page-note'>{shell.noProjectMatch}</p>}
                {projectStatus}
              </>
            )}
          </section>
        )}
        {section === 'assets' && <HomeAssets projectId={projectId} onOpen={id => perform(() => onOpen(id))} />}
        {section === 'plugins' && (
          <HomePlugins
            onSettings={onSettings && (() => onSettings('models'))}
            onExternalAgent={() => onSettings?.('agent')}
          />
        )}
      </div>
      <HomeOnboarding
        sources={sources}
        modelName={modelName}
        busy={busy}
        onModelSetup={onModelSetup}
        onCompose={() => input.current?.focus()}
      />
      {cloudRestoreOpen && (
        <CloudRestoreDialog
          onClose={() => setCloudRestoreOpen(false)}
          onRestored={async id => {
            setCloudRestoreOpen(false);
            await onOpen(id);
          }}
        />
      )}
    </main>
  );
}
