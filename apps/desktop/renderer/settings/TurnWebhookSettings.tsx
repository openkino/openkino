import { useEffect, useState } from 'react';
import { LoaderCircle, Webhook } from 'lucide-react';
import type { TurnWebhookStatus } from '../../../../packages/shared/ipc/turn-webhook';
import { SettingsRow } from '../canvas/SettingsRow';
import { useDesktopLanguage } from '../shared-ui/desktop-language';
import '../canvas/desktop-power.css';

/**
 * Settings → Agent: posts to a URL when a built-in Agent turn ends or waits on the user. The saved URL is write-only
 * here (the host never sends it back), because a webhook URL often carries its own token.
 */
export function TurnWebhookSettings() {
  const en = (useDesktopLanguage()?.locale ?? 'en') === 'en';
  const [status, setStatus] = useState<TurnWebhookStatus>();
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    let active = true;
    void window.studio.getTurnWebhook().then(
      next => {
        if (active) setStatus(next);
      },
      cause => {
        if (active) setError(cause instanceof Error ? cause.message : String(cause));
      },
    );
    return () => {
      active = false;
    };
  }, []);

  const save = async (input: { enabled?: boolean; url?: string }) => {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      setStatus(await window.studio.saveTurnWebhook(input));
      if (input.url !== undefined) setUrl('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  const title = en ? 'Turn webhook' : '回合结束通知（Webhook）';
  const hint = en
    ? 'POST a JSON notice to a URL when the built-in Agent finishes a turn or stops for your approval, so an external bot can react right away.'
    : '内置 Agent 完成一轮或停下等你确认时，向该 URL 发送 JSON 通知，方便外部 bot 立即接手。';
  const meta = !status
    ? en
      ? 'Reading…'
      : '读取中…'
    : !status.configured
      ? en
        ? 'No URL set'
        : '未设置 URL'
      : undefined;

  return (
    <section className='settings-provider settings-compact desktop-power-settings' aria-label={title}>
      <div className='settings-section-heading'>
        <h3>{title}</h3>
      </div>
      <SettingsRow icon={Webhook} name={title} meta={meta} hint={hint}>
        <button
          type='button'
          className='desktop-power-switch'
          role='switch'
          aria-label={title}
          aria-checked={status?.enabled === true}
          disabled={busy || !status || (!status.enabled && !status.configured)}
          onClick={() => void save({ enabled: !status?.enabled })}
        >
          {busy ? (
            <LoaderCircle size={18} className='spin' aria-hidden='true' />
          ) : (
            <span className='desktop-power-switch-track' aria-hidden='true'>
              <span />
            </span>
          )}
        </button>
      </SettingsRow>
      <div className='turn-webhook-form'>
        <input
          type='password'
          autoComplete='off'
          spellCheck={false}
          aria-label={en ? 'Webhook URL' : 'Webhook URL'}
          placeholder={
            status?.configured
              ? en
                ? 'URL saved — enter a new one to replace it'
                : '已保存 URL，输入新地址可替换'
              : 'https://example.com/hooks/openkino'
          }
          value={url}
          disabled={busy || !status}
          onChange={event => setUrl(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Enter' && url.trim()) {
              event.preventDefault();
              void save({ url: url.trim() });
            }
          }}
        />
        <button
          type='button'
          className='settings-service-primary'
          disabled={busy || !url.trim()}
          onClick={() => void save({ url: url.trim() })}
        >
          {en ? 'Save' : '保存'}
        </button>
        {status?.configured && (
          <button
            type='button'
            className='settings-service-pill'
            disabled={busy}
            onClick={() => void save({ url: '', enabled: false })}
          >
            {en ? 'Remove' : '移除'}
          </button>
        )}
      </div>
      {error && (
        <p className='settings-row-error' role='alert'>
          {error}
        </p>
      )}
    </section>
  );
}
