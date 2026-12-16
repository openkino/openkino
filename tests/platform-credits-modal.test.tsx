// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DesktopLanguageProvider } from '../apps/desktop/renderer/shared-ui/desktop-language';
import { PlatformCreditsModal } from '../apps/desktop/renderer/settings/PlatformCreditsModal';
import type { DesktopLanguage } from '../packages/shared/ipc/desktop-language';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function installStudioMock(locale: DesktopLanguage['locale']) {
  (window as unknown as { studio: unknown }).studio = {
    onDesktopLanguage: () => () => {},
    desktopLanguage: vi.fn().mockResolvedValue({ locale }),
    platformCommand: vi.fn().mockResolvedValue({ authenticated: false, packs: [] }),
    onPlatformAccountChanged: () => () => {},
    platformAuth: vi.fn(),
    platformOpenWebsite: vi.fn(),
    copyText: vi.fn(),
  };
}

async function renderRatesModal(locale: DesktopLanguage['locale']) {
  installStudioMock(locale);
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(
      <DesktopLanguageProvider>
        <PlatformCreditsModal initialTab='rates' onClose={() => {}} />
      </DesktopLanguageProvider>,
    );
  });
  await act(async () => {
    await Promise.resolve();
  });
  return {
    cleanup: async () => {
      await act(async () => {
        root.unmount();
      });
      host.remove();
    },
  };
}

describe('PlatformCreditsModal Model Rates', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it.each([
    {
      locale: 'zh-CN' as const,
      headers: ['模型', '规格', 'OpenKino 价格', '官方原价', '节省'],
      h3Save: '节省 16% ↓',
      h3MaxSave: '节省 14% ↓',
      parityLabel: '官方同价',
      payPerUseLabel: '按量直付',
      directRouteLabel: '平台直连',
      deepseekSave: '节省 4% ↓',
      gptImage2Note: '官方按 Token 计费',
      noDirectApiNote: '无官方直连 API',
      nb3Note: '按档计价：1K $0.034 · 2K $0.050 · 4K $0.113',
      magi2Note: 'Sand AI 官方 1080P $0.08/秒',
      minimaxSpeechNote: 'MiniMax 官方 $0.10/千字符',
      seedStemsNote: '字节官方 $0.05/分钟',
      svgLayeringTerm: 'SVG 分层',
    },
    {
      locale: 'en' as const,
      headers: ['Model', 'Spec', 'OpenKino Price', 'Official Price', 'Savings'],
      h3Save: 'Save 16%',
      h3MaxSave: 'Save 14%',
      parityLabel: 'Official rate',
      payPerUseLabel: 'Pay-per-use',
      directRouteLabel: 'Direct route',
      deepseekSave: 'Save 4%',
      gptImage2Note: 'Token-billed',
      noDirectApiNote: 'No direct API',
      nb3Note: 'Tiered: 1K $0.034 · 2K $0.050 · 4K $0.113',
      magi2Note: 'Sand AI 1080P $0.08/s',
      minimaxSpeechNote: 'MiniMax $0.10 / 1K chars',
      seedStemsNote: 'ByteDance $0.05/min',
      svgLayeringTerm: 'SVG layers',
    },
  ])(
    'renders all 4 categories with verified official prices, savings badges, bilingual notes, and zero empty dash cells ($locale)',
    async tc => {
      const { cleanup } = await renderRatesModal(tc.locale);
      try {
        const modal = document.querySelector('[data-testid="credits-center-modal"]')!;
        expect(modal).toBeTruthy();

        // Verify filter counts reflect all 50 models (11 video + 9 image + 24 LLM + 6 audio)
        expect(modal.querySelector('[data-testid="credits-rate-filter-all"]')?.textContent).toContain('50');
        expect(modal.querySelector('[data-testid="credits-rate-filter-video"]')?.textContent).toContain('11');
        expect(modal.querySelector('[data-testid="credits-rate-filter-image"]')?.textContent).toContain('9');
        expect(modal.querySelector('[data-testid="credits-rate-filter-llm"]')?.textContent).toContain('24');
        expect(modal.querySelector('[data-testid="credits-rate-filter-audio"]')?.textContent).toContain('6');

        // Check 5-column headers for Video, Image, Audio
        for (const sectionId of ['credits-rates-video', 'credits-rates-image', 'credits-rates-audio']) {
          const ths = [...modal.querySelectorAll(`[data-testid="${sectionId}"] thead th`)].map(el =>
            el.textContent?.trim(),
          );
          expect(ths).toEqual(tc.headers);
        }

        // Video: MiniMax H3 & MiniMax H3 Max (cheaper -> strikethrough headline + green badge)
        const h3Row = modal.querySelector('[data-rate-model="openkino/minimax-h3"]')!;
        expect(h3Row.textContent).toContain('MiniMax H3');
        expect(h3Row.textContent).toContain('$0.1097');
        expect(h3Row.querySelector('.credits-table-official-price s')?.textContent).toBe('$0.13');
        expect(h3Row.querySelector('.credits-save-pill')?.textContent).toBe(tc.h3Save);

        const h3MaxRow = modal.querySelector('[data-rate-model="openkino/minimax-h3-max"]')!;
        expect(h3MaxRow.textContent).toContain('MiniMax H3 Max');
        expect(h3MaxRow.textContent).toContain('$0.0685');
        expect(h3MaxRow.querySelector('.credits-table-official-price s')?.textContent).toBe('$0.08');
        expect(h3MaxRow.querySelector('.credits-save-pill')?.textContent).toBe(tc.h3MaxSave);

        // Video: MAGI-2 (pay-per-use -> tier note only, NO single-tier headline price or strikethrough)
        const magi2Row = modal.querySelector('[data-rate-model="openkino/magi-2"]')!;
        expect(magi2Row.querySelector('.credits-table-official-price')).toBeNull();
        expect(magi2Row.querySelector('.credits-table-official s')).toBeNull();
        expect(magi2Row.querySelector('.credits-table-official-only-note')?.textContent).toBe(tc.magi2Note);
        expect(magi2Row.querySelector('.credits-rate-tag')?.textContent).toBe(tc.payPerUseLabel);

        const museVideoRow = modal.querySelector('[data-rate-model="openkino/muse-video"]')!;
        expect(museVideoRow.textContent).toContain(tc.noDirectApiNote);
        expect(museVideoRow.querySelector('.credits-rate-tag')?.textContent).toBe(tc.directRouteLabel);

        // Image: Nano Banana 3 (pay-per-use -> tiered note only, NO $0.0336 headline price)
        const nb3Row = modal.querySelector('[data-rate-model="openkino/nano-banana-3"]')!;
        expect(nb3Row.querySelector('.credits-table-official-price')).toBeNull();
        expect(nb3Row.querySelector('.credits-table-official s')).toBeNull();
        expect(nb3Row.querySelector('.credits-table-official')?.textContent).not.toContain('$0.0336');
        expect(nb3Row.querySelector('.credits-table-official-only-note')?.textContent).toBe(tc.nb3Note);
        expect(nb3Row.querySelector('.credits-rate-tag')?.textContent).toBe(tc.payPerUseLabel);

        // Image: Nano Banana 3 Extended wraps atomic capability terms (e.g. "SVG 分层") in nowrap spans
        const nb3ExtRow = modal.querySelector('[data-rate-model="openkino/nano-banana-3-ext"]')!;
        const nb3ExtTerms = [...nb3ExtRow.querySelectorAll('.credits-spec-term')].map(el => el.textContent);
        expect(nb3ExtTerms).toContain(tc.svgLayeringTerm);

        // Image: GPT Image 2.6 Flare discount + GPT Image 2 token-billed note
        const flareRow = modal.querySelector('[data-rate-model="openkino/gpt-image-2.6-flare"]')!;
        expect(flareRow.textContent).toContain('$0.2023');
        expect(flareRow.querySelector('.credits-table-official-price s')?.textContent).toBe('$0.2107');
        expect(flareRow.querySelector('.credits-save-pill')?.textContent).toBe(tc.deepseekSave);

        const gptImage2Row = modal.querySelector('[data-rate-model="openkino/gpt-image-2"]')!;
        expect(gptImage2Row.textContent).toContain(tc.gptImage2Note);

        // Chat LLM: GPT-6.3 Astra parity + DeepSeek V4 Pro discount
        const astraRow = modal.querySelector('[data-rate-model="gpt-6.3-astra"]')!;
        expect(astraRow.textContent).toContain('GPT-6.3 Astra');
        expect(astraRow.textContent).toContain('OpenAI');
        expect(astraRow.textContent).toContain('$8');
        expect(astraRow.textContent).toContain('$40');
        expect(astraRow.textContent).toContain('$0.8');
        expect(astraRow.textContent).toContain(tc.parityLabel);

        const dsProRow = modal.querySelector('[data-rate-model="deepseek-v4-pro"]')!;
        expect(dsProRow.textContent).toContain(tc.deepseekSave);

        // Audio: all 6 models with real notes, pay-per-use models omit lower single-tier headline prices
        for (const audioId of [
          'openkino/minimax-speech',
          'openkino/minimax-music-3',
          'openkino/seed-voice',
          'openkino/seed-stems',
          'openkino/suno',
          'openkino/suno-sounds',
        ]) {
          expect(modal.querySelector(`[data-rate-model="${audioId}"]`)).toBeTruthy();
        }
        const minimaxSpeechRow = modal.querySelector('[data-rate-model="openkino/minimax-speech"]')!;
        expect(minimaxSpeechRow.querySelector('.credits-table-official-price')).toBeNull();
        expect(minimaxSpeechRow.querySelector('.credits-table-official-only-note')?.textContent).toBe(
          tc.minimaxSpeechNote,
        );
        expect(minimaxSpeechRow.querySelector('.credits-rate-tag')?.textContent).toBe(tc.payPerUseLabel);

        const seedStemsRow = modal.querySelector('[data-rate-model="openkino/seed-stems"]')!;
        expect(seedStemsRow.querySelector('.credits-table-official-price')).toBeNull();
        expect(seedStemsRow.querySelector('.credits-table-official-only-note')?.textContent).toBe(tc.seedStemsNote);
        expect(seedStemsRow.querySelector('.credits-table-official')?.textContent).not.toContain('$0.00083');
        expect(seedStemsRow.querySelector('.credits-rate-tag')?.textContent).toBe(tc.payPerUseLabel);

        expect(modal.querySelector('[data-rate-model="openkino/suno"]')?.textContent).toContain(tc.noDirectApiNote);

        // Enforce Rule 2 across ALL pay-per-use media rows: never render a headline official price
        const payPerUseIds = [
          'openkino/magi-2',
          'openkino/seedance-2.5-flash',
          'openkino/kling-4.0',
          'openkino/kling-4.0-flash',
          'openkino/happywan',
          'openkino/seed-dubbing',
          'openkino/nano-banana-3',
          'openkino/seedream-5.5',
          'openkino/kling-image-4',
          'openkino/minimax-speech',
          'openkino/minimax-music-3',
          'openkino/seed-voice',
          'openkino/seed-stems',
        ];
        for (const id of payPerUseIds) {
          const row = modal.querySelector(`[data-rate-model="${id}"]`)!;
          expect(row.querySelector('.credits-table-official-price')).toBeNull();
          expect(row.querySelector('.credits-table-official s')).toBeNull();
          expect(row.querySelector('.credits-table-official-only-note')?.textContent?.trim()).toBeTruthy();
          expect(row.querySelector('.credits-rate-tag')?.textContent).toBe(tc.payPerUseLabel);
        }

        // Zero empty meaningless "—" cells across all 50 rows
        const allCells = [...modal.querySelectorAll('.credits-rate-table tbody td')];
        expect(allCells.length).toBe(50 * 5);
        for (const cell of allCells) {
          expect(cell.textContent?.trim()).not.toBe('—');
        }
      } finally {
        await cleanup();
      }
    },
  );
});
