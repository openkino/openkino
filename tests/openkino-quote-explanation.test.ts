import { describe, expect, it } from 'vitest';
import type { GenerationConfig, GenerationQuote } from '../packages/shared/ipc/types';
import { explainGenerationQuote } from '../packages/shared/models/quote-explanation';
import { paymentItem, videoPaymentApproval } from '../packages/shared/ipc/payment-approval';
import type { CanvasVideoPlan } from '../packages/shared/domain/canvas-generation-plan';

/** Gateway quotes recorded for the same ~5.8 s input clip in video edit mode (720p). */
const breakdown = (unit: number, quantity: number, inputSeconds: number, billing: 'input' | 'max_output_input') => ({
  unit_credits: unit,
  quantity,
  input_seconds: inputSeconds,
  input_billing: billing,
  reference_count: 0,
  reference_credits: 0,
  markup_bps: 10_000,
  internal_units: 0,
});
const quotes: Record<string, GenerationQuote> = {
  'openkino/seedance-2.5': { credits: 55.7, breakdown: breakdown(1.5552, 30, 5.772421573306721, 'input') },
  'openkino/seedance-2.5-flash': { credits: 37.1, breakdown: breakdown(1.0368, 30, 5.772421573306721, 'input') },
  'openkino/happywan': { credits: 52.3, breakdown: breakdown(1.02858, 45, 5.772421573306721, 'input') },
  'openkino/kling-4.0': { credits: 12.1, breakdown: breakdown(1.008, 6, 6, 'max_output_input') },
};

const editConfig = (model: string, duration: number): GenerationConfig => ({
  provider: 'openkino',
  model,
  mode: '视频编辑',
  ratio: model.includes('kling') ? '16:9' : 'adaptive',
  resolution: '720p',
  duration,
  count: 1,
});

describe('video edit quote explanation', () => {
  it.each(['openkino/seedance-2.5', 'openkino/seedance-2.5-flash', 'openkino/happywan'])(
    '%s edit follows the input, so the quote reserves the longest output whatever duration is set',
    model => {
      const quote = quotes[model];
      // The gateway total is unit × (reserved output seconds + input seconds).
      const { unit_credits, quantity, input_seconds } = quote.breakdown;
      expect(unit_credits * (quantity + input_seconds)).toBeCloseTo(quote.credits, 0);
      for (const duration of [-1, 5, 6]) {
        const config = editConfig(model, duration);
        const zh = explainGenerationQuote(quote, 'video', config, 'zh-CN')!;
        expect(zh.autoDurationSeconds).toBe(quantity);
        expect(zh.short).toBe(`按 ${quantity} 秒上限预留`);
        expect(zh.detail).toContain(`输出 ${quantity} 秒`);
        expect(zh.detail).toContain('输入视频 5.8 秒');
        expect(zh.detail).toContain(`按该模型最长 ${quantity} 秒输出预留积分，与节点上设置的时长无关`);
        const en = explainGenerationQuote(quote, 'video', config, 'en')!;
        expect(en.detail).toContain(
          `reserves the model's longest ${quantity} s of output regardless of the node's duration`,
        );
      }
    },
  );

  it('Kling 4.0 edit is quoted on its set duration and only gets the per-second breakdown', () => {
    const config = editConfig('openkino/kling-4.0', 6);
    const explanation = explainGenerationQuote(quotes['openkino/kling-4.0'], 'video', config, 'zh-CN')!;
    expect(explanation.short).toBeUndefined();
    expect(explanation.autoDurationSeconds).toBeUndefined();
    expect(explanation.detail).toBe('12.1 积分：单价 1.008 积分/秒，输出 6 秒，输入视频 6 秒。');
  });

  it('does not call an output below the model limit a maximum-duration reservation', () => {
    const config = editConfig('openkino/seedance-2.5', -1);
    const quote = { credits: 24, breakdown: breakdown(2, 6, 6, 'input') };
    expect(explainGenerationQuote(quote, 'video', config, 'en')).toEqual({
      detail: '24 credits: 2 credits/s, 6 s output, 6 s input video.',
    });
  });

  it('does not claim that automatic text-to-video follows an input clip', () => {
    const config = { ...editConfig('openkino/seedance-2.5', -1), mode: '标准' };
    const quote = { credits: 60, breakdown: breakdown(2, 30, 0, 'input') };
    expect(explainGenerationQuote(quote, 'video', config)).toBeUndefined();
  });

  it.each([
    ['openkino/seedance-2.5', '视频续写'],
    ['openkino/seed-dubbing', '视频配音'],
  ])('does not label %s %s as a maximum-duration edit reservation', (model, mode) => {
    const config = { ...editConfig(model, -1), mode };
    const quote = { credits: 72, breakdown: breakdown(2, 30, 6, 'input') };
    const explanation = explainGenerationQuote(quote, 'video', config);
    expect(explanation?.detail).toBe('72 积分：单价 2 积分/秒，输出 30 秒，输入视频 6 秒。');
    expect(explanation?.short).toBeUndefined();
  });

  it('adds nothing for quotes without an input video or automatic duration, or for other kinds', () => {
    const t2v = { ...editConfig('openkino/kling-4.0', 5), mode: '标准' };
    expect(explainGenerationQuote({ credits: 8.4, breakdown: breakdown(1.68, 5, 0, 'input') }, 'video', t2v)).toBe(
      undefined,
    );
    expect(
      explainGenerationQuote(quotes['openkino/seedance-2.5'], 'image', editConfig('openkino/seedance-2.5', 6)),
    ).toBeUndefined();
  });

  it('shows "matches input duration" on the payment card and carries the explanation into the approval note', () => {
    const config = { ...editConfig('openkino/seedance-2.5', -1) };
    expect(paymentItem({ nodeId: 'n', title: 'S9', kind: 'video', config }, 'zh-CN').parameters).toContain(
      '时长随输入',
    );
    expect(paymentItem({ nodeId: 'n', title: 'S9', kind: 'video', config }, 'en').parameters).toContain(
      'Matches input duration',
    );
    const kling = editConfig('openkino/kling-4.0', 6);
    expect(paymentItem({ nodeId: 'n', title: 'S9', kind: 'video', config: kling }, 'zh-CN').parameters).not.toContain(
      '时长随输入',
    );
    const plan = {
      nodeId: 'n',
      projectId: 'p',
      title: 'S9',
      config,
      prompt: 'edit',
      generateAudio: true,
      quote: quotes['openkino/seedance-2.5'],
      quoteCredits: 55.7,
      cost: 'zh cost',
    } as unknown as CanvasVideoPlan;
    expect(videoPaymentApproval(plan, 'en').note).toContain("reserves the model's longest 30 s of output");
  });
});
