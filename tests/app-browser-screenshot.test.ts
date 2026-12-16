// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { driverOf, type DrivenContents } from "../apps/desktop/main/agent/app-browser-drive";

describe("agent screenshot privacy", () => {
  it.each(["password", "one-time-code", "cc-number", "CC-NUMBER"])(
    "blocks %s inside an open shadow tree",
    async field => {
      const host = document.createElement("div");
      document.body.replaceChildren(host);
      const input = document.createElement("input");
      if (field === "password") input.type = field;
      else input.setAttribute("autocomplete", field);
      host.attachShadow({ mode: "open" }).append(input);
      const capturePage = vi.fn();
      const driver = driverOf({
        isDestroyed: () => false,
        capturePage,
        executeJavaScriptInIsolatedWorld: async (_world: number, scripts: { code: string }[]) =>
          (0, eval)(scripts[0].code),
      } as unknown as DrivenContents);
      await expect(driver.screenshot()).rejects.toThrow("private fields");
      expect(capturePage).not.toHaveBeenCalled();
    },
  );

  it("discards a frame when a sensitive field appears during capture", async () => {
    document.body.replaceChildren();
    const capturePage = vi.fn(async () => {
      document.body.innerHTML = '<input type="password">';
      return {};
    });
    const driver = driverOf({
      isDestroyed: () => false,
      capturePage,
      executeJavaScriptInIsolatedWorld: async (_world: number, scripts: { code: string }[]) =>
        (0, eval)(scripts[0].code),
    } as unknown as DrivenContents);
    await expect(driver.screenshot()).rejects.toThrow("private fields");
    expect(capturePage).toHaveBeenCalledOnce();
  });
});
