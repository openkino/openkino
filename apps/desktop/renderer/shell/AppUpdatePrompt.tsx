import { useCallback, useEffect, useRef, useState } from 'react';
import type { AppUpdateSnapshot, AppUpdateState } from '../../../../packages/shared/ipc/app-update';
import { useDesktopLanguage } from '../shared-ui/desktop-language';
import './app-update-prompt.css';

const copy = {
  en: {
    downloading: (version: string, percent: number) => `Downloading OpenKino ${version} (${percent}%)`,
    staging: (version: string) => `Preparing OpenKino ${version}…`,
    ready: (version: string) => `OpenKino ${version} is ready`,
    available: (version: string) => `OpenKino ${version} is available`,
    restart: 'Restart to update',
    download: 'Download',
    installing: (version: string) => `Restarting to install OpenKino ${version}…`,
    installFailed: 'Could not install the update',
    downloadFailed: 'Could not download the update',
    dismiss: 'Dismiss',
  },
  'zh-CN': {
    downloading: (version: string, percent: number) => `正在下载 OpenKino ${version}（${percent}%）`,
    staging: (version: string) => `正在准备 OpenKino ${version}…`,
    ready: (version: string) => `OpenKino ${version} 已就绪`,
    available: (version: string) => `新版本 v${version} 已发布`,
    restart: '重启更新',
    download: '下载新版',
    installing: (version: string) => `正在重启并安装 OpenKino ${version}…`,
    installFailed: '更新安装失败',
    downloadFailed: '更新下载失败',
    dismiss: '知道了',
  },
};

export function AppUpdatePrompt() {
  const text = copy[useDesktopLanguage()?.locale ?? 'en'];
  const [state, setState] = useState<AppUpdateState>();
  const [dismissed, setDismissed] = useState<AppUpdateState>();
  const [installError, setInstallError] = useState<string>();
  const [requesting, setRequesting] = useState(false);
  const latest = useRef<{ state?: AppUpdateState; revision: number }>({ revision: 0 });
  const installPending = useRef(false);
  const shownPromptRef = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (!state || (state.kind !== 'available' && state.kind !== 'ready')) return;
    const key = `${state.kind}:${state.version}`;
    if (shownPromptRef.current === key) return;
    shownPromptRef.current = key;
    void window.studio.trackEvent?.('update_prompt_shown', {
      kind: state.kind,
      version: state.version,
    });
  }, [state]);

  const show = useCallback((snapshot: AppUpdateSnapshot) => {
    latest.current = { state: snapshot.state, revision: latest.current.revision + 1 };
    setState(snapshot.state);
  }, []);

  useEffect(() => {
    const api = window.studio.appUpdate;
    let active = true;
    const revision = latest.current.revision;
    const unsubscribe = api.onChange(show);
    void api.status().then(snapshot => {
      if (active && revision === latest.current.revision) show(snapshot);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [show]);

  async function install() {
    const current = latest.current.state;
    if (installPending.current || !current || (current.kind !== 'ready' && current.kind !== 'available')) return;
    void window.studio.trackEvent?.('update_prompt_accepted', {
      kind: current.kind,
      version: current.version,
    });
    installPending.current = true;
    setRequesting(true);
    setInstallError(undefined);
    const revision = latest.current.revision;
    try {
      const snapshot = await window.studio.appUpdate.install();
      if (revision === latest.current.revision) show(snapshot);
    } catch (error) {
      setInstallError(error instanceof Error ? error.message : String(error));
    } finally {
      installPending.current = false;
      setRequesting(false);
    }
  }

  if (!state || dismissed === state) return null;
  if (state.kind === 'available')
    return (
      <div className='app-update-prompt app-update-ready'>
        <div className='app-update-row'>
          <span role='status'>{text.available(state.version)}</span>
          <button type='button' className='primary' disabled={requesting} onClick={() => void install()}>
            {text.download}
          </button>
          <button type='button' className='app-update-dismiss' onClick={() => setDismissed(state)}>
            {text.dismiss}
          </button>
        </div>
        {installError && (
          <div className='app-update-error-detail' role='alert'>
            {text.downloadFailed} · {installError}
          </div>
        )}
      </div>
    );
  if (state.kind === 'ready')
    return (
      <div className='app-update-prompt app-update-ready'>
        <div className='app-update-row'>
          <span role='status'>{text.ready(state.version)}</span>
          <button type='button' className='primary' disabled={requesting} onClick={() => void install()}>
            {text.restart}
          </button>
        </div>
        {installError && (
          <div className='app-update-error-detail' role='alert'>
            {text.installFailed} · {installError}
          </div>
        )}
      </div>
    );
  if (state.kind === 'error' && state.phase !== 'check')
    return (
      <div className='app-update-prompt app-update-error app-update-row'>
        <span role='alert'>
          {state.phase === 'install' ? text.installFailed : text.downloadFailed} · {state.message}
        </span>
        <button type='button' className='app-update-dismiss' onClick={() => setDismissed(state)}>
          {text.dismiss}
        </button>
      </div>
    );

  let message: string;
  switch (state.kind) {
    case 'downloading':
      message = text.downloading(state.version, state.percent);
      break;
    case 'staging':
      message = text.staging(state.version);
      break;
    case 'installing':
      message = text.installing(state.version);
      break;
    case 'checking':
    case 'disabled':
    case 'error':
    case 'idle':
    case 'up-to-date':
      return null;
    default:
      return null;
  }
  return (
    <div className='app-update-prompt' role='status'>
      {message}
    </div>
  );
}
