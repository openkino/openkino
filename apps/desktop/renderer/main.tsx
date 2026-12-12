import React, { useEffect, useState, useSyncExternalStore } from "react";
import { openkinoCatalog, setOpenkinoCatalog, onOpenkinoCatalogChanged } from "../../../packages/shared/models/openkino-catalog";
import { createRoot } from "react-dom/client";
import { DesktopLanguageProvider } from "./shared-ui/desktop-language";
import { App } from "./App";
import { ErrorBoundary } from "./canvas/ErrorBoundary";
import { AppUpdatePrompt } from "./shell/AppUpdatePrompt";
import "./shared-ui/styles.css";
import { canvasThemeProperties } from "../../../packages/shared/domain/canvas-theme";

for (const [name, value] of Object.entries(canvasThemeProperties)) document.documentElement.style.setProperty(name, value);
if (window.studio.platformFeatures.macChrome) document.documentElement.dataset.macChrome = "";
function CatalogApp() {
  useSyncExternalStore(onOpenkinoCatalogChanged, openkinoCatalog);
  const [catalogError, setCatalogError] = useState<string>();
  useEffect(() => {
    void window.studio.platformCommand({action:'models'}).then(result => {
      setOpenkinoCatalog(result.gatewayCatalog!);
    }, error => setCatalogError(String(error)));
  }, []);
  return <>
    {catalogError && <div role="alert">{catalogError}</div>}
    <App />
    <AppUpdatePrompt />
  </>;
}
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <DesktopLanguageProvider>
      <ErrorBoundary>
        <CatalogApp />
      </ErrorBoundary>
    </DesktopLanguageProvider>
  </React.StrictMode>,
);
