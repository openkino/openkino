import { canvasHtmlSchema } from './canvas-html';
import { hostedGenerationConfig } from '../ipc/platform-generation';
import { platformParametersSchema } from '../ipc/platform';
import { placeMediaGroup } from '../media/media-placement';
import { layoutSubmissionTimes } from './layout-rules';
import type {
  CanvasEdge,
  CanvasNode,
  Command,
  ElementRecord,
  ElementReference,
  GenerationConfig,
  GenerationTask,
  GenerationReference,
  MediaAsset,
  LibraryEntry,
  LibraryFolder,
  NodeKind,
  Project,
  TemplateRecord,
  Viewport,
} from '../ipc/types';
import { projectLibraryEntries } from './catalog-records';
import { editNodeSchema } from './edit-node';
import { canvasTranscriptSchema, parseCanvasTranscript } from './canvas-transcript';
import {
  indexPromptSources,
  nodePromptSource,
  promptSnapshot,
  retainPromptEditOrigin,
  retainLocalEditPromptOrigin,
} from '../media/prompt-generation-state';
import { nodeAnnotationSchema, annotationIdentity, annotationStatus } from './node-annotation';
import { productionPlanSchema, refreshProductionPlanContent, validatePlanLinks } from './production-plan';
import { appendProductionReview } from './production-review';
import { isLocalTextModel } from '../models/text-models';
import { MOCK_PROVIDER_ENABLED, MOCK_TEXT_MODEL } from '../models/mock-provider';
import { orderedReferences } from './references';
import { modelMetadataSchema } from '../models/model-metadata';
import { publicCompositionDocumentSchema, remapComposition, compositionAssetIds } from '../media/composition/document';
import { platformAudioMetadataSchema } from '../ipc/platform-audio';
import { doodleLayerSchema } from '../media/image-doodle';
import { cutoutLayerSchema } from '../media/image-cutout';
import { imageEnhancementSchema } from '../media/image-upscale';
import { obsoleteReferenceEdges } from './obsolete-references';
import { dismissSlot } from './generation-slots';
import { prepareInsertion } from './insert-nodes';
import { DOCUMENT_TEXT_WIDTH, textNodeHeight } from '../media/text-layout';
import {
  assertPromptDocument,
  normalizePromptDocument,
  promptDocumentText,
  promptDocumentsEqual,
  remapPromptDocument,
  resolvePromptReferences,
} from '../media/prompt-document';
import { assertPinTarget, isPinColor, isPinColors, toggledPinColors } from './pins';

export class DomainError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DomainError';
  }
}

/** Retired director (previs) data is dropped, not migrated, before strict validation. */
export function stripRetiredDirectorData(value: unknown): void {
  if (!value || typeof value !== 'object') return;
  const root = value as { nodes?: unknown; edges?: unknown; assets?: unknown };
  if (!Array.isArray(root.nodes)) return;
  const dropped = new Set<string>();
  root.nodes = root.nodes.filter(node => !(node?.kind === 'previs' && dropped.add(String(node.id))));
  for (const node of root.nodes as Record<string, unknown>[])
    for (const key of Object.keys(node ?? {})) if (key.startsWith('previs')) delete node[key];
  if (Array.isArray(root.edges))
    root.edges = root.edges.filter(edge => !dropped.has(String(edge?.source)) && !dropped.has(String(edge?.target)));
  if (root.assets && typeof root.assets === 'object')
    for (const asset of Object.values(root.assets as Record<string, Record<string, unknown>>)) {
      delete asset?.previsSource;
      delete asset?.previsRender;
    }
}

const NODE_KINDS = ['image', 'video', 'audio', 'text', 'html', 'playlist', 'group', 'stack'] as const;
const NODE_KEYS = [
  'dismissedSlotTaskId',
  'annotation',
  'id',
  'createdAt',
  'kind',
  'title',
  'x',
  'y',
  'width',
  'height',
  'assetId',
  'mediaVersionAssetIds',
  'composition',
  'mediaOrigin',
  'text',
  'textStyle',
  'textFormat',
  'html',
  'textAppearance',
  'noteColor',
  'collapsed',
  'prompt',
  'promptDocument',
  'promptEditOrigin',
  'promptResultOrigin',
  'config',
  'pin',
  'pins',
  'parentId',
  'folded',
  'stackId',
  'batchPrimaryIndex',
  'stackInline',
  'stackOrigin',
  'stackPrimaryId',
  'favoriteVideo',
  'favoriteImage',
  'favoriteAudio',
  'favoriteText',
  'workFile',
  'compositionRenderRevision',
  'editOutput',
  'productionPlan',
  'locked',
  'edit',
  'agentStatus',
  'transcription',
  'popProjectPath',
  'popRevision',
  'fluxProjectPath',
  'fluxRevision',
];
const PATCH_KEYS = NODE_KEYS.filter(
  key =>
    ![
      'id',
      'createdAt',
      'kind',
      'pin',
      'pins',
      'promptDocument',
      'dismissedSlotTaskId',
      'promptEditOrigin',
      'promptResultOrigin',
      'annotation',
      'productionPlan',
      'fluxProjectPath',
      'fluxRevision',
    ].includes(key),
);
/** Patching any of these re-derives a text node's height; a height-only patch is a manual resize. */
const TEXT_LAYOUT_KEYS = ['text', 'width', 'textStyle', 'textFormat', 'textAppearance', 'collapsed'];
const own = (value: object, key: string) => Object.prototype.hasOwnProperty.call(value, key);

function fail(message: string): never {
  throw new DomainError(message);
}

function record(value: unknown, label: string): asserts value is Record<string, unknown> {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(value))
  )
    fail(`${label} must be a plain object`);
}

function keys(value: Record<string, unknown>, allowed: readonly string[], label: string) {
  for (const key of Object.keys(value)) if (!allowed.includes(key)) fail(`${label}: unexpected field ${key}`);
}

function string(value: unknown, label: string, max = Infinity): asserts value is string {
  if (typeof value !== 'string' || value.length > max || value.includes('\0'))
    fail(`${label} must be a string of at most ${max} characters`);
}

function nonempty(value: unknown, label: string, max = 512): asserts value is string {
  string(value, label, max);
  if (!value.trim()) fail(`${label} cannot be empty`);
}

function id(value: unknown, label = 'id'): asserts value is string {
  if (
    typeof value !== 'string' ||
    !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,159}$/.test(value) ||
    ['constructor', 'prototype', '__proto__'].includes(value)
  )
    fail(`${label} is not a safe identifier`);
}

function finite(value: unknown, label: string, min = -10_000_000, max = 10_000_000): asserts value is number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max)
    fail(`${label} must be finite and between ${min} and ${max}`);
}

function integer(value: unknown, label: string, min = 0, max = Number.MAX_SAFE_INTEGER) {
  finite(value, label, min, max);
  if (!Number.isInteger(value)) fail(`${label} must be an integer`);
}

function array(value: unknown, label: string, max = 10000): asserts value is unknown[] {
  if (!Array.isArray(value) || value.length > max) fail(`${label} must be an array with at most ${max} entries`);
}

function date(value: unknown, label: string) {
  nonempty(value, label, 64);
  if (!Number.isFinite(Date.parse(value))) fail(`${label} must be a valid date`);
}

function enumValue<T extends string>(value: unknown, allowed: readonly T[], label: string): asserts value is T {
  if (typeof value !== 'string' || !allowed.includes(value as T)) fail(`${label} has an unsupported value`);
}

function distinctIds(values: unknown[], label: string) {
  const seen = new Set<string>();
  for (const value of values) {
    id(value, label);
    if (seen.has(value)) fail(`${label} contains duplicate ${value}`);
    seen.add(value);
  }
}

// Persisted projects can contain retired providers. Only current models can be written or submitted.
const retiredProviders = ['fal', 'vertex', 'byteplus', 'xai', 'byok'];

function assertActiveProvider(config: GenerationConfig | undefined): void {
  if (config && retiredProviders.includes(String(config.provider))) {
    fail('该模型来源已下线，请重新选择模型');
  }
}

function assertConfig(value: unknown): asserts value is GenerationConfig {
  record(value, 'config');
  keys(
    value,
    ['provider', 'model', 'ratio', 'resolution', 'duration', 'count', 'mode', 'inpaint', 'draft', 'parameters'],
    'config',
  );
  enumValue(value.provider, ['mock', 'openkino', 'local_cli', ...retiredProviders], 'config.provider');
  nonempty(value.model, 'config.model', 300);
  if (value.parameters !== undefined && !retiredProviders.includes(String(value.provider))) {
    if (value.provider !== 'openkino') fail('Invalid model parameters');
    platformParametersSchema.parse(value.parameters);
  }
  nonempty(value.ratio, 'config.ratio', Infinity);
  nonempty(value.resolution, 'config.resolution', Infinity);
  if (value.draft !== undefined && typeof value.draft !== 'boolean') fail('Invalid draft preference');
  nonempty(value.mode, 'config.mode', Infinity);
  if (value.duration !== -1) finite(value.duration, 'config.duration', 0, Infinity);
  integer(value.count, 'config.count', 1);
  if (value.inpaint !== undefined) {
    record(value.inpaint, 'inpaint');
    keys(value.inpaint, ['sourceAssetId', 'maskAssetId', 'width', 'height'], 'inpaint');
    id(value.inpaint.sourceAssetId, 'inpaint.sourceAssetId');
    id(value.inpaint.maskAssetId, 'inpaint.maskAssetId');
    integer(value.inpaint.width, 'inpaint.width', 1);
    integer(value.inpaint.height, 'inpaint.height', 1);
    if (value.provider !== 'mock' && !retiredProviders.includes(String(value.provider)))
      fail('局部遮罩修改需要有效模型与单一编辑方式');
  }
}

function assertNode(value: unknown): asserts value is CanvasNode {
  if (value && typeof value === 'object' && 'productionPlan' in value && value.productionPlan !== undefined) {
    if (!('kind' in value) || (value.kind !== 'text' && value.kind !== 'html'))
      fail('制作计划必须附属于网页或文本节点');
    productionPlanSchema.parse(value.productionPlan);
  }
  record(value, 'node');
  // The legacy timeline is gone; drop its field so older files and templates still load.
  delete (value as { clips?: unknown }).clips;
  keys(value, NODE_KEYS, 'node');
  if (value.dismissedSlotTaskId !== undefined) id(value.dismissedSlotTaskId, 'dismissedSlotTaskId');
  if (
    value.agentStatus !== undefined &&
    (!value.agentStatus ||
      typeof value.agentStatus !== 'object' ||
      typeof (value.agentStatus as { text?: unknown }).text !== 'string' ||
      !(value.agentStatus as { text: string }).text.trim() ||
      (value.agentStatus as { text: string }).text.length > 80 ||
      typeof (value.agentStatus as { updatedAt?: unknown }).updatedAt !== 'string' ||
      ![undefined, true].includes((value.agentStatus as { needsUser?: unknown }).needsUser as true | undefined))
  )
    fail('Invalid agent status');
  if (value.annotation !== undefined && !nodeAnnotationSchema.safeParse(value.annotation).success)
    fail('Invalid node annotation');
  if (
    value.transcription !== undefined &&
    (value.kind !== 'text' || !canvasTranscriptSchema.safeParse(value.transcription).success)
  )
    fail('转写记录无效');
  if (value.createdAt !== undefined) date(value.createdAt, 'node.createdAt');
  id(value.id, 'node.id');
  enumValue(value.kind, NODE_KINDS, 'node.kind');
  string(value.title, 'node.title', 1000);
  finite(value.x, 'node.x');
  finite(value.y, 'node.y');
  finite(value.width, 'node.width', 1, 100_000);
  finite(value.height, 'node.height', 1, 100_000);
  if (value.assetId !== undefined) id(value.assetId, 'node.assetId');
  if (value.mediaVersionAssetIds !== undefined) {
    if (!['image', 'video', 'audio'].includes(value.kind) || !Array.isArray(value.mediaVersionAssetIds))
      fail('Invalid media versions');
    for (const assetId of value.mediaVersionAssetIds as unknown[]) id(assetId, 'media version asset');
  }
  if (value.composition !== undefined) publicCompositionDocumentSchema.parse(value.composition);
  if (value.textStyle !== undefined) {
    if (value.kind !== 'text') fail('Only text nodes support textStyle');
    enumValue(value.textStyle, ['document', 'sticky'], 'node.textStyle');
  }
  if (value.kind === 'html') canvasHtmlSchema.parse(value.html);
  else if (value.html !== undefined) fail('Only webpage nodes support HTML source');
  if (value.textFormat !== undefined) {
    if (value.kind !== 'text') fail('Only text nodes support textFormat');
    enumValue(value.textFormat, ['plain', 'markdown'], 'node.textFormat');
  }
  if (value.textAppearance !== undefined) {
    if (value.kind !== 'text') fail('Only text nodes support textAppearance');
    record(value.textAppearance, 'node.textAppearance');
    keys(value.textAppearance, ['theme', 'fontSize'], 'node.textAppearance');
    enumValue(
      value.textAppearance.theme,
      ['default', 'yellow', 'green', 'blue', 'pink', 'purple'],
      'node.textAppearance.theme',
    );
    enumValue(value.textAppearance.fontSize, ['small', 'medium', 'large'], 'node.textAppearance.fontSize');
  }
  if (value.noteColor !== undefined) {
    if (value.kind !== 'text') fail('Only text nodes support noteColor');
    enumValue(value.noteColor, ['yellow', 'green', 'blue', 'pink', 'purple'], 'node.noteColor');
  }
  if (
    value.collapsed !== undefined &&
    (value.kind !== 'text' || value.textStyle === 'sticky' || value.collapsed !== true)
  )
    fail('Only text documents collapse');
  if (value.mediaOrigin !== undefined) {
    enumValue(value.mediaOrigin, ['upload'], 'node.mediaOrigin');
    if (value.kind !== 'image' && value.kind !== 'video') fail('Only image/video nodes can have mediaOrigin');
  }
  if (value.parentId !== undefined) id(value.parentId, 'node.parentId');
  if (value.folded !== undefined && (value.kind !== 'group' || value.folded !== true))
    fail('Only groups fold into folders');
  if (value.stackId !== undefined) {
    id(value.stackId, 'node.stackId');
    if (value.kind !== 'image' && value.kind !== 'video') fail('Only image/video nodes can belong to a stack');
  }
  if (value.batchPrimaryIndex !== undefined) {
    if (value.kind !== 'image') fail('Only image nodes can select a batch primary');
    integer(value.batchPrimaryIndex, 'node.batchPrimaryIndex', 0);
  }
  if (value.stackInline !== undefined && (value.kind !== 'stack' || typeof value.stackInline !== 'boolean'))
    fail('Invalid inline stack');
  if (value.stackOrigin !== undefined && (value.kind !== 'stack' || value.stackOrigin !== 'generated-batch'))
    fail('Invalid generated stack origin');
  if (value.stackPrimaryId !== undefined) {
    if (value.kind !== 'stack') fail('Only stacks have a primary member');
    id(value.stackPrimaryId, 'stackPrimaryId');
  }
  if (value.favoriteVideo !== undefined && (value.kind !== 'video' || typeof value.favoriteVideo !== 'boolean'))
    fail('Only video nodes support favorites');
  if (value.workFile !== undefined && typeof value.workFile !== 'boolean') fail('Invalid work file flag');
  if (
    value.compositionRenderRevision !== undefined &&
    (typeof value.compositionRenderRevision !== 'string' || value.compositionRenderRevision.length > 200)
  )
    fail('Invalid composition render revision');
  if (value.editOutput !== undefined) {
    if (value.kind !== 'video' || value.edit !== undefined) fail('Only finished video nodes support editOutput');
    record(value.editOutput, 'node.editOutput');
    keys(value.editOutput, ['sourceEditNodeId', 'revision', 'exports'], 'node.editOutput');
    id(value.editOutput.sourceEditNodeId, 'node.editOutput.sourceEditNodeId');
    string(value.editOutput.revision, 'node.editOutput.revision', 200);
    if (!Array.isArray(value.editOutput.exports) || !value.editOutput.exports.length)
      fail('Invalid edit output exports');
    const exportIds = new Set<string>();
    for (const receipt of value.editOutput.exports) {
      record(receipt, 'node.editOutput.exports[]');
      keys(receipt, ['id', 'assetId', 'revision', 'motionCheck'], 'node.editOutput.exports[]');
      string(receipt.id, 'edit output export id', 1000);
      id(receipt.assetId, 'edit output assetId');
      string(receipt.revision, 'edit output revision', 200);
      if (receipt.motionCheck !== undefined) {
        record(receipt.motionCheck, 'edit output motion check');
        keys(receipt.motionCheck, ['passed', 'report', 'untracked'], 'edit output motion check');
        string(receipt.motionCheck.passed, 'edit output motion check passed', 100);
        string(receipt.motionCheck.report, 'edit output motion check report', 10000);
        if (receipt.motionCheck.untracked !== undefined)
          integer(receipt.motionCheck.untracked, 'edit output motion check untracked');
      }
      if (exportIds.has(receipt.id)) fail('Duplicate edit output export id');
      exportIds.add(receipt.id);
    }
  }
  if (value.favoriteImage !== undefined && (value.kind !== 'image' || typeof value.favoriteImage !== 'boolean'))
    fail('Only image nodes support image favorites');
  if (value.favoriteAudio !== undefined && (value.kind !== 'audio' || typeof value.favoriteAudio !== 'boolean'))
    fail('Only audio nodes support audio favorites');
  if (value.favoriteText !== undefined && (value.kind !== 'text' || typeof value.favoriteText !== 'boolean'))
    fail('Only text nodes support text favorites');
  if (value.text !== undefined) string(value.text, 'node.text');
  if (value.prompt !== undefined) string(value.prompt, 'node.prompt');
  if (value.promptEditOrigin !== undefined) assertPromptSnapshot(value.promptEditOrigin, true);
  if (value.promptResultOrigin !== undefined) assertPromptSnapshot(value.promptResultOrigin, true);
  if (value.promptDocument !== undefined) {
    assertPromptDocument(value.promptDocument);
    if (value.prompt !== promptDocumentText(value.promptDocument))
      fail('Prompt text must match its reference document projection');
  }
  if (value.pin !== undefined) string(value.pin, 'node.pin', 100);
  if (value.pins !== undefined && !isPinColors(value.pins))
    fail('node.pins must contain at most 16 unique canonical hex colors');
  if (value.edit !== undefined && (value.kind !== 'video' || !editNodeSchema.safeParse(value.edit).success))
    fail('剪辑节点数据无效');
  if (
    value.popProjectPath !== undefined &&
    (typeof value.popProjectPath !== 'string' ||
      !value.popProjectPath ||
      value.popProjectPath.length > 4096 ||
      /^(?:[A-Za-z]:[\\/]|[\\/]{2}|[\\/])/.test(value.popProjectPath) ||
      value.popProjectPath.split(/[\\/]/).includes('..'))
  )
    fail('Invalid popProjectPath');
  if (value.popRevision !== undefined && (!Number.isInteger(value.popRevision) || (value.popRevision as number) < 1))
    fail('Invalid popRevision');
  if (value.locked !== undefined && typeof value.locked !== 'boolean') fail('node.locked must be boolean');
  if (value.config !== undefined) assertConfig(value.config);
  if (value.config && value.config.parameters && !['image', 'video', 'audio'].includes(value.kind))
    fail('Model parameters require a media node');
  if (value.config?.inpaint && value.kind !== 'image') fail('Only image nodes support inpaint');
}

function assertEdge(value: unknown): asserts value is CanvasEdge {
  record(value, 'edge');
  keys(value, ['id', 'source', 'target', 'role', 'sourceMemberId', 'sourceOutputIndex', 'storyRelation'], 'edge');
  if (value.storyRelation !== undefined) {
    enumValue(value.storyRelation, ['sequence', 'cause', 'contrast'], 'edge.storyRelation');
    if (value.role !== 'derived' || value.sourceMemberId !== undefined || value.sourceOutputIndex !== undefined)
      fail('Story links must be visual-only edges');
  }
  id(value.id, 'edge.id');
  id(value.source, 'edge.source');
  id(value.target, 'edge.target');
  if (value.sourceMemberId !== undefined) id(value.sourceMemberId, 'edge.sourceMemberId');
  if (value.sourceOutputIndex !== undefined) integer(value.sourceOutputIndex, 'edge.sourceOutputIndex', 0);
  if (value.sourceMemberId !== undefined && value.sourceOutputIndex !== undefined)
    fail('An edge cannot select both a fixed member and a batch output');
  enumValue(value.role, ['reference', 'first-frame', 'last-frame', 'derived'], 'edge.role');
  if (value.sourceOutputIndex !== undefined && value.role === 'derived')
    fail('Provenance edges cannot select a batch output');
  if (value.source === value.target) fail('Self-connections are not allowed');
}

function assertFalDraft(value: unknown) {
  record(value, 'falDraft');
  keys(value, ['id', 'model', 'requestId', 'receivedAt', 'seed'], 'falDraft');
  nonempty(value.id, 'falDraft.id', 8192);
  nonempty(value.model, 'falDraft.model', 300);
  nonempty(value.requestId, 'falDraft.requestId', 256);
  date(value.receivedAt, 'falDraft.receivedAt');
  if (value.seed !== undefined && !Number.isSafeInteger(value.seed)) fail('Invalid draft seed');
}

function assertPromptSnapshot(value: unknown, editOrigin = false): void {
  record(value, 'prompt snapshot');
  keys(value, ['prompt', 'promptDocument', ...(editOrigin ? ['assetId'] : [])], 'prompt snapshot');
  string(value.prompt, 'snapshot.prompt');
  if (editOrigin) id(value.assetId, 'snapshot.assetId');
  if (value.promptDocument !== undefined) {
    assertPromptDocument(value.promptDocument);
    if (promptDocumentText(value.promptDocument) !== value.prompt) fail('Prompt snapshot projection mismatch');
  }
}

function assertAsset(value: unknown): asserts value is MediaAsset {
  record(value, 'asset');
  keys(
    value,
    [
      'id',
      'name',
      'kind',
      'path',
      'url',
      'width',
      'height',
      'duration',
      'hasAudio',
      'createdAt',
      'source',
      'sourceAssetId',
      'audioMetadata',
      'doodleLayer',
      'cutoutLayer',
      'imageEnhancement',
      'falDraft',
      'generationPrompt',
      'renderSource',
      'model',
      'webSource',
    ],
    'asset',
  );
  id(value.id, 'asset.id');
  if (value.hasAudio !== undefined && typeof value.hasAudio !== 'boolean') fail('素材音轨标记无效');
  if (value.model !== undefined) {
    if (value.kind !== 'model') fail('Only model assets carry model metadata');
    const parsed = modelMetadataSchema.safeParse(value.model);
    if (!parsed.success) fail('Invalid model metadata');
  }
  if (value.doodleLayer !== undefined) {
    if (!doodleLayerSchema.safeParse(value.doodleLayer).success || value.kind !== 'image')
      fail('Invalid editable annotation layer');
  }
  if (value.cutoutLayer !== undefined) {
    if (
      !cutoutLayerSchema.safeParse(value.cutoutLayer).success ||
      value.kind !== 'image' ||
      value.doodleLayer !== undefined
    )
      fail('Invalid editable cutout layer');
  }
  if (
    value.imageEnhancement !== undefined &&
    (!imageEnhancementSchema.safeParse(value.imageEnhancement).success ||
      value.kind !== 'image' ||
      !value.sourceAssetId ||
      value.doodleLayer ||
      value.cutoutLayer)
  )
    fail('Invalid image enhancement recipe');
  if (value.generationPrompt !== undefined) assertPromptSnapshot(value.generationPrompt);
  if (value.falDraft !== undefined) assertFalDraft(value.falDraft);
  if (value.webSource !== undefined) {
    record(value.webSource, 'asset.webSource');
    keys(value.webSource, ['url', 'page'], 'asset.webSource');
    if (
      typeof value.webSource.url !== 'string' ||
      (value.webSource.page !== undefined && typeof value.webSource.page !== 'string')
    )
      fail('Invalid web source');
  }
  if (value.renderSource !== undefined) {
    record(value.renderSource, 'asset.renderSource');
    keys(value.renderSource, ['files', 'assets'], 'asset.renderSource');
    record(value.renderSource.files, 'asset.renderSource.files');
    const media = value.renderSource.assets ?? {};
    record(media, 'asset.renderSource.assets');
    const names = [...Object.keys(value.renderSource.files), ...Object.keys(media)];
    if (!Object.keys(value.renderSource.files).length || !['image', 'video'].includes(value.kind as string))
      fail('Invalid render source');
    for (const name of names)
      if (!/^[^\\/\0:]+(\/[^\\/\0:]+)*$/.test(name) || name.split('/').some(part => part === '.' || part === '..'))
        fail('Invalid render source file');
    for (const text of Object.values(value.renderSource.files))
      if (typeof text !== 'string') fail('Invalid render source file');
    for (const assetId of Object.values(media)) id(assetId, 'asset.renderSource.assets');
  }
  nonempty(value.name, 'asset.name', 1000);
  enumValue(value.kind, ['image', 'video', 'audio', 'font', 'lut', 'model'], 'asset.kind');
  nonempty(value.path, 'asset.path', 10000);
  nonempty(value.url, 'asset.url', 100000);
  if (/^\s*(?:javascript|vbscript):/i.test(value.url)) fail('Executable asset URLs are not allowed');
  enumValue(
    value.source,
    ['import', 'mock', 'openkino', 'platform', 'local_cli', 'edit', 'recovered', ...retiredProviders],
    'asset.source',
  );
  date(value.createdAt, 'asset.createdAt');
  if (value.width !== undefined) finite(value.width, 'asset.width', 1, 100000);
  if (value.height !== undefined) finite(value.height, 'asset.height', 1, 100000);
  if (value.duration !== undefined) finite(value.duration, 'asset.duration', 0, 1000000);
  if (value.audioMetadata !== undefined) platformAudioMetadataSchema.parse(value.audioMetadata);
  if (value.sourceAssetId !== undefined) {
    id(value.sourceAssetId, 'asset.sourceAssetId');
    if (value.sourceAssetId === value.id) fail('An asset cannot derive from itself');
  }
}

function assertReferences(value: unknown): asserts value is GenerationReference[] {
  array(value, 'inputReferences');
  const edgeIds: string[] = [];
  for (const reference of value) {
    record(reference, 'inputReference');
    keys(
      reference,
      ['edgeId', 'sourceNodeId', 'role', 'sourceMemberId', 'sourceOutputIndex', 'assetId', 'text'],
      'inputReference',
    );
    id(reference.edgeId, 'inputReference.edgeId');
    id(reference.sourceNodeId, 'inputReference.sourceNodeId');
    if (reference.sourceMemberId !== undefined) id(reference.sourceMemberId, 'inputReference.sourceMemberId');
    if (reference.sourceOutputIndex !== undefined)
      integer(reference.sourceOutputIndex, 'inputReference.sourceOutputIndex', 0);
    if (reference.sourceMemberId !== undefined && reference.sourceOutputIndex !== undefined)
      fail('An input reference cannot select both a fixed member and a batch output');
    if (reference.sourceOutputIndex !== undefined && reference.text !== undefined)
      fail('A future media output cannot be a text reference');
    enumValue(reference.role, ['reference', 'first-frame', 'last-frame'], 'inputReference.role');
    edgeIds.push(reference.edgeId);
    if (reference.assetId !== undefined) id(reference.assetId, 'inputReference.assetId');
    if (reference.text !== undefined) {
      string(reference.text, 'inputReference.text');
      if (reference.assetId !== undefined) fail('An input reference cannot contain both text and a media asset');
    }
  }
  distinctIds(edgeIds, 'inputReferences.edgeIds');
}

function assertTask(value: unknown): asserts value is GenerationTask {
  record(value, 'task');
  keys(
    value,
    [
      'id',
      'nodeId',
      'resultNodeId',
      'kind',
      'prompt',
      'promptDocument',
      'config',
      'referenceAssetIds',
      'inputReferences',
      'targetFingerprint',
      'jobInstance',
      'jobWriteRevision',
      'jobPrincipal',
      'jobPhase',
      'agentDeliveryPending',
      'status',
      'progress',
      'stage',
      'createdAt',
      'updatedAt',
      'error',
      'resultAssetIds',
      'resultNodeIds',
      'resultText',
      'writeConflict',
      'providerRequestId',
      'missingLastFrame',
      'falDraft',
      'autoRecoveryDisabled',
      'batchId',
      'batchSlot',
      'retryOfTaskId',
    ],
    'task',
  );
  id(value.id, 'task.id');
  if (value.jobWriteRevision !== undefined) id(value.jobWriteRevision, 'task.jobWriteRevision');
  if (value.jobInstance !== undefined) id(value.jobInstance, 'task.jobInstance');
  if (
    value.jobPrincipal !== undefined &&
    (!value.jobInstance || typeof value.jobPrincipal !== 'string' || !/^[a-f0-9]{64}$/.test(value.jobPrincipal))
  )
    fail('Invalid task principal');
  if (value.jobPhase !== undefined)
    enumValue(
      value.jobPhase,
      [
        'registered',
        'awaiting_authorization',
        'submit_unknown',
        'accepted',
        'cancel_pending',
        'completed',
        'cancelled',
        'failed',
      ],
      'task.jobPhase',
    );
  if (value.agentDeliveryPending !== undefined && (value.agentDeliveryPending !== true || value.status !== 'succeeded'))
    fail('Only a completed generation can await an Agent');
  if (value.writeConflict !== undefined) {
    enumValue(value.writeConflict, ['VERSION_CONFLICT', 'DRAFT_CONFLICT', 'BACKGROUND_PAUSED'], 'task.writeConflict');
    if (value.status !== 'succeeded') fail('A detached result requires a successful task');
  }
  if (value.falDraft !== undefined) assertFalDraft(value.falDraft);
  if (
    value.targetFingerprint !== undefined &&
    (typeof value.targetFingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(value.targetFingerprint))
  )
    fail('Invalid task target fingerprint');
  if (value.batchId !== undefined) id(value.batchId, 'batchId');
  if (value.batchSlot !== undefined) {
    const slot = value.batchSlot;
    record(slot, 'batchSlot');
    keys(slot, ['batchId', 'ordinal', 'count'], 'batchSlot');
    id(slot.batchId);
    integer(slot.count, 'count', 2, 1000);
    integer(slot.ordinal, 'ordinal', 1, slot.count as number);
    if (value.batchId !== undefined && slot.batchId !== value.batchId) fail('Inconsistent batch identity');
  }
  if (value.retryOfTaskId !== undefined) {
    id(value.retryOfTaskId, 'task.retryOfTaskId');
    if (value.retryOfTaskId === value.id) fail('A task cannot retry itself');
  }
  if (value.autoRecoveryDisabled !== undefined && typeof value.autoRecoveryDisabled !== 'boolean')
    fail('Invalid automatic recovery preference');
  if (value.missingLastFrame !== undefined && typeof value.missingLastFrame !== 'boolean')
    fail('Invalid missingLastFrame flag');
  id(value.nodeId, 'task.nodeId');
  enumValue(value.kind, ['image', 'video', 'audio', 'text'], 'task.kind');
  if (value.resultNodeId !== undefined) {
    id(value.resultNodeId, 'task.resultNodeId');
    if (!['text', 'video', 'image', 'audio'].includes(value.kind) || value.resultNodeId === value.nodeId)
      fail('Only Text, image, video or audio tasks may own a separate result node');
  }
  string(value.prompt, 'task.prompt');
  if (value.promptDocument !== undefined) {
    assertPromptDocument(value.promptDocument);
    if (value.prompt !== promptDocumentText(value.promptDocument))
      fail('Task prompt text must match its immutable document');
  }
  assertConfig(value.config);
  if (value.config.parameters && !['image', 'video', 'audio'].includes(value.kind))
    fail('Model parameters require a media task');
  enumValue(value.status, ['queued', 'running', 'succeeded', 'failed', 'cancelled', 'interrupted'], 'task.status');
  finite(value.progress, 'task.progress', 0, 100);
  if (value.stage !== undefined) string(value.stage, 'task.stage', 500);
  date(value.createdAt, 'task.createdAt');
  date(value.updatedAt, 'task.updatedAt');
  array(value.referenceAssetIds, 'task.referenceAssetIds');
  distinctIds(value.referenceAssetIds, 'task.referenceAssetIds');
  if (value.inputReferences !== undefined) {
    assertReferences(value.inputReferences);
    const assetIds = value.inputReferences.flatMap(reference => (reference.assetId ? [reference.assetId] : []));
    const inpaint = value.config.inpaint;
    if (inpaint) assetIds.push(inpaint.sourceAssetId, inpaint.maskAssetId);
    if (JSON.stringify([...new Set(assetIds)]) !== JSON.stringify(value.referenceAssetIds))
      fail('Task reference asset list must match its ordered input snapshot');
  }
  if (value.promptDocument !== undefined) {
    for (const mention of resolvePromptReferences(value.promptDocument, value.inputReferences ?? []))
      if (
        mention.status === 'unresolved' ||
        (mention.reference.text !== undefined ? !mention.reference.text.trim() : !mention.reference.assetId)
      )
        fail('Task prompt references must resolve against frozen inputs');
  }
  array(value.resultAssetIds, 'task.resultAssetIds');
  distinctIds(value.resultAssetIds, 'task.resultAssetIds');
  if (value.resultNodeIds !== undefined) {
    array(value.resultNodeIds, 'task.resultNodeIds', Infinity);
    distinctIds(value.resultNodeIds, 'task.resultNodeIds');
    if (
      !['image', 'video', 'audio'].includes(String(value.kind)) ||
      value.status !== 'succeeded' ||
      value.resultAssetIds.length < 1 ||
      value.resultNodeIds.length !== value.resultAssetIds.length
    )
      fail(
        value.kind === 'image'
          ? 'Image batch node receipts must match successful result assets'
          : 'Video output node receipts must match successful result assets',
      );
  }
  if (value.error !== undefined) string(value.error, 'task.error');
  if (value.providerRequestId !== undefined) {
    nonempty(value.providerRequestId, 'task.providerRequestId', 1024);
    // Legacy Vertex Veo tasks keep their operation path so old projects still load.
    const legacyVertex =
      String(value.config.provider) === 'vertex' &&
      /^projects\/[a-z][a-z0-9-]{4,62}\/locations\/us-central1\/publishers\/google\/models\/[a-z][a-z0-9.-]{0,99}\/operations\/[A-Za-z0-9_-]{1,256}$/.test(
        value.providerRequestId,
      );
    if (!legacyVertex && !/^[A-Za-z0-9_-]{1,256}$/.test(value.providerRequestId))
      fail('task.providerRequestId must be a safe queue identifier');
    if (value.config.provider === 'mock') fail('Only remote-provider tasks may have providerRequestId');
  }
  if (value.kind === 'text') {
    if (
      !(
        (value.config.provider === 'mock' && value.config.model === MOCK_TEXT_MODEL) ||
        (String(value.config.provider) === 'vertex' && value.config.model === 'google/gemini-4-argon') ||
        (value.config.provider === 'local_cli' && isLocalTextModel(value.config.model))
      ) ||
      value.config.count !== 1 ||
      value.resultAssetIds.length !== 0
    )
      fail('Text tasks support one text result, not media assets');
    if (value.resultText !== undefined) {
      nonempty(value.resultText, 'task.resultText', Infinity);
      if (value.status !== 'succeeded') fail('Only a successful Text task may contain resultText');
    }
    if (value.status === 'succeeded' && value.resultText === undefined)
      fail('Successful Text tasks must own a persisted text result');
  } else if (value.resultText !== undefined) fail('Only Text tasks may contain resultText');
  else if (value.status === 'succeeded' && value.resultAssetIds.length === 0)
    fail('Successful tasks must own persisted result assets');
}

function assertGraph(nodes: CanvasNode[], edges: CanvasEdge[]) {
  const byId = new Map<string, CanvasNode>();
  for (const node of nodes) {
    assertNode(node);
    if (byId.has(node.id)) fail(`Duplicate node ${node.id}`);
    byId.set(node.id, node);
  }
  const edgeIds = new Set<string>();
  const connections = new Set<string>();
  for (const edge of edges) {
    if (edge.storyRelation && (byId.get(edge.source)?.kind !== 'text' || byId.get(edge.target)?.kind !== 'text'))
      fail('Story links require text nodes');
    assertEdge(edge);
    if (edgeIds.has(edge.id)) fail(`Duplicate edge ${edge.id}`);
    edgeIds.add(edge.id);
    if (!byId.has(edge.source) || !byId.has(edge.target)) fail(`Dangling edge ${edge.id}`);
    if (edge.role !== 'derived' && (byId.get(edge.source)?.kind === 'html' || byId.get(edge.target)?.kind === 'html'))
      fail('Webpages use explicit project assets and cannot connect to generation inputs');
    if (
      edge.sourceMemberId &&
      (byId.get(edge.source)?.kind !== 'stack' || byId.get(edge.sourceMemberId)?.stackId !== edge.source)
    )
      fail(`Invalid stack member for edge ${edge.id}`);
    if (edge.sourceOutputIndex !== undefined && !['image', 'video'].includes(byId.get(edge.source)!.kind))
      fail(`Batch output edge ${edge.id} must start at an image or video node`);
    const key = `${edge.source}\0${edge.target}\0${edge.role}\0${edge.sourceMemberId ?? ''}\0${edge.sourceOutputIndex ?? ''}`;
    if (connections.has(key)) fail('Duplicate connection');
    connections.add(key);
  }
  const occupiedStacks = new Set<string>();
  for (const node of nodes) {
    if (node.stackId !== undefined) {
      if (byId.get(node.stackId)?.kind !== 'stack') fail(`Invalid stack ${node.stackId}`);
      occupiedStacks.add(node.stackId);
    }
    const ancestors = new Set([node.id]);
    let parentId = node.parentId;
    while (parentId !== undefined) {
      if (ancestors.has(parentId)) fail('Group parent cycle');
      ancestors.add(parentId);
      const parent = byId.get(parentId);
      if (!parent || parent.kind !== 'group') fail(`Invalid group parent ${parentId}`);
      parentId = parent.parentId;
    }
  }
  for (const node of nodes)
    if (node.kind === 'stack' && node.stackPrimaryId && byId.get(node.stackPrimaryId)?.stackId !== node.id)
      fail(`Invalid primary member for slot ${node.id}`);
}

function assertTemplate(value: unknown): asserts value is TemplateRecord {
  record(value, 'template');
  keys(value, ['id', 'name', 'description', 'nodes', 'edges'], 'template');
  id(value.id, 'template.id');
  nonempty(value.name, 'template.name');
  if (value.description !== undefined) string(value.description, 'template.description');
  array(value.nodes, 'template.nodes');
  array(value.edges, 'template.edges', 100000);
  assertGraph(value.nodes as CanvasNode[], value.edges as CanvasEdge[]);
}

function assertLibraryEntry(value: unknown): asserts value is LibraryEntry {
  record(value, 'library entry');
  keys(value, ['id', 'name', 'assetId', 'folderId', 'description'], 'library entry');
  id(value.id, 'library entry.id');
  nonempty(value.name, 'library entry.name', 1000);
  id(value.assetId, 'library entry.assetId');
  if (value.description !== undefined) string(value.description, 'library entry.description', 5000);
  if (value.folderId !== undefined) id(value.folderId, 'library entry.folderId');
}

function assertLibraryFolder(value: unknown): asserts value is LibraryFolder {
  record(value, 'library folder');
  keys(value, ['id', 'name', 'parentId'], 'library folder');
  id(value.id, 'library folder.id');
  nonempty(value.name, 'library folder.name');
  if (value.parentId !== undefined) id(value.parentId, 'library folder.parentId');
}

function assertElement(value: unknown): asserts value is ElementRecord {
  record(value, 'element');
  keys(value, ['id', 'name', 'description', 'assetIds', 'references'], 'element');
  id(value.id, 'element.id');
  nonempty(value.name, 'element.name');
  string(value.description, 'element.description');
  array(value.assetIds, 'element.assetIds');
  distinctIds(value.assetIds, 'element.assetIds');
  if (value.references !== undefined) {
    array(value.references, 'element.references');
    const referenceIds = new Set<string>();
    for (const reference of value.references) {
      record(reference, 'element reference');
      enumValue(reference.kind, ['media', 'text'], 'element reference.kind');
      keys(
        reference,
        reference.kind === 'media' ? ['id', 'kind', 'assetId'] : ['id', 'kind', 'title', 'text'],
        'element reference',
      );
      id(reference.id, 'element reference.id');
      if (referenceIds.has(reference.id)) fail('Duplicate element reference id');
      referenceIds.add(reference.id);
      if (reference.kind === 'media') id(reference.assetId, 'element reference.assetId');
      else {
        string(reference.title, 'element reference.title', 1000);
        string(reference.text, 'element reference.text');
      }
    }
    const mediaIds = [
      ...new Set(
        (value.references as ElementReference[])
          .filter(reference => reference.kind === 'media')
          .map(reference => reference.assetId),
      ),
    ];
    if (JSON.stringify(mediaIds) !== JSON.stringify(value.assetIds))
      fail('element.assetIds must match ordered unique media references');
  }
}

function syncLibrary(project: Project): void {
  project.library = [...new Set(project.libraryEntries!.map(entry => entry.assetId))];
}

function nextLibraryEntryId(entries: LibraryEntry[], assetId: string): string {
  const ids = new Set(entries.map(entry => entry.id));
  let candidate = assetId;
  for (let suffix = 1; ids.has(candidate); suffix++) candidate = `${assetId.slice(0, 140)}-library-${suffix}`;
  return candidate;
}

const PROJECT_KEYS = [
  'schemaVersion',
  'id',
  'name',
  'revision',
  'createdAt',
  'updatedAt',
  'nodes',
  'edges',
  'assets',
  'tasks',
  'library',
  'libraryEntries',
  'libraryFolders',
  'elements',
  'templates',
  'viewport',
  'trash',
] as const;

/** Drop retired document extensions only at the persisted-file boundary. Commands stay strict. */
export function normalizeProject(value: unknown): unknown {
  record(value, 'project');
  const retain = (object: Record<string, unknown>, allowed: readonly string[]) => {
    for (const key of Object.keys(object)) if (!allowed.includes(key)) delete object[key];
  };
  retain(value, PROJECT_KEYS);
  const nodes = (input: unknown) => {
    if (!Array.isArray(input)) return;
    const linkedNodes = [...(Array.isArray(value.nodes) ? value.nodes : []), ...input];
    for (const node of input) {
      record(node, 'node');
      // Persisted user projects from before the engine rename still own the
      // same editor package. Keep its path before dropping retired fields.
      if (node.popProjectPath === undefined && node.fluxProjectPath !== undefined)
        node.popProjectPath = node.fluxProjectPath;
      retain(node, NODE_KEYS);
      if (node.productionPlan && typeof node.productionPlan === 'object') {
        const plan = node.productionPlan as Record<string, unknown>;
        if (plan.requirements && typeof plan.requirements === 'object') {
          const requirements = plan.requirements as Record<string, unknown>;
          if (Array.isArray(requirements.delivery)) {
            requirements.delivery = requirements.delivery.filter(format => format === 'editable' || format === 'mp4');
            if (!(requirements.delivery as unknown[]).length) requirements.delivery = ['mp4'];
          }
        }
        if (
          plan.scope &&
          typeof plan.scope === 'object' &&
          'kind' in plan.scope &&
          plan.scope.kind === 'cut' &&
          !(
            'nodeId' in plan.scope &&
            linkedNodes.some(node => node?.id === (plan.scope as { nodeId: unknown }).nodeId && node.edit)
          )
        )
          plan.scope = { kind: 'canvas' };
        if (typeof plan.cutNodeId === 'string' && !linkedNodes.some(node => node?.id === plan.cutNodeId && node.edit)) {
          delete plan.cutNodeId;
          if (plan.scope && typeof plan.scope === 'object' && 'kind' in plan.scope && plan.scope.kind === 'cut')
            plan.scope = { kind: 'canvas' };
          if (Array.isArray(plan.shots))
            for (const shot of plan.shots) {
              if (shot && typeof shot === 'object') {
                delete shot.cutItemId;
                delete shot.slotId;
              }
            }
        }
      }
    }
  };
  nodes(value.nodes);
  if (Array.isArray(value.templates))
    for (const template of value.templates) {
      record(template, 'template');
      nodes(template.nodes);
    }
  if (Array.isArray(value.trash))
    for (const entry of value.trash) {
      record(entry, 'trash entry');
      nodes(entry.nodes);
    }
  return value;
}

/** Validates untrusted persisted state. Credentials and arbitrary extra properties are rejected. */
export function assertProject(value: unknown): asserts value is Project {
  record(value, 'project');
  keys(value, PROJECT_KEYS, 'project');
  if (value.schemaVersion !== 1) fail('Unsupported project schema version');
  id(value.id, 'project.id');
  nonempty(value.name, 'project.name');
  integer(value.revision, 'project.revision');
  date(value.createdAt, 'project.createdAt');
  date(value.updatedAt, 'project.updatedAt');
  array(value.nodes, 'project.nodes');
  array(value.edges, 'project.edges', 100000);
  assertGraph(value.nodes as CanvasNode[], value.edges as CanvasEdge[]);
  record(value.assets, 'project.assets');
  if (Object.keys(value.assets).length > 100000) fail('Too many assets');
  for (const [assetId, asset] of Object.entries(value.assets)) {
    id(assetId, 'asset map key');
    assertAsset(asset);
    if (asset.id !== assetId) fail('Asset map key must match id');
  }
  const assets = value.assets as Record<string, MediaAsset>;
  if (value.trash !== undefined) {
    array(value.trash, 'project.trash', 100000);
    const entries = new Set<string>();
    const deletedIds = new Set<string>();
    for (const entry of value.trash) {
      record(entry, 'trash entry');
      keys(entry, ['id', 'deletedAt', 'nodes', 'edges'], 'trash entry');
      id(entry.id);
      date(entry.deletedAt, 'deletedAt');
      if (entries.has(entry.id)) fail('Duplicate trash entry');
      entries.add(entry.id);
      array(entry.nodes, 'trash nodes');
      array(entry.edges, 'trash edges', 100000);
      for (const node of entry.nodes) {
        assertNode(node);
        if (deletedIds.has(node.id)) fail('Duplicate deleted node');
        deletedIds.add(node.id);
        if (
          node.assetId &&
          (!own(assets, node.assetId) ||
            (assets[node.assetId].kind !== node.kind && !(node.kind === 'text' && assets[node.assetId].kind === 'lut')))
        )
          fail('Missing deleted node asset');
      }
      for (const edge of entry.edges) assertEdge(edge);
    }
  }
  const requireAsset = (assetId: string) => {
    if (!own(assets, assetId)) fail(`Missing asset ${assetId}`);
    return assets[assetId];
  };
  // Like clips and other persisted asset references, compositions must not
  // retain dangling asset IDs, including saved templates and deleted nodes.
  const requireCompositionAssets = (node: CanvasNode) => {
    for (const receipt of node.editOutput?.exports ?? [])
      if (requireAsset(receipt.assetId).kind !== 'video') fail('Edit output requires video assets');
    if (node.composition) for (const id of compositionAssetIds(node.composition)) requireAsset(id);
    const grades = node.composition
      ? [...node.composition.shots.map(s => s.grade), ...Object.values(node.composition.looks ?? {}).map(l => l.grade)]
      : [];
    for (const grade of grades)
      if (grade?.lutAssetId) {
        const lut = requireAsset(grade.lutAssetId);
        if (lut.kind !== 'lut' || !/\.cube$/i.test(lut.path)) fail('Composition LUT requires a project .cube asset');
      }
  };
  for (const entry of (value.trash ?? []) as NonNullable<Project['trash']>)
    for (const node of entry.nodes) requireCompositionAssets(node);
  for (const asset of Object.values(assets)) {
    if (asset.sourceAssetId) requireAsset(asset.sourceAssetId);
    for (const assetId of Object.values(asset.renderSource?.assets ?? {})) requireAsset(assetId);
    if (asset.imageEnhancement) {
      const recipe = asset.imageEnhancement,
        base = requireAsset(asset.sourceAssetId!);
      if (
        base.kind !== 'image' ||
        base.id === asset.id ||
        asset.width !== recipe.inputWidth * recipe.scale ||
        asset.height !== recipe.inputHeight * recipe.scale ||
        !(
          (base.width === recipe.inputWidth && base.height === recipe.inputHeight) ||
          (base.width === recipe.inputHeight && base.height === recipe.inputWidth)
        )
      )
        fail('Enhancement recipe source or output dimensions do not match');
    }
    if (asset.cutoutLayer) {
      const base = requireAsset(asset.cutoutLayer.baseAssetId),
        mask = requireAsset(asset.cutoutLayer.maskAssetId);
      if (
        base.id === asset.id ||
        base.kind !== 'image' ||
        base.cutoutLayer ||
        mask.id === asset.id ||
        mask.id === base.id ||
        mask.kind !== 'image' ||
        mask.cutoutLayer ||
        mask.doodleLayer
      )
        fail('Cutout layer requires original image and raw mask dependencies');
      if (!asset.width || !asset.height || mask.width !== asset.width || mask.height !== asset.height)
        fail('Cutout mask dimensions must match output');
    }
    if (asset.doodleLayer) {
      const base = requireAsset(asset.doodleLayer.baseAssetId);
      if (base.id === asset.id || base.kind !== 'image' || base.doodleLayer)
        fail('Annotation layer requires an original image base');
      if (
        asset.doodleLayer.version === 2 &&
        (asset.width !== asset.doodleLayer.width ||
          asset.height !== asset.doodleLayer.height ||
          base.width !== asset.width ||
          base.height !== asset.height)
      )
        fail('Annotation frame must match its clean base and output dimensions');
    }
  }
  for (const node of value.nodes as CanvasNode[]) {
    requireCompositionAssets(node);
    for (const assetId of Object.values(node.html?.assets ?? {})) {
      const asset = requireAsset(assetId);
      if (asset.kind !== 'image' && asset.kind !== 'video' && asset.kind !== 'audio')
        fail('Webpage media bindings require image, video or audio assets');
    }
    if (node.transcription) {
      const asset = requireAsset(node.transcription.sourceAssetId);
      if (asset.kind !== 'video' && asset.kind !== 'audio') fail('转写来源必须是音频或视频');
    }
    for (const assetId of node.mediaVersionAssetIds ?? [])
      if (requireAsset(assetId).kind !== node.kind) fail('Media version kind must match node');
    if (node.config?.inpaint)
      for (const assetId of [node.config.inpaint.sourceAssetId, node.config.inpaint.maskAssetId])
        if (requireAsset(assetId).kind !== 'image') fail('Inpaint requires existing image assets');
    if (node.assetId) {
      const asset = requireAsset(node.assetId);
      if (node.kind !== asset.kind && !(node.kind === 'text' && asset.kind === 'lut'))
        fail(`Node ${node.id} and asset kinds must match`);
    }
  }
  array(value.tasks, 'project.tasks', 100000);
  const taskIds = new Set<string>();
  for (const task of value.tasks) {
    assertTask(task);
    if (taskIds.has(task.id)) fail(`Duplicate task ${task.id}`);
    taskIds.add(task.id);
    for (const assetId of [...task.referenceAssetIds, ...task.resultAssetIds]) requireAsset(assetId);
    if (task.config.inpaint)
      for (const assetId of [task.config.inpaint.sourceAssetId, task.config.inpaint.maskAssetId])
        if (requireAsset(assetId).kind !== 'image') fail('Task inpaint snapshot requires image assets');
    for (const assetId of task.resultAssetIds)
      if (requireAsset(assetId).kind !== task.kind) fail('Task result kind mismatch');
  }
  array(value.library, 'project.library', 100000);
  distinctIds(value.library, 'project.library');
  for (const assetId of value.library) requireAsset(assetId as string);
  const folders = new Map<string, LibraryFolder>();
  if (value.libraryFolders !== undefined) {
    array(value.libraryFolders, 'project.libraryFolders');
    for (const folder of value.libraryFolders) {
      assertLibraryFolder(folder);
      if (folders.has(folder.id)) fail('Duplicate library folder id');
      folders.set(folder.id, folder);
    }
    for (const folder of folders.values())
      if (folder.parentId !== undefined && !folders.has(folder.parentId)) fail('Dangling library folder parent');
    const settled = new Set<string>();
    for (const folder of folders.values()) {
      const ancestors = new Set<string>();
      let current: LibraryFolder | undefined = folder;
      while (current && !settled.has(current.id)) {
        if (ancestors.has(current.id)) fail('Library folder parent cycle');
        ancestors.add(current.id);
        current = current.parentId === undefined ? undefined : folders.get(current.parentId);
      }
      for (const folderId of ancestors) settled.add(folderId);
    }
  }
  if (value.libraryEntries !== undefined) {
    array(value.libraryEntries, 'project.libraryEntries', 100000);
    const entryIds = new Set<string>();
    for (const entry of value.libraryEntries) {
      assertLibraryEntry(entry);
      if (entryIds.has(entry.id)) fail('Duplicate library entry id');
      entryIds.add(entry.id);
      requireAsset(entry.assetId);
      if (entry.folderId !== undefined && !folders.has(entry.folderId)) fail('Dangling library entry folder');
    }
    const expected = [...new Set((value.libraryEntries as LibraryEntry[]).map(entry => entry.assetId))];
    if (JSON.stringify(value.library) !== JSON.stringify(expected))
      fail('project.library must match ordered unique library entry assets');
  }
  array(value.elements, 'project.elements');
  const elementIds = new Set<string>();
  for (const element of value.elements) {
    assertElement(element);
    if (elementIds.has(element.id)) fail('Duplicate element id');
    elementIds.add(element.id);
    for (const assetId of element.assetIds) requireAsset(assetId);
  }
  array(value.templates, 'project.templates');
  const templateIds = new Set<string>();
  for (const template of value.templates) {
    assertTemplate(template);
    if (templateIds.has(template.id)) fail('Duplicate template id');
    templateIds.add(template.id);
    for (const node of template.nodes) {
      requireCompositionAssets(node);
      if (node.assetId) requireAsset(node.assetId);
      for (const assetId of node.config?.inpaint
        ? [node.config.inpaint.sourceAssetId, node.config.inpaint.maskAssetId]
        : [])
        requireAsset(assetId);
    }
  }
  assertViewport(value.viewport);
}

function assertViewport(value: unknown): asserts value is Viewport {
  record(value, 'viewport');
  keys(value, ['x', 'y', 'zoom'], 'viewport');
  finite(value.x, 'viewport.x');
  finite(value.y, 'viewport.y');
  finite(value.zoom, 'viewport.zoom', 0.05, 8);
}

export function defaultConfig(kind: NodeKind, hosted = false): GenerationConfig {
  enumValue(kind, NODE_KINDS, 'kind');
  if ((hosted || !MOCK_PROVIDER_ENABLED) && (kind === 'image' || kind === 'video' || kind === 'audio'))
    return hostedGenerationConfig(kind);
  if (kind === 'text')
    return {
      provider: !hosted && MOCK_PROVIDER_ENABLED ? 'mock' : 'local_cli',
      model: !hosted && MOCK_PROVIDER_ENABLED ? MOCK_TEXT_MODEL : 'local/codex/text',
      ratio: '文本',
      resolution: '文本',
      duration: 0,
      count: 1,
      mode: '标准',
    };
  return {
    provider: MOCK_PROVIDER_ENABLED ? 'mock' : 'openkino',
    model:
      kind === 'video'
        ? 'bytedance/seedance-2.5/reference-to-video'
        : kind === 'audio'
          ? 'mureka/api/generate/song'
          : 'Seedream 5.0 Lite',
    ratio: kind === 'audio' ? '原声' : kind === 'video' ? '16:9' : '1:1',
    resolution: kind === 'audio' ? '标准' : kind === 'video' ? '480p' : '1K',
    duration: kind === 'audio' ? 0 : kind === 'video' ? 15 : 5,
    count: 1,
    mode: kind === 'audio' ? '歌词成曲' : kind === 'video' ? '全能参考' : '标准',
  };
}

export function createNode(assetKind: NodeKind | 'lut', x = 0, y = 0): CanvasNode {
  const kind = assetKind === 'lut' ? 'text' : assetKind;
  enumValue(kind, NODE_KINDS, 'kind');
  finite(x, 'x');
  finite(y, 'y');
  const titles: Record<NodeKind, string> = {
    image: '图片',
    video: '视频',
    audio: '音频',
    text: '文本',
    html: '网页',
    playlist: '剪辑时间线',
    group: '分组',
    stack: '堆叠',
  };
  const node: CanvasNode = {
    id: `${kind}-${crypto.randomUUID()}`,
    // Containers inherit their members' times during layout. Keep container
    // command planning deterministic for stable host operation IDs.
    ...(kind !== 'group' && kind !== 'stack' ? { createdAt: new Date().toISOString() } : {}),
    kind,
    title: titles[kind],
    x,
    y,
    width:
      kind === 'playlist'
        ? 640
        : kind === 'group'
          ? 600
          : kind === 'text' || kind === 'html'
            ? DOCUMENT_TEXT_WIDTH
            : kind === 'audio'
              ? 360
              : 256,
    height: kind === 'playlist' ? 360 : kind === 'group' ? 400 : kind === 'audio' ? 200 : 256,
  };
  if (['image', 'video', 'audio', 'text'].includes(kind)) {
    node.prompt = '';
    node.config = defaultConfig(kind);
  }
  if (kind === 'html') node.html = { source: '' };
  if (kind === 'text') {
    node.text = '';
    // Same derivation as create_node, so a fresh node is already canonical.
    node.height = textNodeHeight(node);
  }
  return node;
}

export function createProject(name: string): Project {
  nonempty(name, 'project.name');
  const now = new Date().toISOString();
  return {
    schemaVersion: 1,
    id: `project-${crypto.randomUUID()}`,
    name: name.trim(),
    revision: 0,
    createdAt: now,
    updatedAt: now,
    nodes: [],
    edges: [],
    assets: {},
    tasks: [],
    library: [],
    elements: [],
    templates: [],
    viewport: { x: 0, y: 0, zoom: 1 },
  };
}

function execute(project: Project, command: unknown, depth = 0, budget = { count: 0 }): boolean {
  if (++budget.count > 10000 || depth > 16) fail('Command batch is too large or deeply nested');
  record(command, 'command');
  nonempty(command.type, 'command.type', 100);
  const shape: Record<string, string[]> = {
    set_production_plan: ['nodeId', 'expectedPlanRevision', 'plan'],
    record_production_review: ['nodeId', 'expectedPlanRevision', 'eventId', 'createdAt', 'author', 'review'],
    batch: ['commands', 'insert'],
    create_node: ['node', 'autoPlace'],
    patch_node: ['id', 'patch', 'expectedConfig'],
    set_node_annotation: ['nodeId', 'annotation', 'actor', 'expected'],
    toggle_node_pin: ['id', 'color', 'expected'],
    delete_nodes: ['ids'],
    restore_deleted: ['id'],
    move_nodes: ['moves'],
    reorder_stack_members: ['stackId', 'memberIds'],
    connect: ['edge'],
    delete_edges: ['ids'],
    reorder_references: ['nodeId', 'edgeIds', 'expectedEdgeIds', 'expectedReferences'],
    add_asset: ['asset'],
    set_task: ['task'],
    dismiss_failed_slot: ['nodeId', 'taskId'],
    set_node_prompt: ['nodeId', 'prompt', 'promptDocument', 'expected'],
    rename_project: ['name'],
    set_viewport: ['viewport'],
    save_to_library: ['assetId'],
    remove_from_library: ['assetId'],
    save_library_entry: ['entry'],
    delete_library_entry: ['id'],
    save_library_folder: ['folder'],
    delete_library_folder: ['id'],
    save_element: ['element'],
    delete_element: ['id'],
    save_template: ['template'],
    delete_template: ['id'],
    undo: [],
    redo: [],
  };
  if (!own(shape, command.type)) fail(`Unsupported command ${command.type}`);
  keys(command, ['type', ...shape[command.type]], 'command');
  switch (command.type) {
    case 'record_production_review': {
      const node = project.nodes.find(node => node.id === command.nodeId);
      if (!node?.productionPlan || node.productionPlan.revision !== command.expectedPlanRevision)
        fail('制作计划已变化，请重新读取');
      const event = appendProductionReview(
        project,
        node.productionPlan,
        command.review,
        command.eventId,
        command.author,
        command.createdAt,
      );
      const original = node.productionPlan;
      // Reuse the same lock/shape/link validation, then append immutable history.
      execute(
        project,
        {
          type: 'set_production_plan',
          nodeId: node.id,
          expectedPlanRevision: original.revision,
          plan: { ...original, revision: original.revision + 1 },
        },
        depth + 1,
        budget,
      );
      node.productionPlan = productionPlanSchema.parse({
        ...node.productionPlan,
        reviews: [...(original.reviews ?? []), event],
      });
      return true;
    }
    case 'set_production_plan': {
      id(command.nodeId, 'nodeId');
      const node = project.nodes.find(node => node.id === command.nodeId);
      if (!node?.productionPlan || node.productionPlan.revision !== command.expectedPlanRevision)
        fail('制作计划已变化，请重新读取');
      const plan = productionPlanSchema.parse(command.plan);
      if (plan.revision !== node.productionPlan.revision + 1) fail('无效的制作计划版本');
      if (JSON.stringify(plan.reviews ?? []) !== JSON.stringify(node.productionPlan.reviews ?? []))
        fail('审阅历史只能追加');
      const seen = new Set<string>(),
        pending = [node];
      while (pending.length) {
        const current = pending.pop()!;
        if (seen.has(current.id)) continue;
        seen.add(current.id);
        if (current.locked) fail('制作计划或所属容器已锁定');
        for (const parentId of [current.parentId, current.stackId]) {
          const parent = project.nodes.find(node => node.id === parentId);
          if (parent) pending.push(parent);
        }
      }
      validatePlanLinks(project, plan);
      node.productionPlan = structuredClone(plan);
      refreshProductionPlanContent(node, plan);
      return true;
    }
    case 'set_node_annotation': {
      id(command.nodeId, 'nodeId');
      enumValue(command.actor, ['human', 'agent'], 'actor');
      const node = project.nodes.find(n => n.id === command.nodeId);
      if (!node) fail('Node not found');
      if (JSON.stringify(command.expected) !== JSON.stringify(annotationIdentity(node, project.nodes)))
        fail('标注或内容已变化，请重新读取');
      if (node.annotation?.author === 'human' && command.actor === 'agent') fail('Agent 不能覆盖或清除人工标注');
      const seen = new Set<string>(),
        pending = [node];
      while (pending.length) {
        const current = pending.pop()!;
        if (seen.has(current.id)) continue;
        seen.add(current.id);
        if (current.locked) fail('节点或所属容器已锁定');
        for (const ownerId of [current.parentId, current.stackId]) {
          const owner = project.nodes.find(n => n.id === ownerId);
          if (owner) pending.push(owner);
        }
      }
      if (command.annotation !== null) {
        const parsed = nodeAnnotationSchema.safeParse(command.annotation);
        if (!parsed.success || parsed.data.author !== command.actor) fail('Invalid annotation author or fields');
        const next = { ...node, annotation: parsed.data };
        if (annotationStatus(next, project.nodes) !== 'current') fail('标注证据与当前内容不匹配');
        const evidence = parsed.data.evidence;
        if (evidence.kind === 'image' || evidence.kind === 'video') {
          const asset = project.assets[evidence.assetId];
          if (!asset || asset.kind !== evidence.kind) fail('标注素材不存在或类型不符');
          if (
            evidence.kind === 'video' &&
            (asset.duration === undefined || evidence.sampledTimes.some(t => t >= asset.duration!))
          )
            fail('视频取样点超出素材时长');
        }
      }
      if (JSON.stringify(node.annotation ?? null) === JSON.stringify(command.annotation)) return false;
      if (command.annotation === null) delete node.annotation;
      else node.annotation = structuredClone(command.annotation) as CanvasNode['annotation'];
      return true;
    }
    case 'batch': {
      array(command.commands, 'commands');
      // Validate against the entry snapshot too: nested unlocks cannot erase
      // the lock protecting a later edit in this same atomic transaction.
      const checkEntryLocks = (items: Command[], level = 0) => {
        if (level > 16) fail('Batch nesting exceeds lock validation limit');
        for (const item of items) {
          if (item.type === 'batch') {
            array(item.commands, 'commands');
            checkEntryLocks(item.commands, level + 1);
          }
        }
      };
      checkEntryLocks(command.commands as Command[]);
      let changed = false;
      if (depth && command.insert !== undefined) fail('Cannot nest insertion batches');
      const inserted =
        command.insert === undefined
          ? undefined
          : prepareInsertion(project, command.commands as Command[], command.insert, assertNode);
      let automatic: Map<string, CanvasNode> | undefined;
      for (const nested of command.commands as Command[]) {
        let prepared =
          inserted && nested.type === 'create_node' ? { ...nested, node: inserted.get(nested.node.id)! } : nested;
        if (nested.type === 'create_node' && nested.autoPlace === true) {
          // Resolve a whole creation batch together, at the first create's
          // commit boundary. Earlier queued writes are already fixed obstacles.
          if (!automatic) {
            const fresh = (command.commands as Command[]).flatMap(c =>
              c.type === 'create_node' && c.autoPlace === true ? [c.node] : [],
            );
            fresh.forEach(assertNode);
            automatic = new Map(
              placeMediaGroup(fresh, project.nodes, Infinity, {
                submissionTimes: layoutSubmissionTimes(project.tasks),
              }).map(node => [node.id, node]),
            );
          }
          prepared = { ...nested, node: automatic.get(nested.node.id)!, autoPlace: false };
        }
        changed = execute(project, prepared, depth + 1, budget) || changed;
      }
      return changed;
    }
    case 'create_node': {
      if (command.autoPlace !== undefined && typeof command.autoPlace !== 'boolean') fail('autoPlace must be boolean');
      assertNode(command.node);
      const node = command.node;
      if (project.nodes.some(existing => existing.id === node.id)) fail('Node id already exists');
      // Resolve against the document at commit time, including earlier batch
      // members and queued UI/Agent creates, using the existing placement policy.
      const created = structuredClone(
        command.autoPlace
          ? placeMediaGroup([node], project.nodes, Infinity, {
              submissionTimes: layoutSubmissionTimes(project.tasks),
            })[0]
          : node,
      );
      assertNode(created);
      assertActiveProvider(created.config);
      if (created.productionPlan) {
        validatePlanLinks(project, created.productionPlan);
        refreshProductionPlanContent(created, created.productionPlan);
      }
      if (created.kind === 'text') created.height = textNodeHeight(created);
      retainLocalEditPromptOrigin(project, created);
      project.nodes.push(created);
      return true;
    }
    case 'patch_node': {
      id(command.id);
      record(command.patch, 'patch');
      keys(command.patch, PATCH_KEYS, 'patch');
      const index = project.nodes.findIndex(node => node.id === command.id);
      if (index < 0) fail('Node not found');
      if (project.nodes[index].productionPlan && (own(command.patch, 'text') || own(command.patch, 'html')))
        fail('制作计划正文由结构化计划生成；请打开制作计划修改');
      if (own(command, 'expectedConfig')) {
        if (command.expectedConfig !== null) assertConfig(command.expectedConfig);
        if (JSON.stringify(project.nodes[index].config ?? null) !== JSON.stringify(command.expectedConfig))
          fail('模型参数已被其他操作修改，请核对后重试');
      }
      const next = {
        ...project.nodes[index],
        ...structuredClone(command.patch),
      };
      if (next.transcription && own(command.patch, 'text')) {
        if (next.transcription.status !== 'complete') fail('转写完成后才能校对');
        parseCanvasTranscript(next.text as string);
      }
      // A plain replacement is explicitly plain, never stale rich bindings with
      // new labels. Rich writes use the atomic expected-document command below.
      if (own(command.patch, 'prompt')) delete next.promptDocument;
      // An Agent placeholder status describes the empty slot; a real result replaces it.
      if ((own(command.patch, 'assetId') && next.assetId) || next.agentStatus === null) delete next.agentStatus;
      const patch: object = command.patch;
      if (next.kind === 'text' && TEXT_LAYOUT_KEYS.some(key => own(patch, key))) {
        if (!next.collapsed || next.textStyle === 'sticky') delete next.collapsed;
        next.height = textNodeHeight(next);
      }
      retainPromptEditOrigin(project, project.nodes[index], next);
      assertNode(next);
      if (own(command.patch, 'config')) assertActiveProvider(next.config);
      if (JSON.stringify(next) === JSON.stringify(project.nodes[index])) return false;
      project.nodes[index] = next;
      return true;
    }
    case 'set_node_prompt': {
      id(command.nodeId, 'nodeId');
      string(command.prompt, 'prompt');
      record(command.expected, 'expected');
      keys(command.expected, ['prompt', 'promptDocument'], 'expected');
      if (command.expected.prompt !== null) string(command.expected.prompt, 'expected.prompt');
      if (command.expected.promptDocument !== null) assertPromptDocument(command.expected.promptDocument);
      if (command.promptDocument !== null) {
        assertPromptDocument(command.promptDocument);
        if (promptDocumentText(command.promptDocument) !== command.prompt)
          fail('Prompt text must match its reference document projection');
      }
      const node = project.nodes.find(item => item.id === command.nodeId);
      if (!node) fail('Node not found');
      let target: CanvasNode | undefined = node;
      const visited = new Set<string>();
      while (target) {
        if (target.locked || visited.has(target.id)) fail('节点或所属分组已锁定，不能修改提示词');
        visited.add(target.id);
        target = target.parentId ? project.nodes.find(item => item.id === target!.parentId) : undefined;
      }
      if (
        (node.prompt ?? null) !== command.expected.prompt ||
        !promptDocumentsEqual(node.promptDocument, command.expected.promptDocument ?? undefined)
      )
        fail('提示词或引用文档已被修改，请重新检查后保存');
      const next = { ...node, prompt: command.prompt };
      if (command.promptDocument === null) delete next.promptDocument;
      else next.promptDocument = normalizePromptDocument(command.promptDocument);
      retainPromptEditOrigin(project, node, next);
      const obsolete = new Set(obsoleteReferenceEdges(project, node.id, next.promptDocument));
      if (JSON.stringify(next) === JSON.stringify(node) && !obsolete.size) return false;
      project.edges = project.edges.filter(edge => !obsolete.has(edge.id));
      project.nodes[project.nodes.indexOf(node)] = next;
      return true;
    }
    case 'toggle_node_pin': {
      id(command.id);
      if (command.color !== null && !isPinColor(command.color))
        fail('Pin color must be null or a canonical lowercase hex color');
      record(command.expected, 'expected');
      keys(command.expected, ['pin', 'pins'], 'expected');
      if (command.expected.pin !== null) string(command.expected.pin, 'expected.pin', 100);
      if (command.expected.pins !== null && !isPinColors(command.expected.pins))
        fail('expected.pins must be null or valid canonical pins');
      const node = assertPinTarget(project, command.id);
      const actual = { pin: node.pin ?? null, pins: node.pins ?? null };
      if (actual.pin !== command.expected.pin || JSON.stringify(actual.pins) !== JSON.stringify(command.expected.pins))
        fail('颜色标记已被修改，请重新检查后再操作');
      const pins = toggledPinColors(node, command.color);
      if (command.color === null && node.pin === undefined && !node.pins?.length) return false;
      node.pins = pins;
      // Toggling preserves unknown legacy data. None is the explicit consent to
      // erase all marker data, including an unrecognized old single-color value.
      if (command.color === null) delete node.pin;
      return true;
    }
    case 'delete_nodes': {
      array(command.ids, 'ids');
      distinctIds(command.ids, 'ids');
      // Explicit stack and folder deletion owns their contents, unlike ordinary Group deletion.
      // Unstacking clears membership first in the same atomic batch.
      const removed = deletedNodeIds(project.nodes, command.ids as string[]);
      // An empty slot keeps its identity and outgoing references. Only an
      // explicit slot deletion removes the container and its connections.
      if (
        project.tasks.some(
          task =>
            (task.status === 'queued' || task.status === 'running') &&
            (removed.has(task.nodeId) || Boolean(task.resultNodeId && removed.has(task.resultNodeId))),
        )
      )
        fail('节点仍有生成任务，请等待完成或先取消任务；未删除素材槽位。');
      const count = project.nodes.length;
      const deleted = project.nodes.filter(node => removed.has(node.id));
      if (deleted.length) {
        project.trash ??= [];
        project.trash.push({
          id: `trash-${crypto.randomUUID()}`,
          deletedAt: new Date().toISOString(),
          nodes: structuredClone(deleted),
          edges: structuredClone(
            project.edges.filter(
              edge =>
                removed.has(edge.source) ||
                removed.has(edge.target) ||
                Boolean(edge.sourceMemberId && removed.has(edge.sourceMemberId)),
            ),
          ),
        });
      }
      project.nodes = project.nodes.filter(node => !removed.has(node.id));
      if (project.nodes.length === count) return false;
      project.edges = project.edges.filter(
        edge =>
          !removed.has(edge.source) &&
          !removed.has(edge.target) &&
          !(edge.sourceMemberId && removed.has(edge.sourceMemberId)),
      );
      for (const node of project.nodes) if (node.parentId && removed.has(node.parentId)) delete node.parentId;
      for (const node of project.nodes)
        if (node.kind === 'stack' && node.stackPrimaryId && removed.has(node.stackPrimaryId)) {
          const primary = project.nodes.filter(member => member.stackId === node.id).at(-1);
          node.stackPrimaryId = primary?.id;
          if (primary) node.width = (node.height * primary.width) / primary.height;
        }
      return true;
    }
    case 'restore_deleted': {
      id(command.id);
      const entry = project.trash?.find(item => item.id === command.id);
      if (!entry?.nodes.length) return false;
      const existing = new Set(project.nodes.map(node => node.id));
      if (entry.nodes.some(node => existing.has(node.id))) fail('节点 ID 已存在，无法覆盖恢复');
      const restored = structuredClone(entry.nodes);
      const all = new Map([...project.nodes, ...restored].map(node => [node.id, node]));
      for (const node of restored) {
        if (node.parentId && all.get(node.parentId)?.kind !== 'group') delete node.parentId;
        if (node.stackId && all.get(node.stackId)?.kind !== 'stack') delete node.stackId;
        // Unstack/extract can archive only the empty container after moving
        // its members out. Do not reclaim surviving nodes when restoring it.
        if (node.kind === 'stack' && node.stackPrimaryId && all.get(node.stackPrimaryId)?.stackId !== node.id) {
          node.stackPrimaryId = [...all.values()].filter(member => member.stackId === node.id).at(-1)?.id;
        }
      }
      project.nodes.push(...restored);
      entry.nodes = [];
      for (const batch of project.trash ?? []) {
        batch.edges = batch.edges.filter(edge => {
          if (!all.has(edge.source) || !all.has(edge.target)) return true;
          if (edge.sourceMemberId && all.get(edge.sourceMemberId)?.stackId !== edge.source) return true;
          if (
            !project.edges.some(
              current =>
                current.id === edge.id ||
                (current.source === edge.source &&
                  current.target === edge.target &&
                  current.role === edge.role &&
                  current.sourceMemberId === edge.sourceMemberId &&
                  current.sourceOutputIndex === edge.sourceOutputIndex),
            )
          )
            project.edges.push(edge);
          return false;
        });
      }
      project.trash = project.trash?.filter(batch => batch.nodes.length || batch.edges.length);
      return true;
    }
    case 'reorder_stack_members': {
      id(command.stackId);
      array(command.memberIds, 'memberIds');
      command.memberIds.forEach(value => id(value));
      const order = command.memberIds as string[];
      const stack = project.nodes.find(n => n.id === command.stackId);
      const members = project.nodes.filter(n => n.stackId === command.stackId);
      if (stack?.kind !== 'stack' || stack.locked || members.some(n => n.locked)) fail('Stack unavailable or locked');
      if (
        command.memberIds.length !== members.length ||
        new Set(command.memberIds).size !== members.length ||
        command.memberIds.some(value => !members.some(n => n.id === value))
      )
        fail('Member order must include every exact stack member');
      if (members.every((n, i) => n.id === order[i])) return false;
      const byId = new Map(members.map(n => [n.id, n]));
      let index = 0;
      project.nodes = project.nodes.map(n => (n.stackId === command.stackId ? byId.get(order[index++])! : n));
      return true;
    }
    case 'move_nodes': {
      array(command.moves, 'moves');
      const seen = new Set<string>();
      let changed = false;
      for (const move of command.moves) {
        record(move, 'move');
        keys(move, ['id', 'x', 'y'], 'move');
        id(move.id);
        finite(move.x, 'move.x');
        finite(move.y, 'move.y');
        if (seen.has(move.id)) fail('Duplicate move id');
        seen.add(move.id);
        const node = project.nodes.find(item => item.id === move.id);
        if (!node) fail('Node not found');
        if (node.locked) fail('Cannot move a locked node');
        if (node.x !== move.x || node.y !== move.y) {
          node.x = move.x;
          node.y = move.y;
          changed = true;
        }
      }
      return changed;
    }
    case 'connect': {
      assertEdge(command.edge);
      const edge = command.edge;
      if (
        project.edges.some(
          item =>
            item.id === edge.id ||
            (item.source === edge.source &&
              item.target === edge.target &&
              item.role === edge.role &&
              item.sourceMemberId === edge.sourceMemberId &&
              item.sourceOutputIndex === edge.sourceOutputIndex),
        )
      )
        fail('Duplicate connection');
      if (!project.nodes.some(node => node.id === edge.source) || !project.nodes.some(node => node.id === edge.target))
        fail('Connection requires existing nodes');
      if (project.nodes.find(node => node.id === edge.target)!.edit)
        fail('剪辑节点不接受连线，请使用「加入剪辑」添加素材');
      if (
        edge.sourceMemberId &&
        (project.nodes.find(node => node.id === edge.source)?.kind !== 'stack' ||
          project.nodes.find(node => node.id === edge.sourceMemberId)?.stackId !== edge.source)
      )
        fail('Connection requires an existing member of the source stack');
      if (
        edge.sourceOutputIndex !== undefined &&
        !['image', 'video'].includes(project.nodes.find(node => node.id === edge.source)!.kind)
      )
        fail('Batch output connections require an image or video source');
      project.edges.push(structuredClone(edge));
      return true;
    }
    case 'reorder_references': {
      id(command.nodeId, 'nodeId');
      array(command.edgeIds, 'edgeIds');
      array(command.expectedEdgeIds, 'expectedEdgeIds');
      distinctIds(command.edgeIds, 'edgeIds');
      distinctIds(command.expectedEdgeIds, 'expectedEdgeIds');
      const orderedIds = command.edgeIds as string[];
      assertReferences(command.expectedReferences);
      const snapshot = command.expectedReferences.map(reference => ({
        edgeId: reference.edgeId,
        sourceNodeId: reference.sourceNodeId,
        role: reference.role,
        ...(reference.sourceMemberId ? { sourceMemberId: reference.sourceMemberId } : {}),
        ...(reference.sourceOutputIndex !== undefined ? { sourceOutputIndex: reference.sourceOutputIndex } : {}),
        ...(reference.assetId ? { assetId: reference.assetId } : {}),
        ...(reference.text === undefined ? {} : { text: reference.text }),
      }));
      if (JSON.stringify(snapshot) !== JSON.stringify(orderedReferences(project, command.nodeId)))
        fail('引用素材或角色已变化，请重新检查后排序');
      const byId = new Map(project.nodes.map(node => [node.id, node]));
      let target = byId.get(command.nodeId);
      if (!target || !['image', 'video', 'audio', 'text'].includes(target.kind))
        fail('引用排序目标不存在或不是生成节点');
      const visited = new Set<string>();
      while (target) {
        if (visited.has(target.id)) fail('引用排序目标包含循环分组');
        visited.add(target.id);
        if (target.locked) fail('节点或所属分组已锁定，不能更改引用顺序');
        if (!target.parentId) break;
        target = byId.get(target.parentId);
        if (!target || target.kind !== 'group') fail('引用排序目标所属分组无效');
      }
      if (
        project.tasks.some(
          task =>
            (task.nodeId === command.nodeId || task.resultNodeId === command.nodeId) &&
            ['queued', 'running'].includes(task.status),
        )
      )
        fail('节点正在生成，请等待任务结束后更改引用顺序');
      const references = project.edges.filter(edge => edge.target === command.nodeId && edge.role !== 'derived');
      const previous = references.map(edge => edge.id);
      if (JSON.stringify(previous) !== JSON.stringify(command.expectedEdgeIds))
        fail('引用已被其他操作修改，请重新检查顺序');
      const byEdge = new Map(references.map(edge => [edge.id, edge]));
      if (command.edgeIds.length !== previous.length || command.edgeIds.some(edgeId => !byEdge.has(edgeId as string)))
        fail('引用排序必须完整保留当前节点的每个输入');
      if (JSON.stringify(previous) === JSON.stringify(command.edgeIds)) return false;
      let position = 0;
      // Replace only this target's input slots. Preserve unrelated target order,
      // derived provenance edges, edge identity and every media asset verbatim.
      project.edges = project.edges.map(edge => (byEdge.has(edge.id) ? byEdge.get(orderedIds[position++])! : edge));
      return true;
    }
    case 'delete_edges': {
      array(command.ids, 'ids');
      distinctIds(command.ids, 'ids');
      const count = project.edges.length;
      project.edges = project.edges.filter(edge => !(command.ids as string[]).includes(edge.id));
      return project.edges.length !== count;
    }
    case 'add_asset': {
      assertAsset(command.asset);
      if (own(project.assets, command.asset.id)) {
        if (JSON.stringify(project.assets[command.asset.id]) === JSON.stringify(command.asset)) return false;
        fail('Assets are immutable; use a new asset id');
      }
      project.assets[command.asset.id] = structuredClone(command.asset);
      return true;
    }
    case 'dismiss_failed_slot': {
      if (depth) fail('Dismiss failed slots individually');
      id(command.nodeId);
      id(command.taskId);
      return dismissSlot(project, command.nodeId, command.taskId);
    }
    case 'set_task': {
      assertTask(command.task);
      const task = command.task;
      const index = project.tasks.findIndex(item => item.id === task.id);
      if (index >= 0) {
        const previous = project.tasks[index];
        if (
          previous.batchId !== task.batchId ||
          JSON.stringify(previous.batchSlot) !== JSON.stringify(task.batchSlot) ||
          previous.nodeId !== task.nodeId ||
          previous.resultNodeId !== task.resultNodeId ||
          previous.kind !== task.kind ||
          previous.createdAt !== task.createdAt ||
          previous.prompt !== task.prompt ||
          !promptDocumentsEqual(previous.promptDocument, task.promptDocument) ||
          (previous.providerRequestId !== undefined && previous.providerRequestId !== task.providerRequestId) ||
          JSON.stringify(previous.config) !== JSON.stringify(task.config) ||
          JSON.stringify(previous.referenceAssetIds) !== JSON.stringify(task.referenceAssetIds) ||
          JSON.stringify(previous.inputReferences) !== JSON.stringify(task.inputReferences) ||
          previous.retryOfTaskId !== task.retryOfTaskId ||
          previous.jobInstance !== task.jobInstance ||
          previous.jobWriteRevision !== task.jobWriteRevision ||
          previous.jobPrincipal !== task.jobPrincipal ||
          previous.targetFingerprint !== task.targetFingerprint
        )
          fail('A task request is immutable; create a new task for a retry');
        const transitions: Record<GenerationTask['status'], GenerationTask['status'][]> = {
          queued: ['queued', 'running', 'failed', 'cancelled', 'interrupted'],
          running: ['running', 'succeeded', 'failed', 'cancelled', 'interrupted'],
          succeeded: ['succeeded'],
          failed: ['failed'],
          cancelled: ['cancelled'],
          interrupted: ['interrupted', 'running', 'succeeded', 'failed', 'cancelled'],
        };
        if (!transitions[previous.status].includes(task.status))
          fail(`Invalid task transition ${previous.status} → ${task.status}`);
        const completingMissingLastFrame =
          previous.status === 'succeeded' &&
          previous.missingLastFrame === true &&
          task.status === 'succeeded' &&
          task.missingLastFrame !== true &&
          JSON.stringify({ ...previous, missingLastFrame: undefined, error: undefined, updatedAt: '' }) ===
            JSON.stringify({ ...task, missingLastFrame: undefined, error: undefined, updatedAt: '' });
        if (
          ['succeeded', 'failed', 'cancelled'].includes(previous.status) &&
          !completingMissingLastFrame &&
          JSON.stringify(previous) !== JSON.stringify(task)
        )
          fail('Terminal tasks are immutable');
        if (Date.parse(task.updatedAt) < Date.parse(previous.updatedAt)) fail('Stale task update');
        if (JSON.stringify(previous) === JSON.stringify(task)) return false;
        project.tasks[index] = structuredClone(task);
      } else project.tasks.push(structuredClone(task));
      return true;
    }
    case 'rename_project':
      nonempty(command.name, 'project.name');
      if (project.name === command.name.trim()) return false;
      project.name = command.name.trim();
      return true;
    case 'set_viewport': {
      assertViewport(command.viewport);
      if (JSON.stringify(command.viewport) === JSON.stringify(project.viewport)) return false;
      project.viewport = {
        x: command.viewport.x,
        y: command.viewport.y,
        zoom: command.viewport.zoom,
      };
      return true;
    }
    case 'save_to_library':
      id(command.assetId);
      if (!own(project.assets, command.assetId)) fail('Asset not found');
      if (project.library.includes(command.assetId)) return false;
      if (project.libraryEntries === undefined) project.library.push(command.assetId);
      else {
        project.libraryEntries.push({
          id: nextLibraryEntryId(project.libraryEntries, command.assetId),
          assetId: command.assetId,
          name: project.assets[command.assetId].name,
        });
        syncLibrary(project);
      }
      return true;
    case 'remove_from_library':
      id(command.assetId);
      if (!project.library.includes(command.assetId)) return false;
      project.library = project.library.filter(item => item !== command.assetId);
      if (project.libraryEntries !== undefined) {
        project.libraryEntries = project.libraryEntries.filter(entry => entry.assetId !== command.assetId);
        syncLibrary(project);
      }
      return true;
    case 'save_library_entry': {
      assertLibraryEntry(command.entry);
      const entries = projectLibraryEntries(project);
      const entry = structuredClone(command.entry);
      const index = entries.findIndex(existing => existing.id === entry.id);
      if (index >= 0) {
        if (JSON.stringify(entries[index]) === JSON.stringify(entry)) return false;
        entries[index] = entry;
      } else entries.push(entry);
      project.libraryEntries = entries;
      syncLibrary(project);
      return true;
    }
    case 'delete_library_entry': {
      id(command.id);
      const entries = projectLibraryEntries(project);
      const next = entries.filter(entry => entry.id !== command.id);
      if (next.length === entries.length) return false;
      project.libraryEntries = next;
      syncLibrary(project);
      return true;
    }
    case 'save_library_folder': {
      assertLibraryFolder(command.folder);
      const folders = project.libraryFolders ?? [];
      const folder = structuredClone(command.folder);
      const index = folders.findIndex(entry => entry.id === folder.id);
      if (index >= 0) {
        if (JSON.stringify(folders[index]) === JSON.stringify(folder)) return false;
        folders[index] = folder;
      } else folders.push(folder);
      project.libraryFolders = folders;
      return true;
    }
    case 'delete_library_folder': {
      id(command.id);
      const folder = project.libraryFolders?.find(entry => entry.id === command.id);
      if (!folder) return false;
      project.libraryFolders = project
        .libraryFolders!.filter(entry => entry.id !== folder.id)
        .map(entry => {
          if (entry.parentId !== folder.id) return entry;
          const { parentId: _previous, ...rest } = entry;
          return folder.parentId === undefined ? rest : { ...rest, parentId: folder.parentId };
        });
      if (project.libraryEntries !== undefined)
        project.libraryEntries = project.libraryEntries.map(entry => {
          if (entry.folderId !== folder.id) return entry;
          const { folderId: _previous, ...rest } = entry;
          return folder.parentId === undefined ? rest : { ...rest, folderId: folder.parentId };
        });
      return true;
    }
    case 'save_element': {
      assertElement(command.element);
      const element = structuredClone(command.element);
      const index = project.elements.findIndex(item => item.id === element.id);
      if (index >= 0) {
        if (JSON.stringify(project.elements[index]) === JSON.stringify(element)) return false;
        project.elements[index] = element;
      } else project.elements.push(element);
      return true;
    }
    case 'delete_element': {
      id(command.id);
      const next = project.elements.filter(element => element.id !== command.id);
      if (next.length === project.elements.length) return false;
      project.elements = next;
      return true;
    }
    case 'save_template': {
      assertTemplate(command.template);
      const template = structuredClone(command.template);
      const index = project.templates.findIndex(item => item.id === template.id);
      if (index >= 0) {
        if (JSON.stringify(project.templates[index]) === JSON.stringify(template)) return false;
        project.templates[index] = template;
      } else project.templates.push(template);
      return true;
    }
    case 'delete_template': {
      id(command.id);
      const next = project.templates.filter(template => template.id !== command.id);
      if (next.length === project.templates.length) return false;
      project.templates = next;
      return true;
    }
    case 'undo':
    case 'redo':
      fail('Undo/redo must be handled by the project history service');
    default:
      fail('Unknown command');
  }
}

/** Same result as applyCommand for a top-level set_viewport on an already
 * validated stored project, without full validation or a deep copy. The
 * returned project shares every other field with the input. */
export function applyViewportCommand(project: Project, command: unknown): Project {
  record(command, 'command');
  if (command.type !== 'set_viewport') fail('Expected set_viewport');
  keys(command, ['type', 'viewport'], 'command');
  assertViewport(command.viewport);
  if (JSON.stringify(command.viewport) === JSON.stringify(project.viewport)) return project;
  if (project.revision === Number.MAX_SAFE_INTEGER) fail('Project revision exhausted');
  return {
    ...project,
    viewport: { x: command.viewport.x, y: command.viewport.y, zoom: command.viewport.zoom },
    revision: project.revision + 1,
    updatedAt: new Date().toISOString(),
  };
}

/** What a node sits in: a stack member belongs to its stack (its own parentId may predate the stack and
 * is not moved with it); any other node to its parent group. */
export const containerId = (node: Pick<CanvasNode, 'parentId' | 'stackId'>) => node.stackId ?? node.parentId;

/** What deleting these nodes removes: a stack owns its members and a folder (folded group) owns everything
 * inside it, while an ordinary group only lets its children go. One rule for the command and its confirmation. */
export function deletedNodeIds(nodes: readonly CanvasNode[], ids: readonly string[]): Set<string> {
  const removed = new Set(ids);
  const byId = new Map(nodes.map(node => [node.id, node]));
  const owners = (node: CanvasNode) => {
    for (let owner = byId.get(containerId(node) ?? ''); owner; owner = byId.get(containerId(owner) ?? ''))
      if (removed.has(owner.id) && owner.kind === 'group' && owner.folded) return true;
    return false;
  };
  for (const node of nodes) if (owners(node)) removed.add(node.id);
  for (const node of nodes) if (node.stackId && removed.has(node.stackId)) removed.add(node.id);
  return removed;
}

/** Folders that sit (at any depth) inside another folder. */
function nestedFolderIds(project: Project): Set<string> {
  const byId = new Map(project.nodes.map(node => [node.id, node]));
  const nested = new Set<string>();
  for (const node of project.nodes) {
    if (node.kind !== 'group' || node.folded !== true) continue;
    for (let owner = byId.get(node.parentId ?? ''); owner; owner = byId.get(owner.parentId ?? ''))
      if (owner.kind === 'group' && owner.folded === true) {
        nested.add(node.id);
        break;
      }
  }
  return nested;
}

/** No input mutation; a rejected nested command leaves the entire original project untouched.
 * Folders are one level: every create/fold/move command, from the UI and the Agent alike, ends here. */
export function applyCommand(project: Project, command: Command): Project {
  assertProject(project);
  const next = structuredClone(project);
  if (!execute(next, command)) return project;
  if (project.revision === Number.MAX_SAFE_INTEGER) fail('Project revision exhausted');
  next.revision = project.revision + 1;
  next.updatedAt = new Date().toISOString();
  assertProject(next);
  const before = nestedFolderIds(project);
  for (const id of nestedFolderIds(next)) if (!before.has(id)) fail('文件夹只能有一层，不能在文件夹里再放文件夹');
  return next;
}

/** Copies nodes/internal edges and shares immutable bytes. 3D copies fork their
 * editable source identity so subsequent versions and films belong to one card.
 * Same-canvas manual duplicate may retain external input sources; clipboard/subgraph
 * clones keep their original detached boundary unless this is requested. */
export function duplicateNodes(
  project: Project,
  ids: string[],
  offset = { x: 32, y: 32 },
  options: { preserveInputs?: boolean } = {},
): { command: Command; nodeIds: string[] } {
  assertProject(project);
  array(ids, 'ids');
  distinctIds(ids, 'ids');
  finite(offset.x, 'offset.x');
  finite(offset.y, 'offset.y');
  record(options, 'duplicate options');
  keys(options, ['preserveInputs'], 'duplicate options');
  if (options.preserveInputs !== undefined && typeof options.preserveInputs !== 'boolean')
    fail('preserveInputs must be boolean');
  const selected = new Set(ids);
  const nodes = project.nodes.filter(node => selected.has(node.id));
  if (nodes.length !== ids.length) fail('Cannot duplicate a missing node');
  const remap = new Map(nodes.map(node => [node.id, `${node.kind}-${crypto.randomUUID()}`]));
  // A single filter preserves interleaved internal/external input slot order.
  // Never copy outgoing edges or attach external derived provenance as input.
  const copiedEdges = project.edges.filter(
    edge =>
      selected.has(edge.target) && (selected.has(edge.source) || (options.preserveInputs && edge.role !== 'derived')),
  );
  const edgeRemap = new Map(copiedEdges.map(edge => [edge.id, `edge-${crypto.randomUUID()}`]));
  const promptNodeRemap = new Map(remap);
  for (const edge of copiedEdges) if (!selected.has(edge.source)) promptNodeRemap.set(edge.source, edge.source);
  const commands: Command[] = [];
  const promptSources = indexPromptSources(project);
  for (const source of nodes) {
    const node = structuredClone(source);
    const baseline = nodePromptSource(source, promptSources);
    if (source.assetId && baseline) node.promptResultOrigin = { assetId: source.assetId, ...promptSnapshot(baseline) };
    for (const origin of [node.promptResultOrigin, node.promptEditOrigin]) {
      if (origin?.promptDocument)
        origin.promptDocument = remapPromptDocument(origin.promptDocument, promptNodeRemap, edgeRemap);
    }
    node.id = remap.get(source.id)!;
    delete node.dismissedSlotTaskId;
    node.createdAt = new Date().toISOString();
    if (node.promptDocument) node.promptDocument = remapPromptDocument(node.promptDocument, promptNodeRemap, edgeRemap);
    node.x += offset.x;
    node.y += offset.y;
    if (node.parentId) node.parentId = remap.get(node.parentId) ?? node.parentId;
    if (node.stackId) {
      const copiedStack = remap.get(node.stackId);
      if (copiedStack) node.stackId = copiedStack;
      else delete node.stackId;
    }
    if (node.stackPrimaryId) node.stackPrimaryId = remap.get(node.stackPrimaryId) ?? node.stackPrimaryId;
    if (node.composition)
      node.composition = remapComposition(
        node.composition,
        id => id,
        id => remap.get(id) ?? id,
      );
    // Only copying the edit and its output together preserves a live binding.
    if (node.editOutput) {
      const copiedSource = remap.get(node.editOutput.sourceEditNodeId);
      if (copiedSource) node.editOutput.sourceEditNodeId = copiedSource;
      else delete node.editOutput;
    }
    commands.push({ type: 'create_node', node });
  }
  // Remap the plan together with copied media/cuts, including regenerated
  // placement IDs. A detached clipboard must not retain a competing live cut.
  for (const command of commands) {
    if (command.type !== 'create_node' || !command.node.productionPlan) continue;
    const node = command.node,
      plan = node.productionPlan!;
    const originalCut = project.nodes.find(row => row.id === plan.cutNodeId);
    const copiedCut = commands.find(
      row => row.type === 'create_node' && row.node.id === remap.get(plan.cutNodeId ?? ''),
    );
    const copiedDocument = copiedCut?.type === 'create_node' ? copiedCut.node.edit : undefined;
    if (plan.scope.kind === 'selection') plan.scope.nodeIds = plan.scope.nodeIds.map(id => remap.get(id) ?? id);
    if (plan.scope.kind === 'cut') plan.scope.nodeId = remap.get(plan.scope.nodeId) ?? plan.scope.nodeId;
    if (copiedDocument) plan.cutNodeId = remap.get(plan.cutNodeId!)!;
    const detached = Boolean(plan.cutNodeId && !originalCut?.edit);
    if (detached) {
      delete plan.cutNodeId;
      if (plan.scope.kind === 'cut') plan.scope = { kind: 'selection', nodeIds: [node.id] };
      plan.requirements.assumptions = [
        ...plan.requirements.assumptions.slice(0, 29),
        '原剪辑节点未包含在复制内容中，已保留计划并断开关联。',
      ];
    }
    plan.shots = plan.shots.map(shot => {
      const next = {
        ...shot,
        sources: shot.sources.map(source => ({ ...source, nodeId: remap.get(source.nodeId) ?? source.nodeId })),
      };
      if (detached) {
        delete next.cutItemId;
        delete next.slotId;
      }

      return next;
    });
    refreshProductionPlanContent(node, plan);
  }
  // Linked cuts must exist when the shared create command validates a plan.
  const planCommands = commands.filter(command => command.type === 'create_node' && command.node.productionPlan);
  if (planCommands.length) {
    const ordinary = commands.filter(command => !planCommands.includes(command));
    commands.splice(0, commands.length, ...ordinary, ...planCommands);
  }
  for (const edge of copiedEdges)
    if (edge.sourceMemberId && selected.has(edge.source) && !selected.has(edge.sourceMemberId))
      fail('Cannot duplicate a fixed stack connection without its member');
  for (const edge of copiedEdges)
    commands.push({
      type: 'connect',
      edge: {
        ...edge,
        id: edgeRemap.get(edge.id)!,
        source: remap.get(edge.source) ?? edge.source,
        ...(edge.sourceMemberId ? { sourceMemberId: remap.get(edge.sourceMemberId) ?? edge.sourceMemberId } : {}),
        target: remap.get(edge.target)!,
      },
    });
  return {
    command: { type: 'batch', commands },
    nodeIds: nodes.map(node => remap.get(node.id)!),
  };
}
