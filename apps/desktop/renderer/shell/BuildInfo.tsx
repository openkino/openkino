import { useEffect, useState } from "react";
import brand from "../../../../packages/shared/brand.json";
import {
  isRuntimeInfo,
  type RuntimeInfo,
  type RuntimeInfoAPI,
} from "../../../../packages/shared/ipc/runtime-info";
import { useDesktopLanguage, useDesktopMessage } from "../shared-ui/desktop-language";
import "./build-info.css";

function requestRuntimeInfo(): Promise<RuntimeInfo> {
  const api = window.studio as Partial<RuntimeInfoAPI> | undefined;
  if (typeof api?.getRuntimeInfo !== "function")
    return Promise.reject(new Error("Legacy native process"));
  return api.getRuntimeInfo();
}

/** Mount inside the open project menu, not on the canvas or during app startup. */
export function BuildInfo({
  getRuntimeInfo = requestRuntimeInfo,
}: {
  getRuntimeInfo?: () => Promise<RuntimeInfo>;
}) {
  const t = useDesktopMessage();
  const locale = useDesktopLanguage()?.locale ?? "en";
  const displayTime = (timestamp: string) => new Date(timestamp).toLocaleString(locale, { hour12: false });
  const [state, setState] = useState<
    | { kind: "loading" }
    | { kind: "error" }
    | { kind: "ready"; info: RuntimeInfo }
  >({ kind: "loading" });
  useEffect(() => {
    let active = true;
    setState({ kind: "loading" });
    // Promise boundary also contains a synchronous legacy bridge failure.
    void Promise.resolve()
      .then(() => (active ? getRuntimeInfo() : undefined))
      .then((info) => {
        if (active)
          setState(
            isRuntimeInfo(info) ? { kind: "ready", info } : { kind: "error" },
          );
      })
      .catch(() => {
        if (active) setState({ kind: "error" });
      });
    return () => {
      active = false;
    };
  }, [getRuntimeInfo]);
  const info = state.kind === "ready" ? state.info : null;
  return (
    <details className="build-info">
      <summary aria-label={t("buildInfo.label")}>
        <span className="build-info-heading">
          <span>{brand.displayName}{info ? ` ${info.appVersion}` : ""}</span>
          <span className="build-info-chevron" aria-hidden="true">
            ›
          </span>
        </span>
        <span className="build-info-caption">
          {info
            ? `${info.mode === "packaged" ? t("buildInfo.packaged") : t("buildInfo.development")} · ${info.dataDirectory === "custom" ? t("buildInfo.customData") : t("buildInfo.defaultData")}`
            : state.kind === "error"
              ? t("buildInfo.unavailable")
              : t("buildInfo.loading")}
        </span>
      </summary>
      {info ? (
        <div className="build-info-content">
          <dl>
            <dt>{t("buildInfo.nativeBuild")}</dt>
            <dd>
              {info.build
                ? `${info.build.version} · ${info.build.revision?.slice(0, 12) ?? t("buildInfo.unknownRevision")}`
                : t("buildInfo.missing")}
            </dd>
            <dt>{t("buildInfo.source")}</dt>
            <dd>
              {info.build?.dirty === true
                ? t("buildInfo.dirty")
                : info.build?.dirty === false
                  ? t("buildInfo.clean")
                  : t("buildInfo.unknown")}
            </dd>
            <dt>{t("buildInfo.builtAt")}</dt>
            <dd>
              {info.build ? (
                <time dateTime={info.build.builtAt}>
                  {displayTime(info.build.builtAt)}
                </time>
              ) : (
                t("buildInfo.unknown")
              )}
            </dd>
            <dt>{t("buildInfo.startedAt")}</dt>
            <dd>
              <time dateTime={info.startedAt}>
                {displayTime(info.startedAt)}
              </time>
            </dd>
            <dt>{t("buildInfo.renderer")}</dt>
            <dd>
              {info.renderer === "development-server"
                ? t("buildInfo.devRenderer")
                : t("buildInfo.localRenderer")}
            </dd>
          </dl>
          <p className="build-info-note">
            {info.renderer === "development-server"
              ? t("buildInfo.devNote")
              : t("buildInfo.localNote")}
          </p>
          {info.dataDirectory === "custom" && (
            <p className="build-info-note">
              {t("buildInfo.customNote")}
            </p>
          )}
        </div>
      ) : state.kind === "error" ? (
        <p className="build-info-error" role="status">
          {t("buildInfo.error")}
        </p>
      ) : null}
    </details>
  );
}
