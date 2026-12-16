import {
  assertPromptProviderSupport,
  hasPromptReferences,
  promptDocumentText,
  resolvePromptReferences,
  type PromptDocument,
} from '../media/prompt-document';
import type { GenerationReference, MediaAsset } from '../ipc/types';
import { PromptIssue } from '../media/prompt-issue';
import { assertPromptOrdinals } from '../media/prompt-ordinals';
import { isLocalTextModel } from './text-models';
import { localCliOf } from '../media/local-cli-media';
import { openkinoModelSpec } from './openkino-models';

/** Only these adapters define ordinary Text inputs as additional prompt context.
 * Bound rich-prompt mentions remain subject to their separate protocol guard. */
export function supportsTextReferences(model: string): boolean {
  return Boolean(isLocalTextModel(model) || localCliOf(model) || openkinoModelSpec(model));
}

/** Compose only the provider payload. Authored prompt and ordered task snapshots
 * stay unchanged, and replay supplies these same frozen Text values. */
export function buildGenerationPrompt(
  prompt: string,
  references: readonly GenerationReference[],
  model: string,
  document?: PromptDocument,
  assets: Record<string, Pick<MediaAsset, 'kind'>> = {},
): string {
  assertPromptProviderSupport(model.startsWith('openkino/') ? 'openkino' : 'local_cli', document, model);
  let requestPrompt = prompt;
  let imageMapping = '';
  if (document && hasPromptReferences(document)) {
    if (promptDocumentText(document) !== prompt) throw new PromptIssue('promptIssue.projectionMismatch');
    const mentions = resolvePromptReferences(document, references);
    const bindings = new Map<string, string>();
    let imageCount = 0;
    const counts = { image: 0, video: 0, audio: 0 };
    const openkinoStyle = openkinoModelSpec(model)?.promptRefStyle;
    const hasOpenkinoStyle = Boolean(openkinoStyle && openkinoStyle !== 'default');
    const multimodal =
      hasOpenkinoStyle ||
      (model.startsWith('openkino/') &&
        references.some(
          ref =>
            ref.text === undefined && ['video', 'audio'].includes(assets[ref.assetId ?? ref.sourceNodeId]?.kind ?? ''),
        ));
    const tokens = references.map(reference => {
      if (!multimodal || reference.text !== undefined) return undefined;
      const kind = assets[reference.assetId ?? reference.sourceNodeId]?.kind;
      if (!kind || kind === 'font' || kind === 'lut' || kind === 'model')
        throw new PromptIssue('promptIssue.unknownMedia');
      const ordinal = ++counts[kind];
      if (openkinoStyle === 'plain-zh') {
        return `${{ image: '图', video: '视频', audio: '音频' }[kind]}${ordinal}`;
      }
      if (openkinoStyle === 'at-zh') {
        return `@${{ image: '图片', video: '视频', audio: '音频' }[kind]}${ordinal}`;
      }
      return `@${{ image: 'Image', video: 'Video', audio: 'Audio' }[kind]}${ordinal}`;
    });
    const imagePositions = references.map(reference => (reference.text === undefined ? ++imageCount : undefined));
    for (const mention of mentions) {
      if (mention.status === 'unresolved') throw new PromptIssue(mention.issue);
      bindings.set(
        mention.partId,
        mention.reference.text === undefined
          ? multimodal
            ? tokens[mention.position - 1]!
            : `参考图${imagePositions[mention.position - 1]}`
          : `参考文本 ${mention.position}`,
      );
    }
    requestPrompt = document.parts
      .map(part => {
        if (part.type === 'text') return part.text;
        const binding = bindings.get(part.id);
        if (!binding) throw new PromptIssue('promptIssue.unbound');
        return binding;
      })
      .join('');
    if (imageCount && !multimodal)
      imageMapping = `图片顺序：${Array.from(
        { length: imageCount },
        (_, index) => `参考图${index + 1} = 第${index + 1}张输入图片`,
      ).join('；')}。`;
  }
  assertPromptOrdinals(requestPrompt, references, assets, model);
  const context: string[] = [];
  for (const [index, reference] of references.entries()) {
    if (reference.text === undefined) continue;
    if (!supportsTextReferences(model)) throw new PromptIssue('promptIssue.unsupportedText');
    if (!reference.text.trim()) throw new PromptIssue('promptIssue.emptyTextReference');
    context.push(`[参考文本 ${index + 1}]\n${reference.text}`);
  }
  return context.length || imageMapping
    ? [requestPrompt, imageMapping, ...context].filter(Boolean).join('\n\n')
    : requestPrompt;
}
