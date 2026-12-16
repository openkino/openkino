import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, stat } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import type {
  AgentElicitation,
  AgentElicitationAnswer,
  AgentFormOption,
} from '../../../../packages/shared/ipc/agent-chat-contract';
import {
  agentReplyFormSchema,
  replyFormFileTypes,
  type AgentReplyFormItem,
  type AgentReplyFormRequest,
  type AgentReplyFormResult,
} from '../../../../packages/shared/ipc/agent-reply-form';
import type { MediaAsset, Project } from '../../../../packages/shared/ipc/types';

type FileField = Extract<AgentReplyFormRequest['fields'][number], { type: 'files' }>;
interface Options {
  dataRoot: string;
  project(id: string): Project;
  thumbnail(path: string): Promise<string | undefined>;
  chooseFiles(field: FileField): Promise<string[]>;
}
interface PendingForm {
  projectId: string;
  chatId: string;
  request: AgentReplyFormRequest;
  elicitation: AgentElicitation;
  values: Map<string, Map<string, AgentReplyFormItem>>;
}

/** Files and authority live here; the panel receives only form-scoped handles. */
export class AgentReplyForms {
  private readonly pending = new Map<string, PendingForm>();

  constructor(private readonly options: Options) {}

  async prepare(
    projectId: string,
    chatId: string,
    input: AgentReplyFormRequest,
    id: string = randomUUID(),
  ): Promise<AgentElicitation> {
    const request = agentReplyFormSchema.parse(input);
    const project = this.options.project(projectId);
    const elicitation: AgentElicitation = {
      id,
      message: request.message,
      requestedSchema: { type: 'object', properties: {}, required: request.fields.map(f => f.key) },
    };
    const form: PendingForm = { projectId, chatId, request, elicitation, values: new Map() };
    for (const field of request.fields) {
      const values = new Map<string, AgentReplyFormItem>();
      form.values.set(field.key, values);
      const candidates =
        field.type === 'preview'
          ? field.options
          : project.nodes
              .filter(
                node =>
                  node.assetId &&
                  field.accept.includes(project.assets[node.assetId]!.kind as FileField['accept'][number]),
              )
              .map(node => ({ nodeId: node.id }));
      const options = await Promise.all(
        candidates.map(async source => {
          let asset: MediaAsset;
          let value: string;
          let label: string;
          let item: AgentReplyFormItem;
          if ('nodeId' in source) {
            const node = project.nodes.find(node => node.id === source.nodeId);
            if (!node?.assetId) throw new Error(`Form node has no media: ${source.nodeId}`);
            asset = project.assets[node.assetId]!;
            value = node.id;
            label = node.title;
            item = { kind: 'node', nodeId: node.id, assetId: asset.id, path: asset.path };
          } else {
            asset = project.assets[source.assetId]!;
            if (!asset) throw new Error(`Form asset not found: ${source.assetId}`);
            value = asset.id;
            label = asset.name;
            item = { kind: 'asset', assetId: asset.id, path: asset.path };
          }
          values.set(value, item);
          return {
            value,
            label,
            ...(['image', 'video'].includes(asset.kind) ? { thumbnail: await this.options.thumbnail(asset.path) } : {}),
          };
        }),
      );
      elicitation.requestedSchema.properties[field.key] =
        field.type === 'preview'
          ? { type: 'preview', title: field.title, multiple: field.multiple, options }
          : { type: 'files', title: field.title, multiple: field.multiple, accept: field.accept, options };
    }
    this.pending.set(id, form);
    return elicitation;
  }

  private owned(chatId: string, id: string) {
    const form = this.pending.get(id);
    if (!form || form.chatId !== chatId) throw new Error(`Reply form ${id} does not belong to chat ${chatId}`);
    return form;
  }

  async pick(chatId: string, id: string, key: string, uploadedPaths?: string[]): Promise<AgentFormOption[]> {
    const form = this.owned(chatId, id);
    const field = form.request.fields.find(f => f.key === key);
    if (field?.type !== 'files') throw new Error(`Not a file field: ${key}`);
    const paths = uploadedPaths ?? (await this.options.chooseFiles(field));
    // The user may cancel/stop the form while the native dialog is open.
    this.owned(chatId, id);
    if (!field.multiple && paths.length > 1) throw new Error('This field accepts one file');
    return Promise.all(
      paths.map(async path => {
        const type = replyFormFileTypes[extname(path).toLowerCase() as keyof typeof replyFormFileTypes];
        if (!type || !field.accept.includes(type.kind)) throw new Error(`File type is not accepted: ${path}`);
        if (!(await stat(path)).isFile()) throw new Error(`Not a file: ${path}`);
        const value = randomUUID();
        const name = basename(path);
        form.values.get(key)!.set(value, { kind: 'file', name, mimeType: type.mime, path });
        return {
          value,
          label: name,
          ...(type.kind === 'image' || type.kind === 'video' ? { thumbnail: await this.options.thumbnail(path) } : {}),
        };
      }),
    );
  }

  async answer(chatId: string, id: string, answer: AgentElicitationAnswer): Promise<AgentReplyFormResult> {
    const form = this.owned(chatId, id);
    if (answer.action !== 'accept') return answer;
    const content: Record<string, AgentReplyFormItem | AgentReplyFormItem[]> = {};
    for (const key of Object.keys(answer.content))
      if (!form.values.has(key)) throw new Error(`Unknown form field: ${key}`);
    // Validate all user selections before copying any file.
    for (const field of form.request.fields) {
      const raw = answer.content[field.key];
      const array = field.type === 'files' || field.multiple;
      if (
        array
          ? !Array.isArray(raw) || raw.length === 0 || (!field.multiple && raw.length !== 1)
          : typeof raw !== 'string'
      )
        throw new Error(`Invalid selection for ${field.key}`);
      const selected = (Array.isArray(raw) ? raw : [raw]).map(value => {
        const item = form.values.get(field.key)!.get(value as string);
        if (!item) throw new Error(`Unknown selection for ${field.key}: ${String(value)}`);
        if (item.kind === 'node' || item.kind === 'asset') {
          const project = this.options.project(form.projectId);
          if (item.kind === 'node' && project.nodes.find(n => n.id === item.nodeId)?.assetId !== item.assetId)
            throw new Error(`Form node changed: ${item.nodeId}`);
          if (project.assets[item.assetId]?.path !== item.path) throw new Error(`Form asset changed: ${item.assetId}`);
        }
        return { ...item };
      });
      content[field.key] = array ? selected : selected[0]!;
    }
    const dir = join(this.options.dataRoot, 'agent', 'projects', form.projectId, 'chats', chatId, 'attachments');
    for (const selected of Object.values(content))
      for (const item of Array.isArray(selected) ? selected : [selected])
        if (item.kind === 'file') {
          const fileDir = join(dir, randomUUID());
          await mkdir(fileDir, { recursive: true, mode: 0o700 });
          const path = join(fileDir, basename(item.name));
          await copyFile(item.path, path);
          item.path = path;
        }
    return { action: 'accept', content };
  }

  release(id: string) {
    this.pending.delete(id);
  }
}
