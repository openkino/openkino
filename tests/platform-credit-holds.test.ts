import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { PlatformCreditsButton } from "../apps/desktop/renderer/settings/PlatformCreditsButton";

it("separates held credits from available credits and clears the hold after release", () => {
  const render = (available: number, reserved: number) =>
    renderToStaticMarkup(
      createElement(PlatformCreditsButton, {
        account: { authenticated: true, wallet: { available, reserved } },
        expanded: false,
        onClick() {},
        onAccount() {},
      }),
    );
  const pending = render(961, 39);
  expect(pending).toContain("96.1 available credits");
  expect(pending).toContain("· 3.9 held</small>");
  const released = render(1000, 0);
  expect(released).toContain("100 available credits");
  expect(released).not.toContain("held");
});
