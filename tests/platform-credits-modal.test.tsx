// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DesktopLanguageProvider } from "../apps/desktop/renderer/shared-ui/desktop-language";
import { PlatformCreditsModal } from "../apps/desktop/renderer/settings/PlatformCreditsModal";
import type { DesktopLanguage } from "../packages/shared/ipc/desktop-language";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function installStudioMock(locale: DesktopLanguage["locale"]) {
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

async function renderRatesModal(locale: DesktopLanguage["locale"]) {
  installStudioMock(locale);
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(
      <DesktopLanguageProvider>
        <PlatformCreditsModal initialTab="rates" onClose={() => {}} />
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

describe("PlatformCreditsModal Model Rates", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it.each([
    {
      locale: "zh-CN" as const,
      headers: ["模型", "规格", "OpenKino 价格", "官方原价", "节省"],
      h3Save: "节省 16% ↓",
      h3MaxSave: "节省 14% ↓",
      parityLabel: "官方同价",
      deepseekSave: "节省 4% ↓",
      gptImage2Note: "官方按 Token 计费",
      noDirectApiNote: "无官方直连 API",
    },
    {
      locale: "en" as const,
      headers: ["Model", "Spec", "OpenKino Price", "Official Price", "Savings"],
      h3Save: "Save 16%",
      h3MaxSave: "Save 14%",
      parityLabel: "Official rate",
      deepseekSave: "Save 4%",
      gptImage2Note: "Token-billed",
      noDirectApiNote: "No direct API",
    },
  ])(
    "renders all 4 categories with verified official prices, savings badges, bilingual notes, and zero empty dash cells ($locale)",
    async tc => {
      const { cleanup } = await renderRatesModal(tc.locale);
      try {
        const modal = document.querySelector('[data-testid="credits-center-modal"]')!;
        expect(modal).toBeTruthy();

        // Verify filter counts reflect all 50 models (11 video + 9 image + 24 LLM + 6 audio)
        expect(modal.querySelector('[data-testid="credits-rate-filter-all"]')?.textContent).toContain("50");
        expect(modal.querySelector('[data-testid="credits-rate-filter-video"]')?.textContent).toContain("11");
        expect(modal.querySelector('[data-testid="credits-rate-filter-image"]')?.textContent).toContain("9");
        expect(modal.querySelector('[data-testid="credits-rate-filter-llm"]')?.textContent).toContain("24");
        expect(modal.querySelector('[data-testid="credits-rate-filter-audio"]')?.textContent).toContain("6");

        // Check 5-column headers for Video, Image, Audio
        for (const sectionId of ["credits-rates-video", "credits-rates-image", "credits-rates-audio"]) {
          const ths = [...modal.querySelectorAll(`[data-testid="${sectionId}"] thead th`)].map(el =>
            el.textContent?.trim(),
          );
          expect(ths).toEqual(tc.headers);
        }

        // Video: MiniMax H3 & MiniMax H3 Max + Muse Video bilingual note
        const h3Row = modal.querySelector('[data-rate-model="openkino/minimax-h3"]')!;
        expect(h3Row.textContent).toContain("MiniMax H3");
        expect(h3Row.textContent).toContain("$0.1097");
        expect(h3Row.textContent).toContain("$0.13");
        expect(h3Row.textContent).toContain(tc.h3Save);

        const h3MaxRow = modal.querySelector('[data-rate-model="openkino/minimax-h3-max"]')!;
        expect(h3MaxRow.textContent).toContain("MiniMax H3 Max");
        expect(h3MaxRow.textContent).toContain("$0.0685");
        expect(h3MaxRow.textContent).toContain("$0.08");
        expect(h3MaxRow.textContent).toContain(tc.h3MaxSave);

        const museVideoRow = modal.querySelector('[data-rate-model="openkino/muse-video"]')!;
        expect(museVideoRow.textContent).toContain(tc.noDirectApiNote);

        // Image: GPT Image 2.6 Flare discount + GPT Image 2 token-billed note
        const flareRow = modal.querySelector('[data-rate-model="openkino/gpt-image-2.6-flare"]')!;
        expect(flareRow.textContent).toContain("$0.2023");
        expect(flareRow.textContent).toContain("$0.2107");
        expect(flareRow.textContent).toContain(tc.deepseekSave);

        const gptImage2Row = modal.querySelector('[data-rate-model="openkino/gpt-image-2"]')!;
        expect(gptImage2Row.textContent).toContain(tc.gptImage2Note);

        // Chat LLM: GPT-6.3 Astra parity + DeepSeek V4 Pro discount
        const astraRow = modal.querySelector('[data-rate-model="gpt-6.3-astra"]')!;
        expect(astraRow.textContent).toContain("GPT-6.3 Astra");
        expect(astraRow.textContent).toContain("OpenAI");
        expect(astraRow.textContent).toContain("$8");
        expect(astraRow.textContent).toContain("$40");
        expect(astraRow.textContent).toContain("$0.8");
        expect(astraRow.textContent).toContain(tc.parityLabel);

        const dsProRow = modal.querySelector('[data-rate-model="deepseek-v4-pro"]')!;
        expect(dsProRow.textContent).toContain(tc.deepseekSave);

        // Audio: all 6 models with real prices/notes
        for (const audioId of [
          "openkino/minimax-speech",
          "openkino/minimax-music-3",
          "openkino/seed-voice",
          "openkino/seed-stems",
          "openkino/suno",
          "openkino/suno-sounds",
        ]) {
          expect(modal.querySelector(`[data-rate-model="${audioId}"]`)).toBeTruthy();
        }
        expect(modal.querySelector('[data-rate-model="openkino/minimax-speech"]')?.textContent).toContain("$0.1");
        expect(modal.querySelector('[data-rate-model="openkino/seed-stems"]')?.textContent).toContain("$0.00083");
        expect(modal.querySelector('[data-rate-model="openkino/suno"]')?.textContent).toContain(tc.noDirectApiNote);

        // Zero empty meaningless "—" cells across all 50 rows
        const allCells = [...modal.querySelectorAll(".credits-rate-table tbody td")];
        expect(allCells.length).toBe(50 * 5);
        for (const cell of allCells) {
          expect(cell.textContent?.trim()).not.toBe("—");
        }
      } finally {
        await cleanup();
      }
    },
  );
});
