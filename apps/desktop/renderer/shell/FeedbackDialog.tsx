import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ExternalLink, X } from 'lucide-react';
import { useDesktopCopy, useDesktopLanguage } from '../shared-ui/desktop-language';

const LIMIT = 2000;
const GITHUB_ISSUES_URL = 'https://github.com/openkino/openkino/issues/new';

/** The tab strip's "feedback" dialog: direct cloud submission (with redacted logs) or local ZIP export. */
export function FeedbackDialog({ onClose }: { onClose: () => void }) {
  const copy = useDesktopCopy().shell;
  const english = useDesktopLanguage()?.locale === 'en';
  const [text, setText] = useState('');
  const [contact, setContact] = useState('');
  const [includeLogs, setIncludeLogs] = useState(true);
  const [screenshots, setScreenshots] = useState<string[]>([]);
  const [state, setState] = useState<
    | { kind: 'idle' | 'sending' | 'exporting' }
    | { kind: 'sent'; ticketId: string }
    | { kind: 'exported'; detail: string }
    | { kind: 'failed'; detail: string }
  >({ kind: 'idle' });

  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [onClose]);

  const busy = state.kind === 'sending' || state.kind === 'exporting';

  const sendCloud = async () => {
    if (!window.studio.submitFeedback) return exportZip();
    setState({ kind: 'sending' });
    try {
      const { ticketId } = await window.studio.submitFeedback({
        description: text,
        contact: contact.trim() || undefined,
        screenshots,
        includeLogs,
      });
      setState({ kind: 'sent', ticketId });
    } catch (error) {
      setState({ kind: 'failed', detail: error instanceof Error ? error.message : String(error) });
    }
  };

  const exportZip = async () => {
    setState({ kind: 'exporting' });
    try {
      setState({ kind: 'exported', detail: await window.studio.createFeedbackBundle(text, screenshots) });
    } catch (error) {
      setState({ kind: 'failed', detail: error instanceof Error ? error.message : String(error) });
    }
  };

  return createPortal(
    <div
      className='shell-feedback-backdrop'
      onPointerDown={event => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section className='shell-feedback' role='dialog' aria-modal='true' aria-labelledby='shell-feedback-title'>
        <header>
          <h2 id='shell-feedback-title'>{copy.feedback}</h2>
          <button type='button' className='shell-feedback-close' aria-label={copy.feedbackCancel} onClick={onClose}>
            <X size={18} />
          </button>
        </header>
        <label className='shell-feedback-field'>
          <span>
            {copy.feedbackDescription}
            <i aria-hidden='true'>*</i>
          </span>
          <textarea
            autoFocus
            required
            maxLength={LIMIT}
            value={text}
            placeholder={copy.feedbackPlaceholder}
            disabled={busy}
            onChange={event => setText(event.target.value)}
          />
          <small>
            {text.length}/{LIMIT}
          </small>
        </label>
        <label className='shell-feedback-field'>
          <span>{english ? 'Contact (optional)' : '联系方式（选填）'}</span>
          <input
            type='text'
            maxLength={200}
            value={contact}
            disabled={busy}
            placeholder={english ? 'Email, Discord, or WeChat for follow-up' : '邮箱、微信或 Discord，方便我们回复跟进'}
            onChange={event => setContact(event.target.value)}
          />
        </label>
        <div className='shell-feedback-box shell-feedback-shots'>
          <div>
            <strong>{copy.feedbackScreenshots}</strong>
            <small>
              {screenshots.length
                ? screenshots.map(file => file.split(/[\\/]/).pop()).join('、')
                : copy.feedbackScreenshotsHint}
            </small>
          </div>
          <button
            type='button'
            disabled={busy}
            onClick={async () => setScreenshots(await window.studio.pickFeedbackScreenshots())}
          >
            {copy.feedbackPickScreenshots}
          </button>
        </div>
        <label className='shell-feedback-box shell-feedback-optin'>
          <input
            type='checkbox'
            checked={includeLogs}
            disabled={busy}
            onChange={event => setIncludeLogs(event.target.checked)}
          />
          <span>
            {english
              ? 'Attach redacted diagnostic logs (local usernames and credentials are stripped automatically)'
              : '附带脱敏后的本机运行日志（自动剔除路径用户名与登录凭据，仅用于排查问题）'}
          </span>
        </label>
        {state.kind === 'sent' && (
          <p role='status' className='shell-feedback-result shell-feedback-success'>
            {english ? `Feedback sent. Reference: ${state.ticketId}` : `反馈已成功提交！工单编号：${state.ticketId}`}
          </p>
        )}
        {state.kind === 'exported' && (
          <p role='status' className='shell-feedback-result'>
            {copy.feedbackDone}
            {state.detail}
          </p>
        )}
        {state.kind === 'failed' && (
          <p role='alert' className='shell-feedback-result shell-feedback-error'>
            {copy.feedbackFailed}
            {state.detail}
          </p>
        )}
        <footer>
          <button
            type='button'
            className='shell-feedback-link'
            onClick={() => void window.studio.openAgentLink?.(GITHUB_ISSUES_URL)}
          >
            <span>GitHub Issues</span>
            <ExternalLink size={13} aria-hidden='true' />
          </button>
          <div className='shell-feedback-actions'>
            <button type='button' disabled={busy || !text.trim()} onClick={() => void exportZip()}>
              {state.kind === 'exporting'
                ? english
                  ? 'Exporting...'
                  : '导出中…'
                : english
                  ? 'Export ZIP'
                  : '导出本地 ZIP'}
            </button>
            <button
              type='button'
              className='shell-feedback-submit'
              disabled={busy || !text.trim()}
              onClick={() => void sendCloud()}
            >
              {state.kind === 'sending' ? (english ? 'Sending...' : '提交中…') : english ? 'Send feedback' : '发送反馈'}
            </button>
          </div>
        </footer>
      </section>
    </div>,
    document.body,
  );
}
