import { desktopMessage } from '../i18n/desktop-i18n';
import type { DesktopLocale } from '../ipc/desktop-language';
import { LOCAL_GENERATION_RECOVERY_STAGE } from './generation-submission';

export const generationStages = {
  preparing: 'preparing-generation-request',
  recovering: 'recovering-cloud-result',
  uploading: 'uploading-generation-references',
  submitting: 'submitting-generation-request',
  providerQueued: 'generation-provider-queued',
  providerRunning: 'generation-provider-running',
  readingResult: 'reading-generation-result',
  saving: 'saving-generation-result',
} as const;

const messages = {
  [generationStages.preparing]: 'history.progress.preparing',
  [generationStages.recovering]: 'history.checking',
  [generationStages.uploading]: 'generation.stage.uploading',
  [generationStages.submitting]: 'generation.stage.submitting',
  [generationStages.providerQueued]: 'generation.stage.providerQueued',
  [generationStages.providerRunning]: 'generation.stage.providerRunning',
  [generationStages.readingResult]: 'generation.stage.readingResult',
  [generationStages.saving]: 'history.progress.saving',
  [LOCAL_GENERATION_RECOVERY_STAGE]: 'history.progress.recoveringLocal',
} as const;

/** Local CLI stages carry the CLI name and media kind so the renderer can word them in the viewer's language. */
export type LocalCliStageStep = 'submit' | 'generating' | 'saving';
export type LocalCliStageMedia = 'text' | 'image' | 'video';
export function localCliStage(step: LocalCliStageStep, cli: string, media: LocalCliStageMedia) {
  return `local-cli:${step}:${media}:${cli}`;
}
const localCliStagePattern = /^local-cli:(submit|generating|saving):(text|image|video):(.+)$/;

export function generationStageLabel(locale: DesktopLocale, stage: string) {
  const local = localCliStagePattern.exec(stage);
  if (local) {
    const [, step, media, cli] = local as unknown as [string, LocalCliStageStep, LocalCliStageMedia, string];
    return desktopMessage(locale, `generation.stage.local.${step}`, {
      cli,
      media: desktopMessage(locale, `generation.stage.media.${media}`),
    });
  }
  return Object.hasOwn(messages, stage) ? desktopMessage(locale, messages[stage as keyof typeof messages]) : stage;
}
