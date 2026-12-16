import { useEffect, useState } from 'react';
import { BadgeCheck, CreditCard, LoaderCircle } from 'lucide-react';
import type { ExternalApprovalPolicy } from '../../../../packages/shared/ipc/external-approvals';
import { SettingsRow } from '../canvas/SettingsRow';
import { useDesktopLanguage } from '../shared-ui/desktop-language';
import '../canvas/desktop-power.css';

/** Settings → Agent: whether Agents connected over MCP may answer the built-in Agent's approval cards for the user. */
export function ExternalApprovalSettings() {
  const en = (useDesktopLanguage()?.locale ?? 'en') === 'en';
  const [policy, setPolicy] = useState<ExternalApprovalPolicy>();
  const [limit, setLimit] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    let active = true;
    void window.studio.getExternalApprovals().then(
      next => {
        if (!active) return;
        setPolicy(next);
        setLimit(String(next.maxCreditsPerCard));
      },
      cause => {
        if (active) setError(cause instanceof Error ? cause.message : String(cause));
      },
    );
    return () => {
      active = false;
    };
  }, []);

  const save = async (input: Partial<ExternalApprovalPolicy>) => {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const next = await window.studio.saveExternalApprovals(input);
      setPolicy(next);
      setLimit(String(next.maxCreditsPerCard));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  const title = en ? 'External Agent approvals' : '外部 Agent 代答审批';
  const toggle = (key: 'nonPaid' | 'paid', label: string) => (
    <button
      type='button'
      className='desktop-power-switch'
      role='switch'
      aria-label={label}
      aria-checked={policy?.[key] === true}
      disabled={busy || !policy}
      onClick={() => void save({ [key]: !policy?.[key] })}
    >
      {busy ? (
        <LoaderCircle size={18} className='spin' aria-hidden='true' />
      ) : (
        <span className='desktop-power-switch-track' aria-hidden='true'>
          <span />
        </span>
      )}
    </button>
  );
  const nonPaidName = en ? 'Non-paid cards' : '非付费卡片';
  const paidName = en ? 'Paid cards' : '付费卡片';
  const committedLimit = policy ? String(policy.maxCreditsPerCard) : '';

  return (
    <section className='settings-provider settings-compact desktop-power-settings' aria-label={title}>
      <div className='settings-section-heading'>
        <h3>{title}</h3>
      </div>
      <SettingsRow
        icon={BadgeCheck}
        name={nonPaidName}
        hint={
          en
            ? 'Agents connected over MCP (agent_chat_respond_approval) may approve or refuse cards that spend nothing: canvas edits and deletions, connector calls, and local agent tool permissions such as running commands. Each answer records the client that gave it.'
            : '允许通过 MCP 连接的 Agent（agent_chat_respond_approval）批准或拒绝不花钱的卡片：画布修改与删除、连接器调用、本地 Agent 的工具权限（例如执行命令）。每次答复都会记录是哪个客户端答的。'
        }
      >
        {toggle('nonPaid', nonPaidName)}
      </SettingsRow>
      <SettingsRow
        icon={CreditCard}
        name={paidName}
        hint={
          en
            ? 'Also allow cards that may spend credits. A card is approved only when it is fully quoted at or below the limit per card; anything else stays for you.'
            : '同时允许可能扣积分的卡片。只有报价完整且不超过单张上限的卡片才能被代为批准，其余仍需你本人确认。'
        }
      >
        {toggle('paid', paidName)}
      </SettingsRow>
      <div className='turn-webhook-form'>
        <label htmlFor='external-approval-limit'>{en ? 'Credit limit per card' : '单张积分上限'}</label>
        <input
          id='external-approval-limit'
          type='number'
          min={0}
          step={1}
          inputMode='numeric'
          value={limit}
          disabled={busy || !policy}
          onChange={event => setLimit(event.target.value)}
        />
        <button
          type='button'
          className='settings-service-primary'
          disabled={busy || !policy || limit.trim() === '' || limit === committedLimit}
          onClick={() => void save({ maxCreditsPerCard: Number(limit) })}
        >
          {en ? 'Save' : '保存'}
        </button>
      </div>
      {error && (
        <p className='settings-row-error' role='alert'>
          {error}
        </p>
      )}
    </section>
  );
}
