import { SUNO_CUSTOM_PARAMETERS } from '../../../../packages/shared/models/suno-parameters';
import { useEffect, useId, useState } from 'react';
import type { HostedField } from '../../../../packages/shared/models/capability';
import { desktopNodeComposerCopy } from '../../../../packages/shared/i18n/desktop-node-composer-copy';
import { useDesktopLanguage } from '../shared-ui/desktop-language';
import { Select } from '../shared-ui/Select';

/** Edits go through the parent shared command/quote flow, never direct provider calls. */
export function HostedParameterFields({
  model,
  mode,
  fields: all,
  value,
  onChange,
  disabled = false,
}: {
  model: string;
  mode: string;
  fields: readonly HostedField[];
  value: Record<string, unknown>;
  onChange: (value: Record<string, unknown>) => void | Promise<void>;
  disabled?: boolean;
}) {
  const copy = desktopNodeComposerCopy(useDesktopLanguage()?.locale ?? 'zh-CN');
  const id = useId();
  const fields = all.filter(
    field =>
      (field.key !== 'draft' || model.startsWith('openkino/')) &&
      (model !== 'openkino/suno' || mode === '歌词成曲' || !SUNO_CUSTOM_PARAMETERS.has(field.key)),
  );
  const audioField = fields.find(field => field.key === 'generate_audio' && field.type === 'boolean');
  const advancedFields = fields.filter(field => field !== audioField);
  const pickAdvanced = (source: Record<string, unknown>) => {
    const next: Record<string, unknown> = {};
    for (const field of advancedFields) {
      if (source[field.key] !== undefined) next[field.key] = source[field.key];
    }
    return next;
  };
  const advancedValue = pickAdvanced(value);
  const advancedOriginal = JSON.stringify(advancedValue);
  const [draft, setDraft] = useState(advancedValue),
    [applying, setApplying] = useState(false);
  useEffect(() => setDraft(pickAdvanced(value)), [model, mode, advancedOriginal]);
  const dirty = JSON.stringify(draft) !== advancedOriginal;
  const set = (key: string, next: unknown) => {
    setDraft(previous => {
      const copy = { ...previous };
      if (next === undefined) delete copy[key];
      else copy[key] = next;
      return copy;
    });
  };
  disabled = disabled || applying;
  if (!fields.length) return null;

  const setAudioImmediate = async (next: boolean) => {
    setApplying(true);
    try {
      await onChange({ ...value, generate_audio: next });
    } finally {
      setApplying(false);
    }
  };
  const applyAdvanced = async () => {
    const merged: Record<string, unknown> = { ...value };
    for (const field of advancedFields) {
      if (draft[field.key] === undefined) delete merged[field.key];
      else merged[field.key] = draft[field.key];
    }
    setApplying(true);
    try {
      await onChange(merged);
    } finally {
      setApplying(false);
    }
  };

  return (
    <>
      {audioField && (
        <div className='spec-section'>
          <div className='spec-section-head'>
            <span>{copy.hostedLabel(audioField.label, audioField.key)}</span>
          </div>
          <div
            className='spec-segmented'
            role='radiogroup'
            aria-label={copy.hostedLabel(audioField.label, audioField.key)}
          >
            <button
              type='button'
              role='radio'
              disabled={disabled}
              aria-checked={value.generate_audio !== false}
              className={value.generate_audio !== false ? 'chosen' : ''}
              onClick={() => setAudioImmediate(true)}
            >
              {copy.on}
            </button>
            <button
              type='button'
              role='radio'
              disabled={disabled}
              aria-checked={value.generate_audio === false}
              className={value.generate_audio === false ? 'chosen' : ''}
              onClick={() => setAudioImmediate(false)}
            >
              {copy.off}
            </button>
          </div>
        </div>
      )}
      {advancedFields.length > 0 && (
        <details className='hosted-parameters'>
          <summary>{copy.moreSettings}</summary>
          {model === 'mureka-song' && <p>{copy.murekaHint}</p>}
          {advancedFields.map(field => {
            const current = draft[field.key],
              inputId = id + field.key;
            return (
              <label key={field.key} htmlFor={inputId}>
                {copy.hostedLabel(field.label, field.key)}
                {field.key === 'consent' ? (
                  <input
                    id={inputId}
                    disabled={disabled}
                    type='checkbox'
                    checked={current === true}
                    onChange={e => set(field.key, e.target.checked)}
                  />
                ) : field.type === 'boolean' ? (
                  <Select
                    id={inputId}
                    size='sm'
                    disabled={disabled}
                    value={current === undefined ? '' : String(current)}
                    onChange={v => set(field.key, v === '' ? undefined : v === 'true')}
                    options={[
                      { value: '', label: copy.modelDefault },
                      { value: 'true', label: copy.on },
                      { value: 'false', label: copy.off },
                    ]}
                  />
                ) : field.type === 'select' ? (
                  <Select
                    id={inputId}
                    size='sm'
                    disabled={disabled}
                    value={
                      field.key === 'styles' && Array.isArray(current)
                        ? String(current[0] ?? '')
                        : String(current ?? '')
                    }
                    onChange={v => set(field.key, v === '' ? undefined : field.key === 'styles' ? [v] : v)}
                    options={[
                      { value: '', label: copy.modelDefault },
                      ...(field.options ?? []).map(option => ({
                        value: option,
                        label:
                          field.key === 'vocal_gender'
                            ? option === 'm'
                              ? copy.option('male')
                              : option === 'f'
                                ? copy.option('female')
                                : copy.option(option)
                            : copy.option(option),
                      })),
                    ]}
                  />
                ) : field.type === 'textarea' ? (
                  <textarea
                    id={inputId}
                    disabled={disabled}
                    maxLength={field.maxLength}
                    value={String(current ?? '')}
                    onChange={e => set(field.key, e.target.value || undefined)}
                  />
                ) : (
                  <input
                    id={inputId}
                    disabled={disabled}
                    type={field.type === 'number' ? 'number' : 'text'}
                    min={field.min}
                    max={field.max}
                    step={field.type === 'number' ? (Number.isInteger(field.min ?? 0) ? 1 : 'any') : undefined}
                    value={String(current ?? '')}
                    placeholder={copy.modelDefault}
                    onChange={e =>
                      set(
                        field.key,
                        e.target.value === ''
                          ? undefined
                          : field.type === 'number'
                            ? Number(e.target.value)
                            : e.target.value,
                      )
                    }
                  />
                )}
              </label>
            );
          })}
          {dirty && <p role='status'>{copy.unapplied}</p>}
          <button type='button' disabled={disabled || !dirty} onClick={() => void applyAdvanced()}>
            {applying ? copy.applying : copy.applySettings}
          </button>
        </details>
      )}
    </>
  );
}
