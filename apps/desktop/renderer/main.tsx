import React from "react";
import { createRoot } from "react-dom/client";
import { DesktopLanguageProvider } from "./shared-ui/desktop-language";
import { App } from "./App";
import { ErrorBoundary } from "./canvas/ErrorBoundary";
import { AppUpdatePrompt } from "./shell/AppUpdatePrompt";
import "./shared-ui/styles.css";
import { loadHostedCatalog, refreshHostedCatalog } from "./canvas/hosted-catalog-client";
import { canvasThemeProperties } from "../../../packages/shared/domain/canvas-theme";

for (const [name, value] of Object.entries(canvasThemeProperties)) document.documentElement.style.setProperty(name, value);
if (window.studio.platformFeatures.macChrome) document.documentElement.dataset.macChrome = "";
// Hosted model menus read the catalog store: the main process cache first, then the
// platform's latest when signed in (new models need only a site deploy).
void loadHostedCatalog().then(() => {
  void refreshHostedCatalog().catch(error => { if (!String(error).includes("请先登录平台账号")) console.warn("[platform] hosted catalog refresh failed", error); });
  createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <DesktopLanguageProvider>
      <ErrorBoundary>
        <App />
        <AppUpdatePrompt />
      </ErrorBoundary>
    </DesktopLanguageProvider>
  </React.StrictMode>,
);
});
