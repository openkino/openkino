import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type {
  CanvasNode,
  Command,
  GenerationConfig,
  GenerationReference,
  Project,
} from '../../../../packages/shared/ipc/types';
import { textAdmission, textReason } from '../../../../packages/shared/models/text-admission';
import { LOCAL_TEXT_MODELS, localTextCliOf } from '../../../../packages/shared/models/text-models';
import {
  normalizePromptDocument,
  promptDocumentText,
  hasPromptReferences,
} from '../../../../packages/shared/media/prompt-document';
import { desktopMessage } from '../../../../packages/shared/i18n/desktop-i18n';
import { promptNodeKindMessages } from '../generation/prompt-editor-model';
import type { Dispatch } from '../App';

type Edit = {
  step: 'check' | 'manage' | 'choose';
  revision: number;
  next?: GenerationConfig;
  remove: string[];
};

export function useTextSettings(
  project: Project,
  node: CanvasNode,
  config: GenerationConfig,
  prompt: string,
  incoming: GenerationReference[],
  locale: string,
  dispatch: Dispatch,
  menu: boolean,
  openMenu: () => void,
) {
  const text = node.kind === 'text';
  const en = locale === 'en';
  const mediaName = (id: string) => {
    const source = project.nodes.find(n => n.id === id);
    if (!source) return en ? 'Media' : '媒体';
    const kind = promptNodeKindMessages[source.kind];
    // A stock title comes from createNode in the project's original language.
    // Keep authored names verbatim, including names containing a number.
    return !source.title || source.title === desktopMessage('zh-CN', kind)
      ? desktopMessage(en ? 'en' : 'zh-CN', kind)
      : source.title;
  };
  const [status, setStatus] = useState<Record<string, boolean>>({});
  const [edit, setEdit] = useState<Edit>();
  const [issue, setIssue] = useState<'changed' | 'offline'>();
  const [busy, setBusy] = useState(false);
  const check = useRef<HTMLButtonElement>(null);
  const first = useRef<HTMLButtonElement>(null);
  const returning = useRef(false);
  const [attempt, setAttempt] = useState(0);
  const refresh = () => {
    setIssue(undefined);
    setAttempt(x => x + 1);
  };
  useEffect(() => {
    if (!text) return;
    let alive = true;
    const models = LOCAL_TEXT_MODELS.filter(m => menu || m.id === config.model);
    for (const { id, cli } of models)
      void window.studio
        .localCliMediaStatus(cli, 'text')
        .then(
          r => !!r.available,
          () => false,
        )
        .then(ok => {
          if (alive) setStatus(old => ({ ...old, [id]: ok }));
        });
    return () => {
      alive = false;
    };
  }, [attempt, text, config.model, menu, project.id, node.id]);
  useEffect(() => {
    setEdit(undefined);
    setIssue(undefined);
  }, [project.id, node.id, config.model]);
  useLayoutEffect(() => {
    if (edit) first.current?.focus();
    else if (returning.current) {
      returning.current = false;
      check.current?.focus();
    }
  }, [edit?.step]);
  const evaluate = (next: GenerationConfig) => textAdmission(next, prompt, incoming, status[next.model], locale);
  const result = text ? evaluate(config) : undefined;
  const message = issue ? textReason(issue, locale) : result?.message;
  const choose = (next: GenerationConfig) => {
    setIssue(undefined);
    setEdit({ step: 'choose', revision: project.revision, remove: [], next });
  };
  const close = () => {
    returning.current = true;
    setEdit(undefined);
  };
  const fail = (error: unknown) => {
    setIssue(String(error).includes('TEXT_ADMISSION_offline') ? 'offline' : 'changed');
    close();
  };
  const save = async () => {
    if (!edit || busy) return;
    setBusy(true);
    try {
      const commands: Command[] = [];
      if (edit.next) {
        const cli = localTextCliOf(edit.next.model);
        if (cli && !(await window.studio.localCliMediaStatus(cli, 'text').catch(() => undefined))?.available)
          throw Error('TEXT_ADMISSION_offline');
        commands.push({
          type: 'patch_node',
          id: node.id,
          patch: { config: edit.next },
          expectedConfig: node.config ?? null,
        });
      } else if (edit.remove.length) {
        commands.push({ type: 'delete_edges', ids: edit.remove });
        const doc = node.promptDocument;
        if (doc?.parts.some(part => part.type === 'reference' && edit.remove.includes(part.edgeId))) {
          const next = normalizePromptDocument({
            version: 1,
            parts: doc.parts.filter(part => part.type !== 'reference' || !edit.remove.includes(part.edgeId)),
          });
          commands.push({
            type: 'set_node_prompt',
            nodeId: node.id,
            prompt: promptDocumentText(next),
            promptDocument: hasPromptReferences(next) ? next : null,
            expected: { prompt: node.prompt ?? null, promptDocument: doc },
          });
        }
      }
      if (!commands.length) return;
      // A single revision check covers both model and incoming references, including concurrent renames.
      const saved = await dispatch(
        commands.length === 1 ? commands[0] : { type: 'batch', commands },
        {
          projectId: project.id,
          revision: edit.revision,
        },
        'propagate',
      );
      if (!saved) throw Error('TEXT_ADMISSION_changed');
      setIssue(undefined);
      close();
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  };
  const manage = edit?.step === 'manage';
  const selection = edit?.next && evaluate(edit.next);
  const view = !result ? null : edit ? (
    <div
      className='composer-blocker text-settings'
      data-testid='text-problems'
      role='group'
      aria-label={en ? 'Generation settings' : '生成设置'}
      onKeyDown={e => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          close();
        }
      }}
    >
      {edit.next ? (
        <span>
          {en ? 'Use model' : '使用模型'} ·{' '}
          {LOCAL_TEXT_MODELS.find(m => m.id === edit.next?.model)?.label ?? edit.next.model} {selection?.message}
        </span>
      ) : (
        <>
          <span>{message}</span>
          {result.conflicts.map((item, i) => {
            const selected = edit.remove.includes(item.edgeId);
            return (
              <button
                type='button'
                ref={i === 0 ? first : undefined}
                data-conflict
                key={item.edgeId}
                data-testid={manage ? 'remove-media' : undefined}
                aria-pressed={manage ? selected : undefined}
                onClick={() =>
                  setEdit({
                    ...edit,
                    step: 'manage',
                    remove: !manage
                      ? []
                      : selected
                        ? edit.remove.filter(x => x !== item.edgeId)
                        : [...edit.remove, item.edgeId],
                  })
                }
              >
                {manage ? (selected ? (en ? 'Keep' : '保留') : en ? 'Remove' : '移除') + ' · ' : ''}
                {mediaName(item.sourceNodeId)} {i + 1}
              </button>
            );
          })}
          {!manage && result.action === 'manage' && (
            <button type='button' data-testid='text-manage' onClick={() => setEdit({ ...edit, step: 'manage' })}>
              {en ? 'Manage references' : '管理引用'}
            </button>
          )}
        </>
      )}
      {(manage || edit.next) && (
        <button
          type='button'
          ref={edit.next ? first : undefined}
          data-testid='text-save'
          disabled={busy || (selection ? !selection.selectable : !edit.remove.length)}
          onClick={save}
        >
          {en ? 'Save' : '保存'}
        </button>
      )}
      <button type='button' data-testid='text-cancel' disabled={busy} onClick={close}>
        {en ? 'Cancel' : '取消'}
      </button>
    </div>
  ) : message && (issue || result.code !== 'empty' || incoming.length > 0) ? (
    <div className='composer-blocker' role='status'>
      <span>{message}</span>
      {result.action !== 'edit' && (
        <button
          type='button'
          data-testid='text-check'
          ref={check}
          onClick={() => {
            if (result.action === 'manage' && !issue)
              setEdit({ step: 'check', revision: project.revision, remove: [] });
            else {
              refresh();
              openMenu();
            }
          }}
        >
          {result.action === 'manage' && !issue
            ? en
              ? 'Check generation settings'
              : '检查生成设置'
            : en
              ? 'Choose model'
              : '选择模型'}
        </button>
      )}
    </div>
  ) : null;
  return {
    view,
    choose,
    fail,
    evaluate,
    block:
      text && (edit || issue || !result?.canSubmit) ? message || (en ? 'Finish editing settings' : '请先完成设置') : '',
  };
}
