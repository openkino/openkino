import { resolveMediaUrl } from '../../../../packages/shared/media/media-url';
import { useRef, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { useDesktopMessage } from '../shared-ui/desktop-language';
import { Select } from '../shared-ui/Select';
import type { AgentAttachment, AgentUserReference } from '../../../../packages/shared/ipc/agent-chat-contract';
import type { MediaAsset, Project } from '../../../../packages/shared/ipc/types';
import {
  answerText,
  formatWidgetAnswers,
  type ReplyWidget,
  type WidgetField,
  type WidgetValue,
  type WidgetVisualOption,
} from '../../../../packages/shared/ipc/agent-widget';
import { readAttachment, type ComposerAttachment } from './AgentComposer';

type Submit = (text: string, attachments: AgentAttachment[], references: AgentUserReference[]) => void | Promise<void>;
/** Updates derive from the latest value, so clicks that land before a re-render all count. */
type Update = (next: (current: WidgetValue) => WidgetValue) => void;

const listOf = (value: WidgetValue) => (Array.isArray(value) ? value : value ? [value] : []);
const toggled = (value: WidgetValue, item: string) => {
  const list = listOf(value);
  return list.includes(item) ? list.filter(entry => entry !== item) : [...list, item];
};

const OTHER = '\u0000other';
const optionWidth = (label: string) =>
  [...label].reduce((total, char) => total + (char.charCodeAt(0) > 0x2e7f ? 2 : 1), 0);

/** A card's canvas node: named directly, or the node that holds the named asset. */
function cardSource(project: Project, option: WidgetVisualOption) {
  const node = option.nodeId
    ? project.nodes.find(item => item.id === option.nodeId)
    : option.assetId
      ? project.nodes.find(item => item.assetId === option.assetId)
      : undefined;
  const asset: MediaAsset | undefined = option.assetId
    ? project.assets[option.assetId]
    : node?.assetId
      ? project.assets[node.assetId]
      : undefined;
  return { node, asset, name: option.name || node?.title.trim() || asset?.name || option.value };
}

function CardMedia({ asset, media }: { asset?: MediaAsset; media?: string }) {
  const t = useDesktopMessage();
  if (asset?.kind === 'video')
    return (
      <video
        className='openkino-widget-media'
        src={resolveMediaUrl(asset.url)}
        muted
        preload='metadata'
        onMouseEnter={event => void event.currentTarget.play().catch(() => undefined)}
        onMouseLeave={event => {
          event.currentTarget.pause();
          event.currentTarget.currentTime = 0;
        }}
      />
    );
  if (asset?.kind === 'audio')
    return <audio className='openkino-widget-audio' src={resolveMediaUrl(asset.url)} controls preload='metadata' />;
  const url = asset?.kind === 'image' ? asset.url : media;
  return url ? (
    <img className='openkino-widget-media' src={resolveMediaUrl(url)} alt='' draggable={false} />
  ) : (
    <div className='openkino-widget-media openkino-widget-media-missing'>{t('agentWidget.noPreview')}</div>
  );
}

function Pills({
  field,
  value,
  other,
  disabled,
  onChange,
  onOther,
}: {
  field: Extract<WidgetField, { kind: 'single' | 'multi' }>;
  value: WidgetValue;
  other: string;
  disabled: boolean;
  onChange: Update;
  onOther(text: string): void;
}) {
  const t = useDesktopMessage();
  const picked = listOf(value);
  const toggle = (item: string) => onChange(current => (field.kind === 'single' ? item : toggled(current, item)));
  const options = field.allowOther
    ? [...field.options, { value: OTHER, label: field.otherLabel || t('agentWidget.other') }]
    : field.options;
  const stacked = field.options.some(option => optionWidth(option.label) > 28);
  return (
    <>
      <div
        className='openkino-widget-pills'
        data-kind={field.kind === 'single' ? 'radio' : 'checkbox'}
        data-layout={stacked ? 'stack' : undefined}
        role={field.kind === 'single' ? 'radiogroup' : 'group'}
      >
        {options.map(option => (
          <button
            key={option.value}
            type='button'
            className='openkino-widget-pill'
            disabled={disabled}
            aria-pressed={picked.includes(option.value)}
            onClick={() => toggle(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>
      {picked.includes(OTHER) && (
        <input
          className='openkino-widget-input openkino-widget-other'
          disabled={disabled}
          autoFocus
          value={other}
          placeholder={field.otherPlaceholder ?? ''}
          onChange={event => onOther(event.target.value)}
        />
      )}
    </>
  );
}

function Cards({
  field,
  project,
  value,
  disabled,
  onChange,
}: {
  field: Extract<WidgetField, { kind: 'visual' }>;
  project: Project;
  value: WidgetValue;
  disabled: boolean;
  onChange: Update;
}) {
  const picked = listOf(value);
  return (
    <div className='openkino-widget-cards' data-readonly={field.readonly || undefined}>
      {field.options.map(option => {
        const { asset, name } = cardSource(project, option);
        const selectable = !field.readonly && !disabled;
        return (
          <div
            key={option.value}
            className='openkino-widget-card'
            role={field.readonly ? undefined : 'button'}
            tabIndex={selectable ? 0 : undefined}
            aria-pressed={field.readonly ? undefined : picked.includes(option.value)}
            onClick={() => {
              if (selectable) onChange(current => (field.multiple ? toggled(current, option.value) : option.value));
            }}
            onKeyDown={event => {
              if (selectable && event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
                event.preventDefault();
                onChange(current => (field.multiple ? toggled(current, option.value) : option.value));
              }
            }}
          >
            <div className='openkino-widget-card-thumb'>
              <CardMedia asset={asset} media={option.media} />
            </div>
            <div className='openkino-widget-card-name'>{name}</div>
          </div>
        );
      })}
    </div>
  );
}

function NumberField({
  field,
  value,
  disabled,
  onChange,
}: {
  field: Extract<WidgetField, { kind: 'number' }>;
  value: WidgetValue;
  disabled: boolean;
  onChange: Update;
}) {
  const bounded =
    field.min !== undefined && field.max !== undefined && field.step > 0 && (field.max - field.min) / field.step <= 200;
  const steps = bounded
    ? Array.from(
        { length: Math.floor((field.max! - field.min!) / field.step) + 1 },
        (_, index) => +(field.min! + index * field.step).toFixed(6),
      )
    : [];
  return (
    <div className='openkino-widget-number'>
      {bounded ? (
        <Select
          className='openkino-widget-input'
          disabled={disabled}
          value={(value as string) ?? ''}
          placeholder='—'
          options={steps.map(step => ({ value: String(step), label: String(step) }))}
          onChange={next => onChange(() => next)}
        />
      ) : (
        <input
          className='openkino-widget-input'
          type='number'
          disabled={disabled}
          min={field.min}
          max={field.max}
          step={field.step}
          value={value ?? ''}
          onChange={event => {
            const next = event.target.value;
            onChange(() => next);
          }}
        />
      )}
      {field.unit && <span className='openkino-widget-unit'>{field.unit}</span>}
    </div>
  );
}

type FilesUpdate = (next: (current: ComposerAttachment[]) => ComposerAttachment[]) => void;

/** Reading is asynchronous: `onReading` counts batches still being read, which hold the form's Submit. */
function Files({
  field,
  files,
  disabled,
  onChange,
  onReading,
}: {
  field: Extract<WidgetField, { kind: 'files' }>;
  files: ComposerAttachment[];
  disabled: boolean;
  onChange: FilesUpdate;
  onReading(delta: number): void;
}) {
  const t = useDesktopMessage();
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className='openkino-widget-files' data-empty={!files.length || undefined}>
      {files.map(file => (
        <div key={file.id} className='openkino-widget-file' title={file.name}>
          {file.mimeType.startsWith('image/') ? (
            <img src={resolveMediaUrl(file.url)} alt='' />
          ) : (
            <span>{file.name}</span>
          )}
          {!disabled && (
            <button
              type='button'
              aria-label={t('agentWidget.removeFile')}
              onClick={() => onChange(current => current.filter(item => item.id !== file.id))}
            >
              <X aria-hidden='true' />
            </button>
          )}
        </div>
      ))}
      {!disabled && (field.multiple || !files.length) && (
        <button
          type='button'
          className='openkino-widget-file-add'
          aria-label={t('agentWidget.addFile')}
          onClick={() => input.current!.click()}
        >
          <Plus aria-hidden='true' />
        </button>
      )}
      <input
        ref={input}
        type='file'
        hidden
        accept={field.accept || undefined}
        multiple={field.multiple}
        onChange={event => {
          const chosen = [...event.target.files!];
          event.target.value = '';
          onReading(1);
          void Promise.all(chosen.map(readAttachment))
            .then(added => onChange(current => (field.multiple ? [...current, ...added] : added)))
            .finally(() => onReading(-1));
        }}
      />
    </div>
  );
}

const initialValue = (field: WidgetField): WidgetValue => {
  if (field.kind === 'single') return field.defaultValue;
  if (field.kind === 'text' || field.kind === 'textarea') return field.defaultValue || undefined;
  if (field.kind === 'number') return field.defaultValue === undefined ? undefined : String(field.defaultValue);
  return undefined;
};

/** A reply form: the agent's fields as controls; Submit sends the answers as the user's next message. */
export function AgentWidget({
  widget,
  project,
  interactive,
  onSubmit,
}: {
  widget: ReplyWidget;
  project: Project;
  interactive: boolean;
  onSubmit: Submit;
}) {
  const t = useDesktopMessage();
  const [values, setValues] = useState<Record<string, WidgetValue>>(() =>
    Object.fromEntries(widget.fields.map(field => [field.id, initialValue(field)])),
  );
  const [others, setOthers] = useState<Record<string, string>>({});
  const [files, setFiles] = useState<Record<string, ComposerAttachment[]>>({});
  const [reading, setReading] = useState(0);
  const [submitted, setSubmitted] = useState(false);
  const disabled = submitted || !interactive;
  const asking = widget.fields.filter(field => !(field.kind === 'visual' && field.readonly));

  const answerOf = (field: WidgetField) => {
    if (field.kind === 'files') return (files[field.id] ?? []).map(file => file.name).join(', ');
    const value = values[field.id];
    if ((field.kind === 'single' || field.kind === 'multi') && value !== undefined) {
      const picked = (Array.isArray(value) ? value : [value])
        .map(item => (item === OTHER ? (others[field.id]?.trim() ?? '') : item))
        .filter(Boolean);
      return answerText(field, field.kind === 'single' ? picked[0] : picked);
    }
    return answerText(field, value);
  };
  const answered = asking.map(field => ({ field, text: answerOf(field) }));
  // Required questions must be answered; a form with none still needs at least one answer, or Submit would send nothing.
  // Uploads still in progress block Submit: the answer would name files that do not exist yet.
  const ready =
    reading === 0 &&
    (asking.some(field => field.required)
      ? answered.every(({ field, text }) => !field.required || text.trim())
      : answered.some(({ text }) => text.trim()));

  const submit = () => {
    if (!ready || disabled) return;
    setSubmitted(true);
    const references: AgentUserReference[] = [];
    for (const field of asking) {
      if (field.kind !== 'visual') continue;
      const value = values[field.id];
      for (const item of Array.isArray(value) ? value : value ? [value] : []) {
        const option = field.options.find(entry => entry.value === item);
        const node = option && cardSource(project, option).node;
        if (node && !references.some(reference => reference.nodeId === node.id)) references.push({ nodeId: node.id });
      }
    }
    const attachments = Object.values(files)
      .flat()
      .map(({ name, mimeType, data }) => ({ name, mimeType, data }));
    void Promise.resolve(
      onSubmit(
        formatWidgetAnswers(answered.map(({ field, text }) => ({ label: field.label, value: text }))),
        attachments,
        references,
      ),
    ).catch(() => setSubmitted(false));
  };

  const update =
    (id: string): Update =>
    next =>
      setValues(current => ({ ...current, [id]: next(current[id]) }));
  const set = (id: string) => (value: WidgetValue) => update(id)(() => value);
  // An answered or superseded form folds away: the answer is the user's message below it.
  // Read-only result cards stay, since they were shown to be looked at.
  if (disabled) {
    const shown = widget.fields.filter(
      (field): field is Extract<WidgetField, { kind: 'visual' }> => field.kind === 'visual' && field.readonly,
    );
    return shown.length ? (
      <div className='openkino-widget' data-testid='agent-reply-widget' data-settled=''>
        {shown.map(field => (
          <div key={field.id} className='openkino-widget-question' data-field-kind='visual'>
            {field.label && <div className='openkino-widget-label'>{field.label}</div>}
            <Cards field={field} project={project} value={undefined} disabled onChange={() => undefined} />
          </div>
        ))}
      </div>
    ) : null;
  }
  return (
    <form
      className='openkino-widget'
      data-testid='agent-reply-widget'
      onSubmit={event => {
        event.preventDefault();
        submit();
      }}
    >
      {widget.title && <div className='openkino-widget-title'>{widget.title}</div>}
      {widget.fields.map(field => (
        <div key={field.id} className='openkino-widget-question' data-field-kind={field.kind}>
          {field.label && (
            <div className='openkino-widget-label'>
              {field.label}
              {field.required && <span className='openkino-widget-required'>*</span>}
            </div>
          )}
          {(field.kind === 'single' || field.kind === 'multi') && (
            <Pills
              field={field}
              value={values[field.id]}
              other={others[field.id] ?? ''}
              disabled={disabled}
              onChange={update(field.id)}
              onOther={text => setOthers(current => ({ ...current, [field.id]: text }))}
            />
          )}
          {field.kind === 'text' && (
            <input
              className='openkino-widget-input'
              type='text'
              inputMode={field.url ? 'url' : undefined}
              disabled={disabled}
              placeholder={field.placeholder}
              value={(values[field.id] as string) ?? ''}
              onChange={event => set(field.id)(event.target.value)}
            />
          )}
          {field.kind === 'textarea' && (
            <textarea
              className='openkino-widget-input'
              disabled={disabled}
              rows={field.rows}
              placeholder={field.placeholder}
              value={(values[field.id] as string) ?? ''}
              onChange={event => set(field.id)(event.target.value)}
            />
          )}
          {field.kind === 'number' && (
            <NumberField field={field} value={values[field.id]} disabled={disabled} onChange={update(field.id)} />
          )}
          {field.kind === 'files' && (
            <Files
              field={field}
              files={files[field.id] ?? []}
              disabled={disabled}
              onReading={delta => setReading(count => count + delta)}
              onChange={next => setFiles(current => ({ ...current, [field.id]: next(current[field.id] ?? []) }))}
            />
          )}
          {field.kind === 'visual' && (
            <Cards
              field={field}
              project={project}
              value={values[field.id]}
              disabled={disabled}
              onChange={update(field.id)}
            />
          )}
        </div>
      ))}
      {asking.length > 0 && (
        <div className='openkino-widget-actions'>
          <button type='submit' className='openkino-widget-submit' disabled={!ready}>
            {widget.submitLabel || t('agentWidget.submit')}
          </button>
        </div>
      )}
    </form>
  );
}
