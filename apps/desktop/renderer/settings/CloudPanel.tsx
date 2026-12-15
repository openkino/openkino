import { useDesktopLanguage, useDesktopMessage } from "../shared-ui/desktop-language";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Cloud,
  Copy,
  Crosshair,
  Download,
  LoaderCircle,
  RefreshCw,
  Share2,
  Shield,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { Modal, Popover } from "../canvas/ui";
import type { CloudOperation, Project } from "../../../../packages/shared/ipc/types";
import "./CloudPanel.css";
import "../canvas/desktop-power.css";

export type CloudTab = "backup" | "share";

type CloudUsage = { usedBytes?: number; quotaBytes?: number; used?: number; limit?: number };
type CloudStatus = {
  loggedIn?: boolean;
  lastSyncedAt?: string;
  lastRevision?: number;
  dirty?: boolean;
  autoSync?: boolean;
  lastAutoSyncAt?: string;
  lastAutoSyncError?: string;
  usage?: CloudUsage;
};
type CloudProject = {
  projectLocalId: string;
  projectName?: string;
  latestSnapshotId?: string;
  latestRevision?: number;
  updatedAt?: string;
  snapshotCount?: number;
};
type CloudSnapshot = {
  id: string;
  revision?: number;
  createdAt?: string;
  bytesTotal?: number;
  assetCount?: number;
  deviceLabel?: string;
};
type ShareInfo = {
  id: string;
  url?: string;
  title?: string;
  scope?: "project" | "selection";
  selection?: { nodeIds?: string[] };
  nodeIds?: string[];
  version?: number;
  allowAnonymous?: boolean;
  anonymous?: boolean;
  updatedAt?: string;
};
type ShareComment = {
  id: string;
  nodeId?: string;
  assetHash?: string;
  version?: number;
  nickname?: string;
  anonymous?: boolean;
  body?: string;
  text?: string;
  createdAt?: string;
};

const studio = () => window.studio;

/** Show the underlying error message; only strip Electron's IPC wrapper prefix. */
export const cloudErrorText = (error: unknown) => {
  const text = error instanceof Error ? error.message : String(error);
  return text.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, "");
};

export const formatBytes = (value?: number) => {
  const bytes = Number(value);
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let size = bytes,
    unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit++;
  }
  return `${unit === 0 ? size : size.toFixed(size >= 100 ? 0 : 1)} ${units[unit]}`;
};

const timeText = (locale: string, value?: string, empty = "—") => {
  if (!value) return empty;
  // The publish receipt stores the server's epoch milliseconds as a string.
  const date = new Date(/^\d+$/.test(String(value)) ? Number(value) : value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString(locale, { hour12: false });
};

// Today: time only; earlier: month and day — fits the narrow titlebar menu.
const shortTime = (locale: string, value: string) => {
  const date = new Date(value);
  return date.toDateString() === new Date().toDateString()
    ? date.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", hour12: false })
    : date.toLocaleDateString(locale, { month: "short", day: "numeric" });
};

const usageOf = (usage?: CloudUsage) =>
  usage && {
    used: Number(usage.usedBytes ?? usage.used ?? 0),
    quota: Number(usage.quotaBytes ?? usage.limit ?? 0),
  };

/** Runs one async action at a time and surfaces its error text. */
function useCloudAction() {
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState("");
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );
  const run = async (key: string, action: () => Promise<void>) => {
    if (busy) return;
    setBusy(key);
    setError("");
    try {
      await action();
    } catch (e) {
      if (mounted.current) setError(cloudErrorText(e));
    } finally {
      if (mounted.current) setBusy(undefined);
    }
  };
  return { busy, error, setError, run };
}

export function CloudError({ message }: { message: string }) {
  return message ? (
    <p className="cloud-error" role="alert">
      {message}
    </p>
  ) : null;
}

function Confirm({
  children,
  confirmLabel,
  danger,
  busy,
  onConfirm,
  onCancel,
}: {
  children: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const t = useDesktopMessage();
  return (
    <div className={"cloud-confirm" + (danger ? " danger" : "")} role="group" aria-label={confirmLabel}>
      <div className="cloud-confirm-body">{children}</div>
      <div className="cloud-confirm-actions">
        <button
          type="button"
          className={danger ? "cloud-danger-solid" : "cloud-primary"}
          disabled={busy}
          onClick={onConfirm}
        >
          {confirmLabel}
        </button>
        <button type="button" className="cloud-secondary" disabled={busy} onClick={onCancel}>
          {t("cloudPanel.cancel")}
        </button>
      </div>
    </div>
  );
}

export function UsageBar({ usage }: { usage?: CloudUsage }) {
  const t = useDesktopMessage();
  const value = usageOf(usage);
  if (!value) return null;
  const ratio = value.quota > 0 ? Math.min(1, value.used / value.quota) : 0;
  return (
    <div className="cloud-usage">
      <div className="cloud-usage-label">
        <span>{t("cloudPanel.quota")}</span>
        <span>
          {t("cloudPanel.usedQuota", {
            used: formatBytes(value.used),
            quota: value.quota > 0 ? formatBytes(value.quota) : t("cloudPanel.unknownQuota"),
          })}
        </span>
      </div>
      <div
        className={"cloud-bar" + (ratio > 0.9 ? " warn" : "")}
        role="progressbar"
        aria-label={t("cloudPanel.quotaUsage")}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(ratio * 100)}
      >
        <div style={{ width: `${ratio * 100}%` }} />
      </div>
    </div>
  );
}

/** Mirrors the main process's single running cloud operation, whoever started it. */
function useCloudOperation(onEnd: () => void) {
  const [operation, setOperation] = useState<CloudOperation | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const ended = useRef(onEnd);
  ended.current = onEnd;
  useEffect(() => {
    let live = true;
    const off = studio().onCloudOperation(setOperation);
    void studio()
      .cloudOperation()
      .then(current => {
        if (live) setOperation(current);
      });
    return () => {
      live = false;
      off();
    };
  }, []);
  const running = useRef(false);
  useEffect(() => {
    if (running.current && !operation) {
      setCancelling(false);
      ended.current();
    }
    running.current = Boolean(operation);
  }, [operation]);
  const cancel = async () => {
    setCancelling(true);
    await studio().cloudCancel();
  };
  return { operation, cancelling, cancel };
}

const operationMessage = {
  sync: "cloudPanel.operation.sync",
  restore: "cloudPanel.operation.restore",
  publish: "cloudPanel.operation.publish",
} as const satisfies Record<CloudOperation["kind"], string>;

const phaseMessage = new Map<string, Parameters<ReturnType<typeof useDesktopMessage>>[0]>([
  ["hash", "cloudPanel.phase.hash"],
  ["check", "cloudPanel.phase.check"],
  ["upload", "cloudPanel.phase.upload"],
  ["commit", "cloudPanel.phase.commit"],
  ["publish", "cloudPanel.phase.publish"],
  ["download", "cloudPanel.phase.download"],
  ["install", "cloudPanel.phase.install"],
  ["preview", "cloudPanel.phase.preview"],
  ["optimize", "cloudPanel.phase.optimize"],
]);

/** One place for the running operation, on every tab and in every dialog, whoever started it. */
function CloudOperationBar({
  operation,
  cancelling,
  onCancel,
}: {
  operation: CloudOperation;
  cancelling: boolean;
  onCancel: () => void;
}) {
  const t = useDesktopMessage();
  const progress = operation.progress;
  const ratio = progress?.total ? Math.min(1, progress.done / progress.total) : 0;
  const name = t(operationMessage[operation.kind]);
  const phase = progress && phaseMessage.get(progress.phase);
  const status = progress
    ? t("cloudPanel.progress", {
        operation: name,
        phase: phase ? t(phase) : progress.phase,
        done: progress.done,
        total: progress.total,
        size: progress.bytes ? ` · ${formatBytes(progress.bytes)}` : "",
      })
    : t("cloudPanel.preparing", { operation: name });
  return (
    <div className="cloud-progress-row">
      <div className="cloud-progress-text">
        <LoaderCircle size={13} className="cloud-spin" />
        <span>{status}</span>
        <button type="button" className="cloud-secondary" disabled={cancelling} onClick={onCancel}>
          {t(cancelling ? "cloudPanel.cancelling" : "cloudPanel.cancel")}
        </button>
      </div>
      <div
        className="cloud-bar"
        role="progressbar"
        aria-label={name}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(ratio * 100)}
      >
        <div style={{ width: `${ratio * 100}%` }} />
      </div>
    </div>
  );
}

/** Snapshot rows with an inline confirm before restoring as a new project. */
export function SnapshotList({
  snapshots,
  busy,
  onRestore,
  onDelete,
  empty,
}: {
  snapshots: CloudSnapshot[];
  busy?: boolean;
  onRestore: (id: string) => void;
  onDelete: (id: string) => void;
  empty?: string;
}) {
  const t = useDesktopMessage();
  const locale = useDesktopLanguage()?.locale ?? "en";
  const [pending, setPending] = useState<`restore:${string}` | `delete:${string}`>();
  if (!snapshots.length) return <p className="cloud-empty">{empty ?? t("cloudPanel.noSnapshots")}</p>;
  return (
    <ul className="cloud-snapshots">
      {snapshots.map(item => (
        <li key={item.id}>
          <div className="cloud-snapshot-row">
            <div className="cloud-snapshot-meta">
              <strong>{timeText(locale, item.createdAt)}</strong>
              <small>
                {t("cloudPanel.snapshotDetails", {
                  revision: item.revision ?? "—",
                  size: formatBytes(item.bytesTotal),
                  count: item.assetCount ?? 0,
                })}
                {item.deviceLabel ? ` · ${item.deviceLabel}` : ""}
              </small>
            </div>
            {!pending?.endsWith(item.id) && (
              <div className="cloud-snapshot-actions">
                <button
                  type="button"
                  className="cloud-secondary"
                  disabled={busy}
                  onClick={() => setPending(`restore:${item.id}`)}
                >
                  <Download size={13} />
                  {t("cloudPanel.restoreNewProject")}
                </button>
                <button
                  type="button"
                  className="cloud-icon-text"
                  disabled={busy}
                  onClick={() => setPending(`delete:${item.id}`)}
                >
                  <Trash2 size={12} />
                  {t("cloudPanel.delete")}
                </button>
              </div>
            )}
          </div>
          {pending === `restore:${item.id}` && (
            <Confirm
              confirmLabel={t("cloudPanel.confirmRestore")}
              busy={busy}
              onConfirm={() => onRestore(item.id)}
              onCancel={() => setPending(undefined)}
            >
              {t("cloudPanel.restoreSnapshotConsent")}
            </Confirm>
          )}
          {pending === `delete:${item.id}` && (
            <Confirm
              danger
              confirmLabel={t("cloudPanel.confirmDelete")}
              busy={busy}
              onConfirm={() => {
                setPending(undefined);
                onDelete(item.id);
              }}
              onCancel={() => setPending(undefined)}
            >
              {t("cloudPanel.deleteSnapshotConsent", { size: formatBytes(item.bytesTotal) })}
            </Confirm>
          )}
        </li>
      ))}
    </ul>
  );
}

function LoginPrompt({ onLogin }: { onLogin?: () => void }) {
  const t = useDesktopMessage();
  return (
    <div className="cloud-login">
      <Shield size={26} />
      <h3>{t("cloudPanel.signInTitle")}</h3>
      <p>{t("cloudPanel.signInHint")}</p>
      {onLogin && (
        <button type="button" className="cloud-primary" onClick={onLogin}>
          {t("cloudPanel.signIn")}
        </button>
      )}
    </div>
  );
}

type CloudPanelProps = {
  project: Project;
  initialTab?: CloudTab;
  onClose: () => void;
  onOpenProject: (id: string) => unknown;
  onLogin: () => void;
  onLocate?: (nodeId: string) => unknown;
  onLocateNode?: (nodeId: string) => unknown;
  selectedNodeIds?: string[];
  initialConfirm?: "publish-selection";
};

export function CloudPanel({
  project,
  initialTab,
  onClose,
  onOpenProject,
  onLogin,
  onLocate,
  onLocateNode,
  selectedNodeIds = [],
  initialConfirm,
}: CloudPanelProps) {
  const t = useDesktopMessage();
  const locale = useDesktopLanguage()?.locale ?? "en";
  const [tab, setTab] = useState<CloudTab>(initialTab ?? "backup");
  const [status, setStatus] = useState<CloudStatus>();
  const [share, setShare] = useState<ShareInfo | null>();
  const [shares, setShares] = useState<ShareInfo[]>([]);
  const [snapshots, setSnapshots] = useState<CloudSnapshot[]>([]);
  // undefined until the first fetch finishes, so loading is not shown as "no comments".
  const [comments, setComments] = useState<ShareComment[]>();
  const [confirm, setConfirm] = useState<
    "sync" | "publish" | "publish-selection" | "revoke" | `delete:${string}` | undefined
  >(initialConfirm && selectedNodeIds.length ? initialConfirm : undefined);
  const [copied, setCopied] = useState(false);
  const { busy, error, run } = useCloudAction();
  const locate = onLocateNode ?? onLocate;

  const loadSnapshots = async () => setSnapshots((await studio().cloudListSnapshots(project.id)) ?? []);
  const loadComments = async (shareId?: string) => {
    const result = await studio().shareComments(shareId);
    setComments(result?.comments ?? []);
  };
  const refresh = () =>
    run("refresh", async () => {
      const [cloud, sharing] = await Promise.all([studio().cloudStatus(), studio().shareStatus()]);
      setStatus(cloud ?? {});
      const list: ShareInfo[] = sharing?.shares ?? (sharing?.share ? [sharing.share] : []);
      const current = sharing?.share ?? list[0] ?? null;
      setShares(list);
      setShare(current);
      if (cloud?.loggedIn === false) return;
      await Promise.all([loadSnapshots(), current ? loadComments(current.id) : Promise.resolve(setComments([]))]);
    });
  useEffect(() => {
    void refresh();
  }, [project.id]);
  // An operation started by the Agent or an earlier panel ends here too; show its result.
  const { operation, cancelling, cancel: cancelCloud } = useCloudOperation(() => void refresh());

  const sync = () =>
    run("sync", async () => {
      setConfirm(undefined);
      await studio().cloudSync();
      setStatus(await studio().cloudStatus());
      await loadSnapshots();
    });
  const startSync = () => (status?.lastSyncedAt ? void sync() : setConfirm("sync"));
  const restore = (id: string) =>
    run("restore", async () => {
      const result = await studio().cloudRestore(id);
      await onOpenProject(result.projectId);
    });
  const deleteSnapshot = (id: string) =>
    run("delete-snapshot", async () => {
      await studio().cloudDeleteSnapshot(id);
      setSnapshots(items => items.filter(item => item.id !== id));
      setStatus(await studio().cloudStatus());
    });
  const publish = (options?: { nodeIds?: string[]; shareId?: string }) =>
    run("publish", async () => {
      setConfirm(undefined);
      const result = await studio().sharePublish(options);
      const next: ShareInfo | undefined = result?.share;
      if (!next) return;
      setShare(next);
      setShares(items =>
        items.some(item => item.id === next.id)
          ? items.map(item => (item.id === next.id ? { ...item, ...next } : item))
          : [...items, next],
      );
      await loadComments(next.id);
    });
  const choose = (item: ShareInfo) => {
    setConfirm(undefined);
    setShare(item);
    setComments(undefined);
    void run("comments", () => loadComments(item.id));
  };
  const setAnonymous = (allow: boolean) =>
    run("anonymous", async () => {
      if (!share) return;
      const result = await studio().shareSetAnonymous(allow, share.id);
      const next = { ...share, ...(result?.share ?? {}), allowAnonymous: allow, anonymous: allow };
      setShare(next);
      setShares(items => items.map(item => (item.id === next.id ? next : item)));
    });
  const revoke = () =>
    run("revoke", async () => {
      if (!share) return;
      setConfirm(undefined);
      await studio().shareRevoke(share.id);
      const rest = shares.filter(item => item.id !== share.id);
      setShares(rest);
      setShare(rest[0] ?? null);
      setComments(undefined);
      if (rest[0]) await loadComments(rest[0].id);
      else setComments([]);
    });
  const deleteComment = (id: string) =>
    run("delete", async () => {
      setConfirm(undefined);
      await studio().shareDeleteComment(id, share?.id);
      setComments(items => items?.filter(item => item.id !== id));
    });
  const copy = async (url: string) => {
    await window.studio.copyText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const usage = usageOf(status?.usage);
  const loggedOut = status?.loggedIn === false;
  const anonymous = Boolean(share?.allowAnonymous ?? share?.anonymous);
  const hasProjectShare = shares.some(item => item.scope !== "selection");
  const selectionIds = (item: ShareInfo) => item.selection?.nodeIds ?? item.nodeIds;
  // Selection shares made on another device have no node list here, so they can only be viewed or stopped.
  const canUpdate = Boolean(share && (share.scope !== "selection" || selectionIds(share)?.length));
  const shareLabel = (item: ShareInfo) => {
    if (item.scope !== "selection") return t("cloudPanel.entireCanvas");
    const nodes = selectionIds(item);
    return nodes ? t("cloudPanel.selectionShareCount", { count: nodes.length }) : t("cloudPanel.selectionShare");
  };
  const selectedGroups = selectedNodeIds.filter(id =>
    project.nodes.some(node => node.id === id && node.kind === "group"),
  ).length;
  const selectionText =
    selectedGroups === selectedNodeIds.length
      ? t(selectedGroups === 1 ? "cloudPanel.selectedGroup" : "cloudPanel.selectedGroups", { count: selectedGroups })
      : t("cloudPanel.selectedNodes", { count: selectedNodeIds.length });
  const syncing = operation?.kind === "sync" || operation?.kind === "restore";
  const publishing = operation?.kind === "publish";
  const blocked = Boolean(busy || operation);

  return (
    <Modal title={t("cloudPanel.title")} onClose={onClose} wide>
      <div className="cloud-panel">
        {!loggedOut && (
          <div className="cloud-tabs" role="tablist" aria-label={t("cloudPanel.title")}>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "backup"}
              className={tab === "backup" ? "active" : ""}
              onClick={() => setTab("backup")}
            >
              <Cloud size={14} />
              {t("cloudPanel.backup")}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "share"}
              className={tab === "share" ? "active" : ""}
              onClick={() => setTab("share")}
            >
              <Share2 size={14} />
              {t("cloudPanel.share")}
            </button>
            <button
              type="button"
              className="cloud-icon-button"
              aria-label={t("cloudPanel.refresh")}
              title={t("cloudPanel.refresh")}
              disabled={blocked}
              onClick={() => void refresh()}
            >
              <RefreshCw size={14} />
            </button>
          </div>
        )}
        <CloudError message={error} />
        {operation && (
          <CloudOperationBar operation={operation} cancelling={cancelling} onCancel={() => void cancelCloud()} />
        )}
        {!status ? (
          <p className="cloud-empty">{t(busy ? "cloudPanel.loading" : "cloudPanel.loadingFailed")}</p>
        ) : loggedOut ? (
          <LoginPrompt onLogin={onLogin} />
        ) : tab === "backup" ? (
          <section className="cloud-section" aria-label={t("cloudPanel.backup")}>
            <div className="cloud-facts">
              <div>
                <span>{t("cloudPanel.lastSync")}</span>
                <strong>{timeText(locale, status.lastSyncedAt, t("cloudPanel.neverSynced"))}</strong>
              </div>
              <div>
                <span>{t("cloudPanel.cloudRevision")}</span>
                <strong>{status.lastRevision ?? "—"}</strong>
              </div>
              <div>
                <span>{t("cloudPanel.localStatus")}</span>
                <strong>
                  {status.dirty ? <em className="cloud-badge">{t("cloudPanel.changes")}</em> : t("cloudPanel.upToDate")}
                </strong>
              </div>
            </div>
            <UsageBar usage={status.usage} />
            {confirm === "sync" ? (
              <Confirm
                confirmLabel={t("cloudPanel.confirmSync")}
                busy={blocked}
                onConfirm={() => void sync()}
                onCancel={() => setConfirm(undefined)}
              >
                <strong>{t("cloudPanel.firstSync", { name: project.name || t("cloudPanel.untitledProject") })}</strong>
                <ul>
                  <li>{t("cloudPanel.syncFiles")}</li>
                  <li>{t("cloudPanel.syncPrivate")}</li>
                  <li>{t("cloudPanel.syncOptional")}</li>
                  {usage && (
                    <li>
                      {t("cloudPanel.syncQuota", { used: formatBytes(usage.used), quota: formatBytes(usage.quota) })}
                    </li>
                  )}
                </ul>
              </Confirm>
            ) : (
              !syncing && (
                <div className="cloud-actions">
                  <button type="button" className="cloud-primary" disabled={blocked} onClick={startSync}>
                    <Upload size={14} />
                    {t("cloudPanel.syncNow")}
                  </button>
                </div>
              )
            )}
            <h4 className="cloud-subtitle">{t("cloudPanel.projectSnapshots")}</h4>
            <SnapshotList
              snapshots={snapshots}
              busy={blocked}
              onRestore={id => void restore(id)}
              onDelete={id => void deleteSnapshot(id)}
              empty={t("cloudPanel.noProjectSnapshots")}
            />
          </section>
        ) : (
          <section className="cloud-section" aria-label={t("cloudPanel.share")}>
            <p className="cloud-note">{t("cloudPanel.shareHint")}</p>
            {shares.length > 0 && (
              <div className="cloud-share-list" role="tablist" aria-label={t("cloudPanel.projectShares")}>
                {shares.map(item => (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={share?.id === item.id}
                    className={share?.id === item.id ? "cloud-secondary active" : "cloud-secondary"}
                    disabled={blocked}
                    onClick={() => choose(item)}
                  >
                    {shareLabel(item)}
                  </button>
                ))}
              </div>
            )}
            {confirm === "publish" ? (
              <Confirm
                confirmLabel={t("cloudPanel.confirmPublish")}
                busy={blocked}
                onConfirm={() => void publish()}
                onCancel={() => setConfirm(undefined)}
              >
                {t("cloudPanel.publishCanvasConsent")}
              </Confirm>
            ) : confirm === "publish-selection" ? (
              <Confirm
                confirmLabel={t("cloudPanel.confirmPublish")}
                busy={blocked}
                onConfirm={() => void publish({ nodeIds: selectedNodeIds })}
                onCancel={() => setConfirm(undefined)}
              >
                {t("cloudPanel.publishSelectionConsent", { selection: selectionText })}
              </Confirm>
            ) : (
              (!hasProjectShare || selectedNodeIds.length > 0) && (
                <div className="cloud-actions">
                  {selectedNodeIds.length > 0 && (
                    <button
                      type="button"
                      className="cloud-primary"
                      disabled={blocked}
                      onClick={() => setConfirm("publish-selection")}
                    >
                      <Share2 size={14} />
                      {t("cloudPanel.shareSelection", { selection: selectionText })}
                    </button>
                  )}
                  {!hasProjectShare && (
                    <button
                      type="button"
                      className={selectedNodeIds.length > 0 ? "cloud-secondary" : "cloud-primary"}
                      disabled={blocked}
                      onClick={() => setConfirm("publish")}
                    >
                      <Share2 size={14} />
                      {t(publishing && !share ? "cloudPanel.publishing" : "cloudPanel.shareCanvas")}
                    </button>
                  )}
                </div>
              )
            )}
            {share && (
              <>
                <h4 className="cloud-subtitle">{shareLabel(share)}</h4>
                {share.url && (
                  <div className="cloud-link-block">
                    <div className="cloud-link">
                      <input
                        readOnly
                        value={share.url}
                        aria-label={t("cloudPanel.shareLink")}
                        onFocus={event => event.currentTarget.select()}
                      />
                      <button type="button" className="cloud-secondary" onClick={() => void copy(share.url!)}>
                        <Copy size={13} />
                        {t(copied ? "cloudPanel.copied" : "cloudPanel.copy")}
                      </button>
                    </div>
                    <small>{t("cloudPanel.shareLinkHint")}</small>
                  </div>
                )}
                <div className="cloud-facts">
                  <div>
                    <span>{t("cloudPanel.shareRevision")}</span>
                    <strong>{share.version ?? "—"}</strong>
                  </div>
                  <div>
                    <span>{t("cloudPanel.updatedAt")}</span>
                    <strong>{timeText(locale, share.updatedAt)}</strong>
                  </div>
                </div>
                <label className="cloud-switch">
                  <input
                    type="checkbox"
                    checked={anonymous}
                    disabled={blocked}
                    onChange={event => void setAnonymous(event.target.checked)}
                  />
                  {t("cloudPanel.allowAnonymous")}
                </label>
                <p className="cloud-note">{t("cloudPanel.anonymousHint")}</p>
                {confirm === "revoke" ? (
                  <Confirm
                    danger
                    confirmLabel={t("cloudPanel.confirmRevoke")}
                    busy={blocked}
                    onConfirm={() => void revoke()}
                    onCancel={() => setConfirm(undefined)}
                  >
                    {t("cloudPanel.revokeConsent")}
                    {share.url && (
                      <>
                        {t("cloudPanel.revokeLinkLabel")}
                        <code>{share.url}</code>
                      </>
                    )}
                  </Confirm>
                ) : (
                  <div className="cloud-actions">
                    <button
                      type="button"
                      className="cloud-primary"
                      disabled={blocked || !canUpdate}
                      title={canUpdate ? undefined : t("cloudPanel.updateUnavailableTitle")}
                      onClick={() => void publish({ shareId: share.id })}
                    >
                      <RefreshCw size={14} />
                      {t(publishing ? "cloudPanel.updating" : "cloudPanel.updateShare")}
                    </button>
                    <button
                      type="button"
                      className="cloud-danger"
                      disabled={blocked}
                      onClick={() => setConfirm("revoke")}
                    >
                      {t("cloudPanel.stopSharing")}
                    </button>
                  </div>
                )}
                {!canUpdate && <p className="cloud-note">{t("cloudPanel.updateUnavailable")}</p>}
                <h4 className="cloud-subtitle">
                  {comments?.length
                    ? t("cloudPanel.commentCount", { count: comments.length })
                    : t("cloudPanel.comments")}
                </h4>
                {!comments ? (
                  <p className="cloud-empty">{t(busy ? "cloudPanel.loadingComments" : "cloudPanel.commentsFailed")}</p>
                ) : !comments.length ? (
                  <p className="cloud-empty">{t("cloudPanel.noComments")}</p>
                ) : (
                  <ul className="cloud-comments">
                    {comments.map(comment => (
                      <li key={comment.id}>
                        <div className="cloud-comment-head">
                          <strong>{comment.nickname || t("cloudPanel.visitor")}</strong>
                          {comment.anonymous && <span className="cloud-tag">{t("cloudPanel.anonymous")}</span>}
                          <small>{timeText(locale, comment.createdAt, "")}</small>
                          <span className="cloud-comment-actions">
                            {comment.nodeId && locate && (
                              <button
                                type="button"
                                className="cloud-icon-text"
                                onClick={() => void locate(comment.nodeId!)}
                              >
                                <Crosshair size={12} />
                                {t("cloudPanel.locateNode")}
                              </button>
                            )}
                            {confirm !== `delete:${comment.id}` && (
                              <button
                                type="button"
                                className="cloud-icon-text"
                                disabled={blocked}
                                onClick={() => setConfirm(`delete:${comment.id}`)}
                              >
                                <Trash2 size={12} />
                                {t("cloudPanel.delete")}
                              </button>
                            )}
                          </span>
                        </div>
                        <p className="cloud-comment-body">{String(comment.body ?? comment.text ?? "")}</p>
                        {confirm === `delete:${comment.id}` && (
                          <Confirm
                            danger
                            confirmLabel={t("cloudPanel.confirmDelete")}
                            busy={blocked}
                            onConfirm={() => void deleteComment(comment.id)}
                            onCancel={() => setConfirm(undefined)}
                          >
                            {t("cloudPanel.deleteCommentConsent")}
                          </Confirm>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </section>
        )}
      </div>
    </Modal>
  );
}

/** Home entry: pick a cloud project, then a snapshot, then restore it as a new local project. */
export function CloudRestoreDialog({
  onClose,
  onRestored,
  onLogin,
}: {
  onClose: () => void;
  onRestored: (projectId: string) => unknown;
  onLogin?: () => void;
}) {
  const t = useDesktopMessage();
  const locale = useDesktopLanguage()?.locale ?? "en";
  const [loggedIn, setLoggedIn] = useState<boolean>();
  const [projects, setProjects] = useState<CloudProject[]>();
  const [selected, setSelected] = useState<CloudProject>();
  const [snapshots, setSnapshots] = useState<CloudSnapshot[]>();
  const { busy, error, run } = useCloudAction();
  const { operation, cancelling, cancel } = useCloudOperation(() => {});
  const blocked = Boolean(busy || operation);
  const loadProjects = () =>
    run("projects", async () => {
      const cloud = await studio().cloudStatus();
      setLoggedIn(cloud?.loggedIn !== false);
      if (cloud?.loggedIn === false) return;
      setProjects((await studio().cloudListProjects()) ?? []);
    });
  useEffect(() => {
    void loadProjects();
  }, []);
  const choose = (item: CloudProject) =>
    run("snapshots", async () => {
      setSelected(item);
      setSnapshots(undefined);
      setSnapshots((await studio().cloudListSnapshots(item.projectLocalId)) ?? []);
    });
  const restore = (id: string) =>
    run("restore", async () => {
      const result = await studio().cloudRestore(id);
      await onRestored(result.projectId);
    });
  const deleteSnapshot = (id: string) =>
    run("delete-snapshot", async () => {
      await studio().cloudDeleteSnapshot(id);
      setSnapshots(items => items?.filter(item => item.id !== id));
    });
  return (
    <Modal title={t("cloudPanel.restoreCloud")} onClose={onClose} wide>
      <div className="cloud-panel">
        <CloudError message={error} />
        {loggedIn === false ? (
          <LoginPrompt onLogin={onLogin} />
        ) : (
          <section className="cloud-section" aria-label={t("cloudPanel.restoreCloud")}>
            {!selected ? (
              <>
                <p className="cloud-note">{t("cloudPanel.restoreHint")}</p>
                {!projects ? (
                  <p className="cloud-empty">{t(busy ? "cloudPanel.loadingProjects" : "cloudPanel.projectsFailed")}</p>
                ) : !projects.length ? (
                  <p className="cloud-empty">{t("cloudPanel.noProjects")}</p>
                ) : (
                  <ul className="cloud-projects">
                    {projects.map(item => (
                      <li key={item.projectLocalId}>
                        <button type="button" disabled={blocked} onClick={() => void choose(item)}>
                          <strong>{item.projectName || t("cloudPanel.untitledProject")}</strong>
                          <small>
                            {t("cloudPanel.cloudProjectDetails", {
                              count: item.snapshotCount ?? 0,
                              revision: item.latestRevision ?? "—",
                              date: timeText(locale, item.updatedAt),
                            })}
                          </small>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            ) : (
              <>
                <div className="cloud-breadcrumb">
                  <button
                    type="button"
                    className="cloud-icon-text"
                    disabled={blocked}
                    onClick={() => {
                      setSelected(undefined);
                      setSnapshots(undefined);
                    }}
                  >
                    <X size={12} />
                    {t("cloudPanel.backToProjects")}
                  </button>
                  <strong>{selected.projectName || t("cloudPanel.untitledProject")}</strong>
                </div>
                {!snapshots ? (
                  <p className="cloud-empty">
                    {t(busy ? "cloudPanel.loadingSnapshots" : "cloudPanel.snapshotsFailed")}
                  </p>
                ) : (
                  <SnapshotList
                    snapshots={snapshots}
                    busy={blocked}
                    onRestore={id => void restore(id)}
                    onDelete={id => void deleteSnapshot(id)}
                  />
                )}
              </>
            )}
            {operation && (
              <CloudOperationBar operation={operation} cancelling={cancelling} onCancel={() => void cancel()} />
            )}
          </section>
        )}
      </div>
    </Modal>
  );
}

/** Always-visible titlebar entry: sync state at a glance, a dropdown for backup or share. */
export function CloudTopActions({
  project,
  panelOpen,
  onOpen,
}: {
  project: Project;
  panelOpen: boolean;
  onOpen: (tab: CloudTab) => void;
}) {
  const t = useDesktopMessage();
  const locale = useDesktopLanguage()?.locale ?? "en";
  const [status, setStatus] = useState<CloudStatus>();
  // The panel may sync while open; until the refetch lands, the old status is stale.
  const [checking, setChecking] = useState(true);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    setChecking(true);
    if (panelOpen) return;
    let active = true;
    void studio()
      .cloudStatus()
      .then((value: CloudStatus) => {
        if (active) setStatus(value);
      })
      .catch(() => {
        if (active) setStatus(undefined);
      })
      .finally(() => {
        if (active) setChecking(false);
      });
    return () => {
      active = false;
    };
  }, [project.id, panelOpen, open]);
  // Local edits bump the revision; compare in the renderer instead of polling the main process.
  const synced = Boolean(
    status?.loggedIn &&
    status.lastSyncedAt &&
    status.lastRevision !== undefined &&
    project.revision <= status.lastRevision,
  );
  const pick = (tab: CloudTab) => {
    setOpen(false);
    onOpen(tab);
  };
  const [toggling, setToggling] = useState(false);
  const toggleAutoSync = async (enabled: boolean) => {
    setToggling(true);
    try {
      setStatus(await studio().cloudSetAutoSync(enabled));
    } finally {
      setToggling(false);
    }
  };
  return (
    <div
      className="cloud-top"
      onPointerDown={event => event.stopPropagation()}
      onDoubleClick={event => event.stopPropagation()}
    >
      <button
        type="button"
        className="cloud-top-button"
        data-popover-anchor
        aria-haspopup="menu"
        aria-expanded={open}
        title={
          synced ? t("cloudPanel.syncedAt", { date: timeText(locale, status?.lastSyncedAt) }) : t("cloudPanel.changes")
        }
        onClick={() => setOpen(value => !value)}
      >
        <span className="cloud-top-icon">
          <Cloud size={14} />
          {!synced && !checking && <i className="cloud-top-dot" aria-label={t("cloudPanel.changes")} />}
        </span>
        <span>{t("cloudPanel.sync")}</span>
      </button>
      {open && (
        <Popover label={t("cloudPanel.sync")} className="cloud-top-menu" onClose={() => setOpen(false)}>
          {checking ? (
            <p className="cloud-top-meta">{t("cloudPanel.checking")}</p>
          ) : (
            <>
              <p className="cloud-top-meta">
                {status?.lastSyncedAt
                  ? t("cloudPanel.lastSynced", { date: shortTime(locale, status.lastSyncedAt) })
                  : t("cloudPanel.neverSynced")}
              </p>
              <p className={"cloud-top-state" + (synced ? "" : " pending")}>
                {t(synced ? "cloudPanel.synced" : "cloudPanel.changes")}
              </p>
            </>
          )}
          {status && (
            <div className="cloud-top-auto" title={status.loggedIn ? undefined : t("cloudPanel.autoSyncNeedsLogin")}>
              <span>{t("cloudPanel.autoSync")}</span>
              <button
                type="button"
                className="desktop-power-switch"
                role="switch"
                aria-label={t("cloudPanel.autoSync")}
                aria-checked={Boolean(status.autoSync)}
                disabled={!status.loggedIn || toggling}
                onClick={() => void toggleAutoSync(!status.autoSync)}
              >
                <span className="desktop-power-switch-track" aria-hidden="true">
                  <span />
                </span>
              </button>
              {status.lastAutoSyncError && (
                <small role="alert">{t("cloudPanel.lastAutoSyncFailed", { error: status.lastAutoSyncError })}</small>
              )}
            </div>
          )}
          <div className="cloud-top-items">
            <button type="button" role="menuitem" onClick={() => pick("backup")}>
              <Upload size={15} />
              {t("cloudPanel.syncToCloud")}
            </button>
            <button type="button" role="menuitem" onClick={() => pick("share")}>
              <Share2 size={15} />
              {t("cloudPanel.publishToWeb")}
            </button>
          </div>
        </Popover>
      )}
    </div>
  );
}
