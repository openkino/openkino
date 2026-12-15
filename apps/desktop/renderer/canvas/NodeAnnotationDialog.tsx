import { useState } from "react";
import type { CanvasNode, Command } from "../../../../packages/shared/ipc/types";
import {
  annotationIdentity,
  annotationStatus,
  annotationPayloadSchema,
  containerAnnotationSnapshot,
} from "../../../../packages/shared/domain/node-annotation";
import { Modal } from "./ui";
import { useDesktopMessage } from "../shared-ui/desktop-language";
import { Select } from "../shared-ui/Select";
import "./node-annotation.css";
export function NodeAnnotationDialog({
  node,
  nodes,
  projectId,
  onCommit,
  onClose,
}: {
  node: CanvasNode;
  nodes: CanvasNode[];
  projectId: string;
  onCommit: (command: Command, projectId: string) => Promise<boolean>;
  onClose: () => void;
}) {
  const t = useDesktopMessage();
  const [snapshot] = useState(() => structuredClone(node));
  const [sourceNodes] = useState(nodes);
  const [category, setCategory] = useState(node.annotation?.category ?? "");
  const [tags, setTags] = useState(node.annotation?.tags.join("，") ?? "");
  const [purpose, setPurpose] = useState(node.annotation?.purpose ?? "");
  const [description, setDescription] = useState(node.annotation?.description ?? "");
  const [usageStatus, setUsageStatus] = useState(node.annotation?.usageStatus ?? "candidate");
  const [bindContent, setBindContent] = useState(node.annotation?.evidence.kind !== "metadata");
  const [times, setTimes] = useState(
    node.annotation?.evidence.kind === "video" ? node.annotation.evidence.sampledTimes.join(",") : "0",
  );
  const [confirmed, setConfirmed] = useState(false),
    [pending, setPending] = useState(false),
    [error, setError] = useState("");
  const stale = annotationStatus(snapshot, sourceNodes) === "stale";
  const commit = async (clear = false) => {
    if (pending || (stale && !confirmed && !clear)) return;
    setPending(true);
    setError("");
    try {
      const evidence = !bindContent
        ? { kind: "metadata" as const }
        : snapshot.kind === "text"
          ? { kind: "text" as const, text: snapshot.text ?? "" }
          : snapshot.assetId && snapshot.kind === "image"
            ? { kind: "image" as const, assetId: snapshot.assetId }
            : snapshot.assetId && snapshot.kind === "video"
              ? {
                  kind: "video" as const,
                  assetId: snapshot.assetId,
                  sampledTimes: times
                    .split(/[,，\s]+/)
                    .filter(Boolean)
                    .map(Number),
                }
              : ["group", "stack"].includes(snapshot.kind)
                ? { kind: "container" as const, snapshot: containerAnnotationSnapshot(snapshot, sourceNodes) }
                : { kind: "metadata" as const };
      const payload = clear
        ? null
        : annotationPayloadSchema.parse({
            category: category || undefined,
            tags: tags
              .split(/[,，\n]/)
              .map(s => s.trim())
              .filter(Boolean),
            purpose: purpose || undefined,
            description: description || undefined,
            usageStatus,
            evidence,
          });
      if (
        !(await onCommit(
          {
            type: "set_node_annotation",
            nodeId: snapshot.id,
            actor: "human",
            expected: annotationIdentity(snapshot, sourceNodes),
            annotation: payload
              ? { ...payload, schemaVersion: 1, author: "human", updatedAt: new Date().toISOString() }
              : null,
          },
          projectId,
        ))
      )
        throw new Error(t("annotation.saveConflict"));
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setPending(false);
    }
  };
  return (
    <Modal
      title={t("annotation.editTitle")}
      onClose={() => {
        if (!pending) onClose();
      }}
      wide
    >
      <form
        className="node-annotation-form"
        onKeyDown={e => e.stopPropagation()}
        onSubmit={e => {
          e.preventDefault();
          void commit();
        }}
      >
        <div className="node-annotation-fields">
          <p>
            {snapshot.title} · {snapshot.id}
          </p>
          {["group", "stack"].includes(snapshot.kind) && (
            <small>
              {t("annotation.members", {
                kind: t(snapshot.kind === "group" ? "reference.kind.group" : "reference.kind.stack"),
                count: containerAnnotationSnapshot(snapshot, sourceNodes).members.length,
              })}
            </small>
          )}
          {stale && (
            <label>
              <input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />
              {t("annotation.reviewed")}
            </label>
          )}
          <div className="node-annotation-grid">
            <label>
              {t("annotation.category")}
              <input
                aria-label={t("annotation.categoryAria")}
                maxLength={100}
                value={category}
                onChange={e => setCategory(e.target.value)}
              />
            </label>
            <label>
              {t("annotation.status")}
              <Select
                aria-label={t("annotation.statusAria")}
                value={usageStatus}
                onChange={next => setUsageStatus(next as typeof usageStatus)}
                options={[
                  { value: "candidate", label: t("annotation.candidate") },
                  { value: "active", label: t("annotation.active") },
                  { value: "disabled", label: t("annotation.disabled") },
                ]}
              />
            </label>
          </div>
          <label>
            {t("annotation.tags")}
            <input aria-label={t("annotation.tagsAria")} value={tags} onChange={e => setTags(e.target.value)} />
          </label>
          <label>
            {t("annotation.purpose")}
            <input
              aria-label={t("annotation.purposeAria")}
              maxLength={500}
              value={purpose}
              onChange={e => setPurpose(e.target.value)}
            />
          </label>
          <label>
            {t("annotation.description")}
            <textarea
              aria-label={t("annotation.descriptionAria")}
              rows={5}
              maxLength={4000}
              value={description}
              onChange={e => setDescription(e.target.value)}
            />
          </label>
          <label>
            <input type="checkbox" checked={bindContent} onChange={e => setBindContent(e.target.checked)} />
            {t("annotation.bind")}
          </label>
          {bindContent && snapshot.kind === "video" && (
            <label>
              {t("annotation.videoTimes")}
              <input
                aria-label={t("annotation.videoTimesAria")}
                value={times}
                onChange={e => setTimes(e.target.value)}
              />
            </label>
          )}
          <small>{t("annotation.human")}</small>
          {error && <p role="alert">{error}</p>}
        </div>
        <footer>
          <button type="button" disabled={pending || !snapshot.annotation} onClick={() => void commit(true)}>
            {t("annotation.clear")}
          </button>
          <button type="button" disabled={pending} onClick={onClose}>
            {t("desktop.cancel")}
          </button>
          <button type="submit" disabled={pending || (stale && !confirmed)}>
            {t("annotation.save")}
          </button>
        </footer>
      </form>
    </Modal>
  );
}
