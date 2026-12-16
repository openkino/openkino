// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WebpageOutputActions } from "../apps/desktop/renderer/canvas/CanvasHtmlCard";
import { WebpageShareModal } from "../apps/desktop/renderer/canvas/WebpageShareModal";
import { DesktopLanguageProvider } from "../apps/desktop/renderer/shared-ui/desktop-language";
import { WAIT_FOR_CANVAS_HTML_MEDIA } from "../packages/shared/domain/canvas-html";
import { createNode, createProject } from "../packages/shared/domain/domain";
import { desktopMessage } from "../packages/shared/i18n/desktop-i18n";
import { webpageShareMessages } from "../packages/shared/i18n/locales/webpage-share.en";
import type { DesktopLocale } from "../packages/shared/ipc/desktop-language";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const CJK_RE = /[\u4e00-\u9fff]/;

function sampleHtmlProject() {
  const project = createProject("Share Modal Test");
  const node = createNode("html");
  node.title = "Interview Report";
  node.html = {
    source:
      '<!doctype html><html><head><title>Interview Fluctuation Report</title><meta name="description" content="Initial summary"><meta name="openkino-skill" content="openkino-video-report"></head><body><h1>Report</h1></body></html>',
    assets: { video: "asset-1" },
  };
  project.nodes.push(node);
  return { project, node };
}

function installStudioMock(locale: DesktopLocale, sharePublish = vi.fn(), copyText = vi.fn(async () => {})) {
  const studio = {
    desktopLanguage: vi.fn(async () => ({ locale })),
    onDesktopLanguage: vi.fn(() => () => {}),
    prepareCanvasHtmlCard: vi.fn(async () => ({
      id: "card-1",
      url: "about:blank",
      partition: "p",
      snapshotUrl: "data:image/png;base64,AA==",
    })),
    releaseCanvasHtmlCard: vi.fn(async () => {}),
    sharePublish,
    copyText,
    platformFeatures: { macChrome: true },
  };
  Object.defineProperty(window, "studio", { value: studio, configurable: true, writable: true });
  return studio;
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("WebpageShareModal & CanvasHtmlCard bilingual i18n, description clearing, and mode toasts", () => {
  it("provides clean EN (zero CJK) and ZH copy for every webpageShare / webpageCard message key", () => {
    const keys = Object.keys(webpageShareMessages) as Array<keyof typeof webpageShareMessages>;
    const sampleValues = {
      count: 2,
      host: "desktop.openkino.app",
      title: "Main Edit",
      duration: 30,
      width: 1080,
      height: 1920,
      fps: 30,
    };

    for (const key of keys) {
      const en = desktopMessage("en", key, sampleValues);
      const zh = desktopMessage("zh-CN", key, sampleValues);
      expect(en.trim().length, `EN key ${key} should not be empty`).toBeGreaterThan(0);
      expect(zh.trim().length, `ZH key ${key} should not be empty`).toBeGreaterThan(0);
      expect(CJK_RE.test(en), `EN key ${key} must not contain Chinese characters: ${en}`).toBe(false);
    }

    expect(desktopMessage("en", "webpageShare.noticeWithMedia", { count: 1, host: "desktop.openkino.app" })).toContain(
      "1 embedded media item",
    );
    expect(desktopMessage("en", "webpageShare.noticeWithMedia", { count: 3, host: "desktop.openkino.app" })).toContain(
      "3 embedded media items",
    );
    expect(desktopMessage("en", "webpageShare.publishedToastPage")).not.toBe(
      desktopMessage("en", "webpageShare.publishedToastCanvas"),
    );
    expect(desktopMessage("zh-CN", "webpageShare.publishedToastPage")).not.toBe(
      desktopMessage("zh-CN", "webpageShare.publishedToastCanvas"),
    );
  });

  it("renders WebpageShareModal and WebpageOutputActions in English with zero hardcoded Chinese, passes description: '' on clear+update, and shows mode-specific toasts", async () => {
    const { project, node } = sampleHtmlProject();
    const sharePublish = vi.fn(async (options: Record<string, unknown>) => ({
      share: {
        id: "share-en-1",
        url: "https://desktop.openkino.app/s/share-en-1",
        viewMode: options.viewMode,
      },
    }));
    const copyText = vi.fn(async () => {});
    installStudioMock("en", sharePublish, copyText);

    const notify = vi.fn();
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);

    try {
      await act(async () => {
        root.render(
          <DesktopLanguageProvider>
            <WebpageOutputActions
              project={project}
              node={node}
              notify={notify}
              capture={async () => ({ assetId: "a1" })}
            />
            <WebpageShareModal
              project={project}
              node={node}
              snapshotUrl="data:image/png;base64,AA=="
              notify={notify}
              onClose={() => {}}
            />
          </DesktopLanguageProvider>,
        );
      });

      const bodyText = document.body.textContent ?? "";
      expect(bodyText).toContain("Share as webpage");
      expect(bodyText).toContain("Standalone webpage (Recommended)");
      expect(bodyText).toContain("Canvas view");
      expect(bodyText).toContain("1 embedded media item");
      expect(CJK_RE.test(bodyText)).toBe(false);

      // Action button in CanvasHtmlCard uses English label.
      const shareBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Share as webpage"]');
      expect(shareBtn).not.toBeNull();

      // First publish (page mode, with description).
      const publishButton = Array.from(document.body.querySelectorAll("button")).find(btn =>
        btn.textContent?.includes("Publish and copy link"),
      )!;
      expect(publishButton).toBeDefined();
      await act(async () => {
        publishButton.click();
      });

      expect(sharePublish).toHaveBeenCalledTimes(1);
      expect(sharePublish).toHaveBeenLastCalledWith({
        nodeIds: [node.id],
        title: "Interview Fluctuation Report",
        viewMode: "page",
        description: "Initial summary",
        skillId: "openkino-video-report",
      });
      expect(notify).toHaveBeenLastCalledWith("Standalone webpage published. Link copied to clipboard.");

      // Clear description and switch to Canvas view, then re-publish.
      const textarea = document.body.querySelector<HTMLTextAreaElement>("#webpage-share-desc")!;
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
        setter.call(textarea, "");
        textarea.dispatchEvent(new Event("input", { bubbles: true }));
      });
      const canvasRadio = Array.from(document.body.querySelectorAll<HTMLButtonElement>('button[role="radio"]')).find(
        btn => btn.textContent?.includes("Canvas view"),
      )!;
      await act(async () => {
        canvasRadio.click();
      });

      const updateButton = Array.from(document.body.querySelectorAll("button")).find(btn =>
        btn.textContent?.includes("Update and copy link"),
      )!;
      await act(async () => {
        updateButton.click();
      });

      expect(sharePublish).toHaveBeenCalledTimes(2);
      expect(sharePublish).toHaveBeenLastCalledWith({
        nodeIds: [node.id],
        title: "Interview Fluctuation Report",
        viewMode: "canvas",
        description: "",
        skillId: "openkino-video-report",
        shareId: "share-en-1",
      });
      expect(notify).toHaveBeenLastCalledWith("Canvas view published. Link copied to clipboard.");
    } finally {
      await act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });

  it("renders WebpageShareModal in Simplified Chinese and emits Chinese mode-specific toasts", async () => {
    const { project, node } = sampleHtmlProject();
    const sharePublish = vi.fn(async (options: Record<string, unknown>) => ({
      share: { id: "share-zh-1", url: "https://desktop.openkino.app/s/share-zh-1", viewMode: options.viewMode },
    }));
    installStudioMock("zh-CN", sharePublish);

    const notify = vi.fn();
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);

    try {
      await act(async () => {
        root.render(
          <DesktopLanguageProvider>
            <WebpageShareModal
              project={project}
              node={node}
              snapshotUrl="data:image/png;base64,AA=="
              notify={notify}
              onClose={() => {}}
            />
          </DesktopLanguageProvider>,
        );
      });

      expect(document.body.textContent).toContain("分享为网页");
      expect(document.body.textContent).toContain("独立网页（推荐）");
      expect(document.body.textContent).toContain("画布视图");

      const canvasRadio = Array.from(document.body.querySelectorAll<HTMLButtonElement>('button[role="radio"]')).find(
        btn => btn.textContent?.includes("画布视图"),
      )!;
      await act(async () => {
        canvasRadio.click();
      });

      const publishButton = Array.from(document.body.querySelectorAll("button")).find(btn =>
        btn.textContent?.includes("发布并复制链接"),
      )!;
      await act(async () => {
        publishButton.click();
      });

      expect(notify).toHaveBeenLastCalledWith("画布视图已发布，链接已复制到剪贴板。");
    } finally {
      await act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });

  it("WAIT_FOR_CANVAS_HTML_MEDIA upgrades metadata-only <video> preload and waits for loadeddata before cover/card snapshot", async () => {
    const video = document.createElement("video");
    video.setAttribute("src", "/assets/video");
    video.preload = "metadata";
    let readyState = 0;
    Object.defineProperty(video, "readyState", { get: () => readyState, configurable: true });
    const loadSpy = vi.fn(() => {
      setTimeout(() => {
        readyState = 2;
        video.dispatchEvent(new Event("loadeddata"));
      }, 15);
    });
    video.load = loadSpy;
    document.body.appendChild(video);

    let settled = false;
    const pending = Promise.resolve((0, eval)(WAIT_FOR_CANVAS_HTML_MEDIA)).then(() => {
      settled = true;
    });
    expect(video.preload).toBe("auto");
    expect(loadSpy).toHaveBeenCalledOnce();
    expect(settled).toBe(false);

    await pending;
    expect(settled).toBe(true);
    expect(readyState).toBe(2);
  });
});
