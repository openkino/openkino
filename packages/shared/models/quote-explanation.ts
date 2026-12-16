import type { GenerationConfig, GenerationQuote } from '../ipc/types';
import type { DesktopLocale } from '../ipc/desktop-language';
import { videoEditingUsesSourceDuration } from '../media/video-editing-config';
import { openkinoModelSpec } from './openkino-models';

export interface QuoteExplanation {
  /** A few words for the compact billing line (e.g. the canvas node), when the total needs one. */
  short?: string;
  /** Full plain-language breakdown of the gateway quote. */
  detail: string;
  /** Output seconds the gateway reserved for an automatic ("follows input") duration, when that applies. */
  autoDurationSeconds?: number;
}

const round = (value: number, digits = 2) => Number(value.toFixed(digits)).toString();

/** Whether this video request leaves the output length to the model (duration -1), e.g. Seedance/HappyWan video edit. */
export function usesAutoVideoDuration(config: GenerationConfig): boolean {
  return config.duration === -1 || videoEditingUsesSourceDuration(config) === true;
}

/**
 * Explains a gateway video quote: rate per second, billed output seconds and billed input-video seconds.
 *
 * For an automatic duration (duration -1, which Seedance 2.5 / 2.5 Flash and HappyWan video edit require so the
 * output follows the input clip) the gateway cannot know the output length in advance and reserves the model's
 * longest output (`breakdown.quantity`, e.g. 30 s or 45 s) on top of the input seconds. The duration set on the
 * node is not sent, so it does not change the quote. Returns undefined for non-video kinds or when the quote has no
 * per-second breakdown worth explaining.
 */
export function explainGenerationQuote(
  quote: GenerationQuote,
  kind: 'image' | 'video' | 'audio' | string,
  config: GenerationConfig,
  locale: DesktopLocale = 'zh-CN',
): QuoteExplanation | undefined {
  if (kind !== 'video') return undefined;
  const { unit_credits: unit, quantity, input_seconds: inputSeconds } = quote.breakdown;
  const auto = usesAutoVideoDuration(config);
  if (!auto && !(inputSeconds > 0)) return undefined;
  const maxSeconds = Math.max(0, ...(openkinoModelSpec(config.model)?.durations ?? []));
  const zh = locale === 'zh-CN';
  const parts = zh
    ? [
        `单价 ${round(unit, 4)} 积分/秒`,
        `输出 ${round(quantity, 1)} 秒`,
        ...(inputSeconds > 0 ? [`输入视频 ${round(inputSeconds, 1)} 秒`] : []),
      ]
    : [
        `${round(unit, 4)} credits/s`,
        `${round(quantity, 1)} s output`,
        ...(inputSeconds > 0 ? [`${round(inputSeconds, 1)} s input video`] : []),
      ];
  const breakdown = zh
    ? `${quote.credits} 积分：${parts.join('，')}。`
    : `${quote.credits} credits: ${parts.join(', ')}.`;
  if (!auto) return { detail: breakdown };
  const ceiling = maxSeconds > 0 && quantity >= maxSeconds;
  const detail = zh
    ? `${breakdown}时长随输入：平台报价不知道成片时长，按${ceiling ? '该模型最长' : ''} ${round(quantity, 1)} 秒输出预留积分，与节点上设置的时长无关（该模式不发送时长）；按实际账单结算。`
    : `${breakdown} Duration follows the input: the platform cannot know the output length when quoting, so it reserves ${ceiling ? "the model's longest " : ''}${round(quantity, 1)} s of output regardless of the node's duration setting (this mode sends no duration); the final charge follows the actual bill.`;
  return {
    short: zh ? `按 ${round(quantity, 1)} 秒上限预留` : `reserves ${round(quantity, 1)} s max`,
    detail,
    autoDurationSeconds: quantity,
  };
}
