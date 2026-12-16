import { useEffect, useRef, useState } from "react";
import type { CanvasNode, Project } from "../../../../packages/shared/ipc/types";
import type { Dispatch } from "../App";
import { createNode } from "../../../../packages/shared/domain/domain";
import { imageNodeFit } from "../../../../packages/shared/media/image-node-fit";
import { activeTasksForMediaNode } from "../../../../packages/shared/domain/slot-tasks";
import { promptDocumentFromText, type PromptDocument } from "../../../../packages/shared/media/prompt-document";
import { mediaVersionIds, adoptMediaVersionCommand } from "../../../../packages/shared/media/media-versions";
import { useDesktopLanguage, useDesktopMessage } from "../shared-ui/desktop-language";
import { desktopNodeComposerCopy } from "../../../../packages/shared/i18n/desktop-node-composer-copy";
import { ImageComparison } from "../canvas/ImageComparison";

export function MediaVersions({
  project,
  node,
  draft,
  dispatch,
  fillPrompt,
  notify,
  defaultOpen = false,
}: {
  project: Project;
  node: CanvasNode;
  draft: string;
  dispatch: Dispatch;
  fillPrompt?: (document: PromptDocument) => void;
  notify: (message: string) => void;
  defaultOpen?: boolean;
}) {
  const t = useDesktopMessage();
  const locale = useDesktopLanguage()?.locale ?? "en";
  const [open, setOpen] = useState(defaultOpen);
  const [comparing, setComparing] = useState<string>();
  const [pending, setPending] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open || defaultOpen || comparing) return;
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !container.current?.contains(event.target)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape, true);
    };
  }, [open, defaultOpen, comparing]);
  if (!node.assetId || !["image", "video", "audio"].includes(node.kind)) return null;
  const ids = mediaVersionIds(project, node);
  const busy = pending || activeTasksForMediaNode(project, node).length > 0;
  const action = async (id: string, copy: boolean) => {
    setPending(true);
    try {
      const current = await window.studio.loadProject();
      const live = current.nodes.find(item => item.id === node.id);
      if (
        current.id !== project.id ||
        !live ||
        live.assetId !== node.assetId ||
        activeTasksForMediaNode(current, live).length
      )
        throw new Error(t("mediaVersions.nodeChanged"));
      const asset = current.assets[id];
      if (!asset || !ids.includes(id)) throw new Error(t("mediaVersions.unavailable"));
      const task = current.tasks.find(item => item.resultAssetIds.includes(id));
      const created = createNode(node.kind, live.x + live.width + 80, live.y);
      while (
        current.nodes.some(
          item =>
            created.x < item.x + item.width + 32 &&
            created.x + created.width + 32 > item.x &&
            created.y < item.y + item.height + 32 &&
            created.y + created.height + 32 > item.y,
        )
      )
        created.y += created.height + 80;
      const saved = await dispatch(
        copy
          ? {
              type: "create_node",
              node: {
                ...created,
                title: `${live.title} · ${t("mediaVersions.historicalVersion")}`,
                assetId: id,
                prompt: task?.prompt ?? "",
                ...(task ? { config: structuredClone(task.config) } : {}),
                ...imageNodeFit(created, asset),
              },
            }
          : adoptMediaVersionCommand(current, live.id, id, node.assetId!),
        { projectId: current.id, revision: current.revision },
      );
      if (!saved) throw new Error(t("mediaVersions.saveFailed"));
    } catch (error) {
      notify(String(error).replace(/^Error: /, ""));
    } finally {
      setPending(false);
    }
  };
  return (
    <div className={"media-versions" + (defaultOpen ? " media-versions-expanded" : "")} ref={container}>
      {!defaultOpen && (
        <div className="media-versions-heading">
          <span>{t("mediaVersions.currentMedia")}</span>
          <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
            {t("mediaVersions.inputs", { count: ids.length })}
          </button>
        </div>
      )}
      {open && (
        <div className="media-version-list">
          {[...ids].reverse().map(id => {
            const asset = project.assets[id];
            const task = project.tasks.find(item => item.resultAssetIds.includes(id));
            const index = ids.indexOf(id) + 1;
            return (
              <section key={id} aria-label={t("mediaVersions.row", { index })}>
                <strong>
                  {t(node.assetId === id ? "mediaVersions.selectedVersion" : "mediaVersions.version", { index })}
                </strong>
                <small>{new Date(asset.createdAt).toLocaleString(locale)}</small>
                {task ? (
                  <>
                    {task.config.provider === "openkino" && task.config.parameters?.draft === true && (
                      <p>
                        {locale === "zh-CN" ? "草稿任务 ID：" : "Draft task ID: "}
                        <code>{task.providerRequestId}</code>
                      </p>
                    )}
                    <p className="media-version-prompt">{task.prompt}</p>
                    <small>
                      {task.config.model} · {task.config.resolution} · {task.config.ratio}
                    </small>
                    <details>
                      <summary>{t("mediaVersions.parameters")}</summary>
                      <p>
                        {t("mediaVersions.modeCount", {
                          mode: desktopNodeComposerCopy(locale).option(task.config.mode),
                          count: task.config.count,
                        })}
                        {task.kind === "video" ? t("mediaVersions.duration", { seconds: task.config.duration }) : ""}
                      </p>
                      <p>{t("mediaVersions.references", { count: task.inputReferences?.length ?? 0 })}</p>
                      {(task.inputReferences ?? []).map((ref, index) => (
                        <p key={index}>
                          {ref.assetId
                            ? (project.assets[ref.assetId]?.name ?? ref.assetId)
                            : (ref.text ?? t("mediaVersions.referenceInput"))}
                        </p>
                      ))}
                    </details>
                  </>
                ) : asset.renderSource ? (
                  <>
                    <p>{t("mediaVersions.codeRender")}</p>
                    <details>
                      <summary>
                        {t("mediaVersions.codeFiles", {
                          files: Object.keys(asset.renderSource.files).length,
                          assets: Object.keys(asset.renderSource.assets ?? {}).length,
                        })}
                      </summary>
                      {Object.keys(asset.renderSource.files)
                        .sort()
                        .map(name => (
                          <p key={name}>{name}</p>
                        ))}
                    </details>
                  </>
                ) : asset.imageEnhancement ? (
                  <p>{t("mediaVersions.enhanced")}</p>
                ) : null}
                {asset.imageEnhancement && (
                  <details>
                    <summary>{t("mediaVersions.enhancementSettings")}</summary>
                    <p>
                      {t("mediaVersions.enhancementStrength", {
                        scale: asset.imageEnhancement.scale,
                        strength: Math.round(asset.imageEnhancement.strength * 100),
                      })}
                    </p>
                    <p>
                      {t("mediaVersions.processing", {
                        method: t(
                          asset.imageEnhancement.method === "lanczos"
                            ? "mediaVersions.interpolation"
                            : asset.imageEnhancement.processingTileSize === 128
                              ? "mediaVersions.accelerated"
                              : asset.imageEnhancement.processingTileSize === undefined
                                ? "mediaVersions.legacy"
                                : "mediaVersions.compatible",
                        ),
                      })}
                    </p>
                    <p>
                      {t("mediaVersions.original", {
                        name:
                          (asset.sourceAssetId && project.assets[asset.sourceAssetId]?.name) ||
                          t("mediaVersions.originalMissing"),
                      })}
                    </p>
                    <p>
                      {t("mediaVersions.protected", { count: asset.imageEnhancement.protectedRegions?.length ?? 0 })}
                      {asset.imageEnhancement.protectedRegions?.length
                        ? t("mediaVersions.feather", { pixels: asset.imageEnhancement.protectionFeather ?? 8 })
                        : ""}
                    </p>
                    {asset.imageEnhancement.protectedRegions?.map((region, index) => (
                      <p key={region.id}>{t("mediaVersions.region", { index: index + 1, ...region })}</p>
                    ))}
                  </details>
                )}
                <div className="media-version-actions">
                  <button type="button" disabled={busy || node.assetId === id} onClick={() => void action(id, false)}>
                    {t("mediaVersions.useVersion")}
                  </button>
                  {node.kind === "image" && id !== node.assetId && (
                    <button type="button" onClick={() => setComparing(id)}>
                      {t("mediaVersions.compare")}
                    </button>
                  )}
                  {task && fillPrompt && (
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => fillPrompt(task.promptDocument ?? promptDocumentFromText(task.prompt))}
                    >
                      {t("mediaVersions.restorePrompt")}
                    </button>
                  )}
                  <button type="button" disabled={busy} onClick={() => void action(id, true)}>
                    {t("mediaVersions.placeOnCanvas")}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void window.studio.exportAssets([id], project.id).catch(error => notify(String(error)))
                    }
                  >
                    {t("desktop.download")}
                  </button>
                </div>
              </section>
            );
          })}
        </div>
      )}
      {comparing && project.assets[comparing] && (
        <ImageComparison
          before={project.assets[node.assetId]}
          after={project.assets[comparing]}
          onClose={() => setComparing(undefined)}
        />
      )}
    </div>
  );
}
