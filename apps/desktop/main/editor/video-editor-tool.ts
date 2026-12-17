// The Agent's editing tools: edit nodes on the canvas, each a film folder edited through Studio (packages/film).
// Reads and writes go through the same FilmHost routes the editor page uses, so the Agent and the user share one film.
import { z } from 'zod';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import { canvasNodeLink } from '../../../../packages/shared/domain/canvas-link';
import type { CreateFromNodesOptions } from './edit-nodes';
import type { EditorSelection } from './film-editor-view';
import type { TimelineAccess } from './timeline-commit';
import type { FilmOp } from './film-host';

export type ToolResult = {
  content: Array<{ type: 'text'; text: string } | { type: 'image'; mimeType: string; data: string }>;
  isError?: boolean;
  structuredContent?: Record<string, unknown>;
};
export type EditNodeListing = {
  nodeId: string;
  title: string;
  open: boolean;
  exports: number;
  durationSeconds?: number;
  clips?: number;
};

export interface VideoEditorToolHost {
  agentFocus?(projectId: string, editNodeId: string): void;
  /** The edit node the user has open in this project, if any. */
  openEditNode(projectId: string): string | undefined;
  /** Live selection and playhead in the editor view when this edit node is open. */
  editorSelection?(projectId: string, editNodeId: string): EditorSelection | null | undefined;
  listEdits(projectId: string, scoped?: boolean): EditNodeListing[];
  listLibrary?(options?: { category?: string; query?: string; limit?: number }): Promise<unknown>;
  addLibraryItem?(projectId: string, editNodeId: string, itemPath: string): Promise<unknown>;
  createFromNodes(
    projectId: string,
    nodeIds: string[],
    options: CreateFromNodesOptions,
  ): Promise<{ nodeId: string; title: string }>;
  addCanvasMedia(
    projectId: string,
    editNodeId: string,
    nodeIds: string[],
  ): Promise<{ added: string[]; alreadyPresent: string[]; skipped: string[] }>;
  readFilm(
    projectId: string,
    editNodeId: string,
    access?: TimelineAccess,
  ): Promise<{ rev: string; doc: unknown; problems?: string[] }>;
  applyOps(
    projectId: string,
    editNodeId: string,
    base: string,
    ops: FilmOp[],
    access?: TimelineAccess,
  ): Promise<{ rev: string; rebased: boolean; note?: string }>;
  exportFilm(projectId: string, editNodeId: string, access?: TimelineAccess): Promise<unknown>;
  captureWebpageStill?(
    projectId: string,
    editNodeId: string,
    input: WebpageStillRequest,
    signal: AbortSignal,
    validate: () => void,
  ): Promise<unknown>;
  renderWebpageVideo?(
    projectId: string,
    editNodeId: string,
    input: WebpageVideoRequest,
    signal: AbortSignal,
    validate: () => void,
  ): Promise<unknown>;
  open(projectId: string, editNodeId: string): Promise<void>;
}

const nodeId = z.string().min(1).max(200);
const operationId = z
  .string()
  .min(1)
  .max(200)
  .optional()
  .describe('Stable edit ID. Send it to read_edit to check the receipt after a lost reply.');
const editNodeId = nodeId
  .optional()
  .describe('Edit node to work on. Omit to use the one the user has open, or the only edit node in the project.');
const webpageTargetSchema = z.object({
  editNodeId: nodeId,
  nodeId,
  expectedVersion: z.string().regex(/^[a-f0-9]{64}$/),
});

export const editNodeToolSchemas = {
  list_edits: z.object({}).strict(),
  list_edit_library: z
    .object({
      category: z
        .enum([
          'all',
          'text',
          'transition',
          'transitions',
          'effect',
          'effects',
          'layer',
          'layers',
          'filter',
          'filters',
          'sticker',
          'stickers',
          'sound',
          'sounds',
          'music',
        ])
        .default('text')
        .describe(
          'Component category: text (editable titles, name cards, lower thirds, chapter & end cards), transition, effect, layer, sticker, sound, or all.',
        ),
      query: z
        .string()
        .max(100)
        .optional()
        .describe('Optional search keyword (e.g. lower, chapter, end, title, bubble).'),
      limit: z.number().int().min(1).max(100).default(40).optional(),
    })
    .strict(),
  add_edit_library_item: z
    .object({
      editNodeId,
      itemPath: z
        .string()
        .regex(/^openfilm\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_.-]+)+$/)
        .refine(v => !v.includes('..'), 'Invalid path')
        .describe(
          'Built-in component path returned by list_edit_library, e.g. openfilm/text/lower-simple or openfilm/text/chapter.',
        ),
    })
    .strict(),
  create_from_nodes: z
    .object({
      nodeIds: z.array(nodeId).min(1).max(500),
      title: z.string().min(1).max(200).optional(),
      order: z
        .enum(['input', 'spatial'])
        .default('spatial')
        .describe('Media order: spatial canvas reading order (default), or the order of nodeIds as supplied.'),
      compositionWidth: z
        .number()
        .int()
        .min(2)
        .max(7680)
        .multipleOf(2)
        .optional()
        .describe(
          "Film width in pixels (even), with compositionHeight, e.g. 1920×1080 for 16:9 or 1080×1920 for 9:16. Omitted: the first picture's shape, long side at most 1920.",
        ),
      compositionHeight: z
        .number()
        .int()
        .min(2)
        .max(7680)
        .multipleOf(2)
        .optional()
        .describe('Film height in pixels (even), with compositionWidth.'),
      unplacedNodeIds: z
        .array(nodeId)
        .max(500)
        .optional()
        .describe(
          "Nodes among nodeIds (or their groups' members) that join the film's assets/ without landing on a track: music or shots you will place yourself with apply_edit.",
        ),
    })
    .strict(),
  add_canvas_media: z.object({ nodeIds: z.array(nodeId).min(1).max(500), editNodeId }).strict(),
  read_edit: z
    .object({
      editNodeId,
      operationId,
      exportId: nodeId.optional().describe('Original export operationId to look up in this project.'),
    })
    .strict(),
  apply_edit: z
    .object({
      editNodeId,
      operationId,
      base: z
        .string()
        .regex(/^[0-9a-f]{16}$/)
        .describe('rev from read_edit (or the last apply_edit) the ops were planned against.'),
      ops: z
        .array(z.object({ op: z.string() }).passthrough())
        .min(1)
        .max(500)
        .describe('Studio ops, applied in order as one edit.'),
    })
    .strict(),
  export_edit: z
    .object({
      editNodeId,
      operationId: nodeId.optional().describe('Stable export ID for this project. Reuse on retry.'),
      base: z
        .string()
        .regex(/^[0-9a-f]{16}$/)
        .optional()
        .describe('Timeline rev from read_edit or apply_edit.'),
    })
    .strict(),
  capture_webpage_still: webpageTargetSchema
    .extend({
      viewport: z
        .object({ width: z.number().int().min(1).max(3840), height: z.number().int().min(1).max(2160) })
        .strict()
        .optional(),
    })
    .strict(),
  render_webpage_video: webpageTargetSchema.strict(),
  open_edit: z.object({ editNodeId: nodeId }).strict(),
};

type WebpageStillRequest = z.infer<typeof editNodeToolSchemas.capture_webpage_still>;
type WebpageVideoRequest = z.infer<typeof editNodeToolSchemas.render_webpage_video>;
type EditNodeToolName = keyof typeof editNodeToolSchemas;

const OPS = `Ops (Studio's own edit format; clip and track are ids/indexes from read_edit, times in seconds):
- {op:"insert", clip:{src:"assets/<file>" | "saved/...", time:[in,out], attrs?, overrides?}, at, track:n | {insert:n}} — add a clip from the film's assets/ or an editable component from add_edit_library_item; track {insert:n} makes a new track at n (track 0 is on top).
- {op:"remove", clip} · {op:"move", clip, at, track?} · {op:"split", clip, left:{...}, right:{...}}
- {op:"props", edits:[{clip, prop, value}]} — prop: at, start/end (trim in source seconds), volume, speed, gainDb, fade ([in,out] seconds), box ({x,y,w,h}), overrides, track, …; value null removes it.
- {op:"track", track, field:"locked"|"hidden"|"muted", value} (a caption track with hidden:true is not exported; set hidden:false only when the user wants those captions in the film) · {op:"stage", w, h} (film size) · {op:"captions", at, captions:{src:"captions/name.vtt", kind?:"captions"|"subtitles", srclang?, label?}} — or pass timed SRT text as text with optional name; Studio converts it to a WebVTT file and applies the same caption-track op · {op:"keyframes", set}`;

const editNodeToolDescriptions: Record<EditNodeToolName, string> = {
  list_edits: "List this project's edit nodes: nodeId, title, whether the user has it open, export count and length.",
  list_edit_library:
    "List the editor's built-in transparent, timeline-editable components (text/title cards, lower thirds, chapter cards, end cards, transitions, effects, filters). Prefer these over rendering code videos so every card stays visible and manually editable on the user's timeline.",
  add_edit_library_item:
    "Add a built-in transparent editable component (from list_edit_library) into an edit node's saved/ folder and return its clip descriptor and editableProps. Place it on its own track above the video via apply_edit insert, setting text/colors via clip.overrides so the user can adjust timing, position, text and style directly in the editor.",
  create_from_nodes:
    "Create an edit node (a film) from canvas video/image/audio or a group. Every medium is linked into the film's assets/; all but unplacedNodeIds land on tracks as a rough assembly: pictures end to end on the first track, standalone audio on its own track from 0, in spatial reading order by default (order=input keeps nodeIds order). Continue with read_edit → apply_edit → export_edit. Opening the editor is optional.",
  add_canvas_media:
    "Add canvas video/image/audio nodes (or a group's media) to an edit node's assets/ without placing them; the same action as the user's 加入剪辑. Place them afterwards with apply_edit insert. editNodeId omitted: the open edit, or the only one.",
  read_edit:
    "Read an edit node's film: stage size, tracks and their clips (id, src, at, time [in,out], speed, volume, …), media (local path, probed width/height/duration, and hasTranscript for each internal clip), sources (linked canvas source nodeIds), captionTracks (each caption track's index, src, label, hidden, exported, autoTranscript, cueCount; only visible caption tracks are burned into export_edit, and caption tracks Studio makes from speech transcripts start hidden), rev (the revision apply_edit plans against), and editorSelection for a live window. Name editNodeId for saved project data in the background. Include operationId for an apply_edit receipt or exportId for an export receipt. Without exportId, a prior unnumbered export of this revision is reported to its original active binding.",
  apply_edit: `Apply ops to an edit node's film as one edit, against base (rev from read_edit). Studio checks every op; pass editNodeId and a stable operationId. Stale timelines, changed sources, locks and open drafts block publication. Read again before revising the plan. Returns the new rev; the canvas card updates. Keep video footage, editable title/text cards (from add_edit_library_item), captions ({op:"captions", at:0, text:"<SRT>", name:"Captions", captions:{label:"Captions"}}), and audio on separate timeline tracks so the user can see and adjust every layer in the editor.\n${OPS}`,
  export_edit:
    'Render a snapshot to MP4 and publish once to the original project. Name editNodeId, base and a stable operationId for background work. After a lost reply, use read_edit with exportId equal to that operationId. A built result can be published by repeating the exact request. A conflict needs review. Unnumbered calls reuse the same export on this binding and revision. Check read_edit after losing the reply. Use a new operationId only for an intentional new export.',
  capture_webpage_still:
    "Render a saved canvas webpage at its initial viewport and add one PNG to the named edit node's assets/. Read the webpage version first. Place it with apply_edit insert when requested.",
  render_webpage_video:
    "Render a standalone custom code animation (e.g. Three.js or custom data graphic) to a silent MP4 in the named edit node's assets/. NEVER use this to composite or re-render footage, speech captions, or standard title/text cards into one baked MP4: always edit footage, title cards (list_edit_library → add_edit_library_item → apply_edit), transitions and captions natively on separate tracks in the edit node so the user can inspect and manually adjust them on the timeline. Allowed exception: a dedicated data-HUD report export explicitly specified by a loaded Skill (such as openkino-video-report's 9:16 vertical telemetry/fluctuation HUD report video), paired with original audio on the edit timeline.",
  open_edit:
    "Open the edit node's editor for the user when explicitly requested. Reading, editing and exporting work without opening it.",
};

export const editorToolNames = new Set(Object.keys(editNodeToolSchemas));

export function editorToolCatalog(): Tool[] {
  return Object.entries(editNodeToolSchemas).map(([name, schema]) => ({
    name,
    description: editNodeToolDescriptions[name as EditNodeToolName],
    inputSchema: z.toJSONSchema(schema, { target: 'draft-7', io: 'input' }) as Tool['inputSchema'],
  }));
}

export function editorToolWrites(name: string): boolean {
  return !['list_edits', 'list_edit_library', 'read_edit'].includes(name);
}

const text = (value: unknown): ToolResult => ({
  content: [{ type: 'text', text: JSON.stringify(value) }],
  structuredContent: value as Record<string, unknown>,
});

/** Which edit node a call means: the named one, the open one, or the only one. */
export function resolveEditNode(
  host: VideoEditorToolHost,
  projectId: string,
  requested: string | undefined,
  scoped = false,
): string {
  const edits = host.listEdits(projectId, scoped);
  if (requested) {
    if (!edits.some(edit => edit.nodeId === requested))
      throw new Error(
        `没有这个剪辑节点：${requested}。可用：${JSON.stringify(edits.map(({ nodeId, title }) => ({ nodeId, title })))}`,
      );
    return requested;
  }
  const open = host.openEditNode(projectId);
  if (open) return open;
  if (edits.length === 1) return edits[0].nodeId;
  if (!edits.length)
    throw new Error(
      '这个项目还没有剪辑节点。先用 create_from_nodes 创建剪辑节点，再用 read_edit → apply_edit → export_edit。',
    );
  throw new Error(
    `项目里有 ${edits.length} 个剪辑节点，用户没有打开任何一个。剪一条新片子先用 create_from_nodes 新建剪辑节点，不要改动已有剪辑；只有用户明确要改某个已有剪辑时才传它的 editNodeId：${JSON.stringify(edits.map(({ nodeId, title }) => ({ nodeId, title })))}`,
  );
}

/** Every result names its edit node; the Agent panel turns the line into a "locate" button. */
function withEditNodeContext(
  host: VideoEditorToolHost,
  projectId: string,
  editNodeId: string,
  result: ToolResult,
  capturedTitle?: string,
): ToolResult {
  const title =
    capturedTitle ?? host.listEdits(projectId).find(entry => entry.nodeId === editNodeId)?.title ?? editNodeId;
  const deepLink = canvasNodeLink(projectId, editNodeId);
  return {
    ...result,
    content: [...result.content, { type: 'text', text: `剪辑节点：[${title}](${deepLink})（nodeId=${editNodeId}）` }],
    ...(result.structuredContent
      ? { structuredContent: { ...result.structuredContent, editNode: { nodeId: editNodeId, title, deepLink } } }
      : {}),
  };
}

export async function runEditorTool(
  host: VideoEditorToolHost,
  projectId: string,
  name: string,
  input: unknown,
  signal: AbortSignal,
  validateWebpageWrite?: () => void,
  access?: TimelineAccess,
): Promise<ToolResult> {
  signal.throwIfAborted();
  if (!(name in editNodeToolSchemas)) throw new Error(`没有这个剪辑工具：${name}`);
  const tool = name as EditNodeToolName;
  if (tool === 'list_edits') return text({ edits: host.listEdits(projectId) });
  if (tool === 'list_edit_library') {
    if (!host.listLibrary) throw new Error('此宿主未提供剪辑器内置组件库');
    const parsed = editNodeToolSchemas.list_edit_library.parse(input ?? {});
    return text(await host.listLibrary(parsed));
  }
  if (tool === 'create_from_nodes') {
    const { nodeIds, ...options } = editNodeToolSchemas.create_from_nodes.parse(input ?? {});
    const created = await host.createFromNodes(projectId, nodeIds, options);
    host.agentFocus?.(projectId, created.nodeId);
    return withEditNodeContext(host, projectId, created.nodeId, text(created));
  }
  if (tool === 'capture_webpage_still' || tool === 'render_webpage_video') {
    if (!validateWebpageWrite) throw new Error('此宿主无法渲染网页');
    const request = editNodeToolSchemas[tool].parse(input);
    const target = resolveEditNode(host, projectId, request.editNodeId);
    host.agentFocus?.(projectId, target);
    const made =
      tool === 'capture_webpage_still'
        ? await host.captureWebpageStill!(projectId, target, request, signal, validateWebpageWrite)
        : await host.renderWebpageVideo!(projectId, target, request, signal, validateWebpageWrite);
    return withEditNodeContext(host, projectId, target, text(made));
  }
  const args = editNodeToolSchemas[tool].parse(input ?? {}) as { editNodeId?: string } & Record<string, any>;
  if (access?.scoped) {
    if (!args.editNodeId || !['read_edit', 'apply_edit', 'export_edit'].includes(tool))
      throw Error('A named project edit is required.');
  }
  const target = resolveEditNode(host, projectId, args.editNodeId, access?.scoped);
  const title = host.listEdits(projectId, access?.scoped).find(row => row.nodeId === target)?.title ?? target;
  if (editorToolWrites(tool) && !access?.scoped && tool !== 'apply_edit') host.agentFocus?.(projectId, target);
  const timeline = access && { ...access, operationId: args.operationId, exportId: args.exportId, base: args.base };
  if (tool === 'add_canvas_media')
    return withEditNodeContext(
      host,
      projectId,
      target,
      text(await host.addCanvasMedia(projectId, target, args.nodeIds)),
    );
  if (tool === 'add_edit_library_item') {
    if (!host.addLibraryItem) throw new Error('此宿主未提供剪辑器内置组件库');
    return withEditNodeContext(
      host,
      projectId,
      target,
      text(await host.addLibraryItem(projectId, target, args.itemPath)),
    );
  }
  if (tool === 'read_edit') {
    const film = await host.readFilm(projectId, target, timeline);
    const editorSelection = access?.scoped ? null : host.editorSelection?.(projectId, target);
    return withEditNodeContext(
      host,
      projectId,
      target,
      text(editorSelection ? { ...film, editorSelection } : film),
      title,
    );
  }
  if (tool === 'apply_edit')
    return withEditNodeContext(
      host,
      projectId,
      target,
      text(await host.applyOps(projectId, target, args.base, args.ops as FilmOp[], timeline)),
      title,
    );
  if (tool === 'export_edit')
    return withEditNodeContext(
      host,
      projectId,
      target,
      text(await host.exportFilm(projectId, target, timeline)),
      title,
    );
  await host.open(projectId, target);
  return withEditNodeContext(host, projectId, target, text({ opened: target }));
}
