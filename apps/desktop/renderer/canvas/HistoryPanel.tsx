import { desktopMessage } from "../../../../packages/shared/i18n/desktop-i18n";
import { generationSubmissionFailure, LOCAL_GENERATION_RECOVERY_STAGE } from "../../../../packages/shared/models/generation-submission";
import type { DesktopMessageId } from "../../../../packages/shared/i18n/locales/desktop.en";
import { useDesktopLanguage } from "../shared-ui/desktop-language";
import { resolveMediaUrl } from "../../../../packages/shared/media/media-url";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import {
  Check,
  Download,
  Expand,
  Grid2X2,
  List,
  Minus,
  Plus,
  PlusSquare,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import type { Project } from "../../../../packages/shared/ipc/types";
import { MOCK_PROVIDER_ENABLED } from "../../../../packages/shared/models/mock-provider";
import type { HistoryDownloadResult } from "../../../../packages/shared/domain/downloads";
import {
  HISTORY_SELECTION_LIMIT,
  selectionFromHistory,
} from "../../../../packages/shared/domain/history";
import type {
  HistoryItem,
  HistoryPage,
  HistoryQuery,
  HistorySelection,
  HistorySkipReason,
  HistoryRestoreWarning,
} from "../../../../packages/shared/domain/history";
import { IconButton, KindIcon } from "./ui";
import { PromptDocumentView } from "../generation/PromptDocumentView";
import {
  reconcileHistoryApply,
  historySelectionIdentity as identity,
  historySelectionVersion as version,
} from "../../../../packages/shared/domain/history-ack";
import type { HistoryApplyResult } from "../../../../packages/shared/domain/history-ack";
import "./history-panel.css";

export type { HistoryApplyResult } from "../../../../packages/shared/domain/history-ack";
export type { HistoryDownloadResult } from "../../../../packages/shared/domain/downloads";
export interface HistoryPanelProps {
  project: Project;
  onClose: () => Promise<boolean | void> | boolean | void;
  onApply: (selections: HistorySelection[]) => Promise<HistoryApplyResult>;
  onDownload: (
    selections: HistorySelection[],
  ) => Promise<HistoryDownloadResult>;
  /** Root owns project binding, draft barriers and original-request-only resume. */
  onResume: (selection: HistorySelection) => Promise<boolean | void>;
  onRetry?: (selection: HistorySelection) => Promise<boolean>;
  onFocusSource?: (
    sourceProjectId: string,
    nodeId: string,
    signal?: AbortSignal,
  ) => Promise<boolean | void>;
  disabled?: boolean;
  query?: (query: HistoryQuery) => Promise<HistoryPage>;
  onExpandedChange?: (expanded: boolean) => void;
  title?: string;
  scope?: HistoryQuery["scope"];
  onScopeChange?: (scope: HistoryQuery["scope"]) => void;
  topTabs?: ReactNode;
  modalOpen?: boolean;
  renderExtraTop?: (state: {
    scope: HistoryQuery["scope"];
    kind: "all" | "text" | "image" | "video" | "audio";
    search: string;
    expanded: boolean;
    listView: boolean;
    disabled: boolean;
  }) => { content: ReactNode; hasItems: boolean } | null;
}
const PAGE_SIZE = 24;
const available = (item: HistoryItem) =>
  Boolean(
    item.recoverable &&
    (item.kind === "text"
      ? item.status === "succeeded" && item.resultText?.trim()
      : item.asset &&
        item.assetId === item.asset.id &&
        item.asset.kind === item.kind),
  );
type Feedback = { id: DesktopMessageId; count?: number; reasons?: HistorySkipReason[]; warnings?: HistoryRestoreWarning[] };

export function HistoryPanel(props: HistoryPanelProps) {
  const { project, disabled = false } = props;
  const locale = useDesktopLanguage()?.locale ?? "en";
  const t = (id: DesktopMessageId, values?: Record<string, unknown>) => desktopMessage(locale, id, values);
  const reasonLabel = (reason: HistorySkipReason) => t(`history.reason.${reason}`);
  const feedback = ({ id, count, reasons, warnings }: Feedback) => [t(id, {
    count: count?.toLocaleString(locale),
    reasons: reasons && new Intl.ListFormat(locale).format([...new Set(reasons)].map(reasonLabel)),
  }), ...(warnings ?? []).map(warning => t(`history.note.${warning}`))].join(" ");
  const latest = useRef(props);
  latest.current = props;
  const scope = useRef({ projectId: project.id, epoch: 0, alive: true });
  if (scope.current.projectId !== project.id)
    scope.current = {
      projectId: project.id,
      epoch: scope.current.epoch + 1,
      alive: scope.current.alive,
    };
  const root = useRef<HTMLElement>(null),
    focusAbort = useRef<AbortController | undefined>(undefined);
  const pendingRef = useRef<object | undefined>(undefined);
  const [operation, setOperation] = useState<
      "apply" | "download" | "resume" | "retry" | "focus" | "close"
    >(),
    [operationError, setOperationError] = useState<Feedback>(),
    [notice, setNotice] = useState<Feedback>();
  const [expanded, setExpanded] = useState(false),
    [selectMode, setSelectMode] = useState(false);
  const [listView, setListView] = useState(false),
    [thumbnailSize, setThumbnailSize] = useState(96);
  const compactSnapshot = useRef<HistoryPage | undefined>(undefined);
  const [details, setDetails] = useState<{ id: string; requestKey: string }>();
  const detailTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const expandedRef = useRef(expanded);
  const changeExpanded = (next: boolean) => {
    if (expandedRef.current === next) return;
    if (next) compactSnapshot.current = data;
    expandedRef.current = next;
    setExpanded(next);
    latest.current.onExpandedChange?.(next);
  };
  const [selection, setSelection] = useState<Map<string, HistorySelection>>(
    new Map(),
  );
  const selected = useRef(selection);
  selected.current = selection;
  const updateSelection = (
    update: (
      old: Map<string, HistorySelection>,
    ) => Map<string, HistorySelection>,
  ) => {
    const next = update(selected.current);
    selected.current = next;
    setSelection(next);
  };
  const [searchDraft, setSearchDraft] = useState(""),
    [search, setSearch] = useState(""),
    [composing, setComposing] = useState(false);
  const [kind, setKind] = useState<"text" | "image" | "video" | "audio">(
      "image",
    ),
    [scopeChoice, setScopeChoice] = useState<HistoryQuery["scope"]>("all");
  const [refresh, setRefresh] = useState(0);
  const activeScope = props.scope ?? scopeChoice;
  const queryScope = props.scope !== undefined ? props.scope : (expanded ? scopeChoice : "all");
  const queryKind = expanded ? "all" : kind;
  const switchScope = (next: HistoryQuery["scope"]) => {
    if (props.onScopeChange) props.onScopeChange(next);
    else setScopeChoice(next);
  };
  const baseKey = JSON.stringify([project.id, queryScope, search, queryKind]);
  const [navigation, setNavigation] = useState<{
    key: string;
    cursors: (string | undefined)[];
    index: number;
  }>({ key: baseKey, cursors: [undefined], index: 0 });
  const pageIndex = navigation.key === baseKey ? navigation.index : 0;
  const cursor =
    navigation.key === baseKey ? navigation.cursors[pageIndex] : undefined;
  const requestKey = JSON.stringify([baseKey, cursor]);
  const requestScope = useRef({ key: requestKey, epoch: 0 });
  if (requestScope.current.key !== requestKey)
    requestScope.current = {
      key: requestKey,
      epoch: requestScope.current.epoch + 1,
    };
  const [page, setPage] = useState<{ key: string; data: HistoryPage }>(),
    [loading, setLoading] = useState(false),
    [queryError, setQueryError] = useState<string>();
  const data = page?.key === requestKey ? page.data : undefined;
  const taskVersion = JSON.stringify(
    [project.tasks.map((task) => [
      task.id,
      task.status,
      task.progress,
      task.updatedAt,
      task.resultAssetIds,
      task.resultText,
    ])],
  );
  const blocked = disabled || Boolean(operation),
    busy = blocked || loading;
  const current = (epoch: number) =>
    scope.current.alive && scope.current.epoch === epoch;
  useEffect(() => {
    scope.current.alive = true;
    return () => {
      scope.current.alive = false;
      scope.current.epoch++;
      focusAbort.current?.abort();
      clearTimeout(detailTimer.current);
      if (expandedRef.current) latest.current.onExpandedChange?.(false);
    };
  }, []);
  useEffect(() => {
    pendingRef.current = undefined;
    focusAbort.current?.abort();
    setOperation(undefined);
    setOperationError(undefined);
    setNotice(undefined);
    updateSelection(() => new Map());
    setSelectMode(false);
    changeExpanded(false);
  }, [project.id]);
  useEffect(() => {
    if (disabled) focusAbort.current?.abort();
  }, [disabled]);
  useEffect(() => {
    if (composing) return;
    const timer = setTimeout(() => setSearch(searchDraft.trim()), 200);
    return () => clearTimeout(timer);
  }, [searchDraft, composing]);
  useEffect(() => {
    let stale = false;
    const epoch = requestScope.current.epoch;
    setLoading(true);
    setQueryError(undefined);
    const query: HistoryQuery = {
      projectId: project.id,
      scope: queryScope,
      search,
      kind: queryKind,
      limit: PAGE_SIZE,
      ...(cursor === undefined ? {} : { cursor }),
    };
    Promise.resolve()
      .then(() => (latest.current.query ?? window.studio.queryHistory)(query))
      .then((result) => {
        if (
          stale ||
          epoch !== requestScope.current.epoch ||
          !scope.current.alive
        )
          return;
        if (
          !result ||
          !Array.isArray(result.items) ||
          result.items.length > PAGE_SIZE ||
          !Number.isSafeInteger(result.total) ||
          result.total < result.items.length ||
          new Set(result.items.map((item) => item.id)).size !==
            result.items.length
        )
          throw new Error("Invalid history page");
        setPage({ key: requestKey, data: result });
      })
      .catch(() => {
        if (
          !stale &&
          epoch === requestScope.current.epoch &&
          scope.current.alive
        )
          setQueryError(requestKey);
      })
      .finally(() => {
        if (
          !stale &&
          epoch === requestScope.current.epoch &&
          scope.current.alive
        )
          setLoading(false);
      });
    return () => {
      stale = true;
    };
  }, [requestKey, refresh, taskVersion]);
  const close = async () => {
    if (latest.current.disabled) return;
    if (pendingRef.current && operation !== "focus") return;
    focusAbort.current?.abort();
    const token = {},
      epoch = scope.current.epoch;
    pendingRef.current = token;
    setOperation("close");
    setOperationError(undefined);
    try {
      const accepted = await latest.current.onClose();
      if (current(epoch) && accepted === false)
        setOperationError({ id: "history.closeBusy" });
    } catch {
      if (current(epoch)) setOperationError({ id: "history.closeFailed" });
    } finally {
      if (pendingRef.current === token) {
        pendingRef.current = undefined;
        if (current(epoch)) setOperation(undefined);
      }
    }
  };
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        event.isComposing ||
        event.keyCode === 229 ||
        latest.current.modalOpen
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      if (
        (pendingRef.current && operation !== "focus") ||
        latest.current.disabled
      )
        return;
      if (expanded) changeExpanded(false);
      else void close();
    };
    document.addEventListener("keydown", key, true);
    return () => document.removeEventListener("keydown", key, true);
  }, [expanded, operation]);
  const keep = (request: HistorySelection[]) =>
    updateSelection((old) => {
      const next = new Map(old);
      for (const item of request)
        if (!next.has(identity(item)))
          next.set(identity(item), selectionFromHistory(item));
      return next;
    });
  const runApply = async (request: HistorySelection[]) => {
    if (pendingRef.current || latest.current.disabled || !request.length)
      return;
    const copies = request.map(selectionFromHistory),
      token = {},
      epoch = scope.current.epoch;
    pendingRef.current = token;
    setOperation("apply");
    setOperationError(undefined);
    setNotice(undefined);
    try {
      const result = await latest.current.onApply(
        copies.map(selectionFromHistory),
      );
      if (!current(epoch)) return;
      const outcome = reconcileHistoryApply(copies, result);
      updateSelection((old) => {
        const next = new Map(
          [...old].filter(([, value]) => !outcome.applied.has(version(value))),
        );
        for (const failed of outcome.failed)
          if (!next.has(identity(failed))) next.set(identity(failed), failed);
        return next;
      });
      if (outcome.failed.length) {
        setSelectMode(true);
        setOperationError(
          { id: "history.applySkipped", count: outcome.failed.length, reasons: result.skipped.map(item => item.reason) },
        );
      } else {
        setSelectMode(false);
        changeExpanded(false);
      }
      setNotice(
        outcome.applied.size
          ? { id: "history.applied", count: outcome.applied.size, warnings: result.warnings }
          : { id: "history.applyNone" },
      );
      setRefresh((value) => value + 1);
    } catch {
      if (current(epoch)) {
        keep(copies);
        setSelectMode(true);
        setOperationError(
          { id: "history.applyFailed" },
        );
      }
    } finally {
      if (pendingRef.current === token) pendingRef.current = undefined;
      if (current(epoch)) setOperation(undefined);
    }
  };
  const choose = (item: HistoryItem) => {
    if (pendingRef.current || disabled || loading) return;
    const id = identity(item);
    if (!selectMode) {
      if (available(item)) void runApply([selectionFromHistory(item)]);
      return;
    }
    if (selected.current.has(id)) {
      updateSelection((old) => {
        const next = new Map(old);
        next.delete(id);
        return next;
      });
      return;
    }
    if (!available(item)) return;
    if (selected.current.size >= HISTORY_SELECTION_LIMIT) {
      setOperationError({ id: "history.selectLimit", count: HISTORY_SELECTION_LIMIT });
      return;
    }
    updateSelection((old) => new Map(old).set(id, selectionFromHistory(item)));
  };
  const run = async (
    type: "download" | "resume" | "retry" | "focus",
    work: (
      signal: AbortSignal,
    ) => Promise<boolean | void | HistoryDownloadResult>,
    downloads?: HistorySelection[],
  ) => {
    if (pendingRef.current || disabled) return;
    const token = {},
      epoch = scope.current.epoch,
      controller = new AbortController();
    pendingRef.current = token;
    if (type === "focus") focusAbort.current = controller;
    setOperation(type);
    setOperationError(undefined);
    setNotice(undefined);
    try {
      const success = await work(controller.signal);
      if (!current(epoch) || controller.signal.aborted) return;
      if (type === "download") {
        const result = success as HistoryDownloadResult;
        if (
          !result ||
          !Array.isArray(result.completedSelections) ||
          !Array.isArray(result.skipped) ||
          typeof result.cancelled !== "boolean" ||
          !Number.isSafeInteger(result.filesExported) ||
          result.filesExported < 0 ||
          result.filesExported > result.completedSelections.length ||
          (!result.cancelled &&
            result.completedSelections.length > 0 &&
            result.filesExported === 0)
        )
          throw new Error("Invalid export acknowledgement");
        const requested = new Set((downloads ?? []).map(version)),
          acknowledged = [
            ...result.completedSelections,
            ...result.skipped.map((item) => item.selection),
          ];
        if (
          acknowledged.some((selection) => !requested.has(version(selection)))
        )
          throw new Error("Unmatched export acknowledgement");
        reconcileHistoryApply(
          result.cancelled ? acknowledged : (downloads ?? []),
          {
            appliedSelections: result.completedSelections,
            skipped: result.skipped,
          },
        );
        setNotice(
          result.cancelled
            ? result.filesExported
              ? { id: "history.downloadPartial", count: result.filesExported }
              : { id: "history.downloadCancelled" }
            : { id: "history.downloaded", count: result.filesExported },
        );
        if (result.skipped.length)
          setOperationError(
            { id: "history.downloadSkipped", count: result.skipped.length, reasons: result.skipped.map(item => item.reason) },
          );
        return;
      }
      if (success === false || (type === "retry" && success !== true)) {
        if (type === "retry") setRefresh((value) => value + 1);
        setOperationError(
          type === "resume"
            ? { id: "history.resumeUnconfirmed" }
            : type === "retry"
              ? { id: "history.retryUnconfirmed" }
              : { id: "history.sourceUnavailable" },
        );
      } else if (type === "focus" && success === true)
        changeExpanded(false);
      else if (type === "resume" || type === "retry") {
        setNotice(type === "retry" ? { id: "history.retryStarted" } : { id: "history.resumeStarted" });
        setRefresh((value) => value + 1);
      }
    } catch (error) {
      if (current(epoch) && !controller.signal.aborted) {
        if (type === "retry" && generationSubmissionFailure(error).cancelled) {
          setNotice({ id: "history.retryCancelled" });
          return;
        }
        const staleRetry = type === "retry" && /历史任务已变化/.test(String(error));
        const alreadyRetried = type === "retry" && /已有重试记录/.test(String(error));
        if (type === "retry") setRefresh(value => value + 1);
        setOperationError(
          type === "resume"
            ? { id: "history.resumeFailed" }
            : type === "download"
              ? { id: "history.downloadFailed" }
            : type === "retry"
                ? staleRetry
                  ? { id: "history.retryStale" }
                  : alreadyRetried
                    ? { id: "history.retryDuplicate" }
                    : { id: "history.retryUnconfirmed" }
              : { id: "history.locateFailed" },
        );
      }
    } finally {
      if (focusAbort.current === controller) focusAbort.current = undefined;
      if (pendingRef.current === token) {
        pendingRef.current = undefined;
        if (current(epoch)) setOperation(undefined);
      }
    }
  };
  const reloadFirst = () => {
    setNavigation({ key: baseKey, cursors: [undefined], index: 0 });
    setRefresh((value) => value + 1);
  };
  const showDetails = (node: HTMLElement, itemId: string) => {
    clearTimeout(detailTimer.current);
    const focusedDetails = document.activeElement?.closest(
      ".history-result-details",
    );
    // Hover must not unmount a details control that currently owns keyboard
    // focus. Explicitly focusing another card still switches its details.
    if (
      focusedDetails &&
      root.current?.contains(focusedDetails) &&
      !node.contains(focusedDetails)
    )
      return;
    const rect = node.getBoundingClientRect();
    // backdrop-filter/transform intentionally make the panel the fixed-position
    // containing block. Convert viewport coordinates to that panel's coordinates.
    const bounds = root.current?.getBoundingClientRect();
    node.style.setProperty(
      "--history-detail-left",
      `${Math.max(8, Math.min(window.innerWidth - 288, rect.right + 8)) - (bounds?.left ?? 0)}px`,
    );
    node.style.setProperty(
      "--history-detail-top",
      `${Math.max(8, Math.min(window.innerHeight - 340, rect.top)) - (bounds?.top ?? 0)}px`,
    );
    setDetails({ id: itemId, requestKey });
  };
  const deferHideDetails = () => {
    clearTimeout(detailTimer.current);
    detailTimer.current = setTimeout(
      () =>
        setDetails((value) => {
          const focusedCard = document.activeElement?.closest<HTMLElement>(
            ".history-result-card",
          );
          return value &&
            value.requestKey === requestScope.current.key &&
            focusedCard?.dataset.historyId === value.id &&
            root.current?.contains(focusedCard)
            ? value
            : undefined;
        }),
      180,
    );
  };
  const toggleSelect = () => {
    if (pendingRef.current || disabled) return;
    setSelectMode((value) => !value);
    if (selectMode) updateSelection(() => new Map());
    setOperationError(undefined);
  };
  const cancelSelection = () => {
    if (pendingRef.current || disabled) return;
    updateSelection(() => new Map());
    setSelectMode(false);
    setOperationError(undefined);
  };
  const dateGroups = (items: HistoryItem[]) => {
    const groups = new Map<string | null, HistoryItem[]>();
    for (const item of items) {
      const date = new Date(item.createdAt);
      const label = Number.isFinite(date.getTime())
        ? [
            date.getFullYear(),
            String(date.getMonth() + 1).padStart(2, "0"),
            String(date.getDate()).padStart(2, "0"),
          ].join("-")
        : null;
      groups.set(label, [...(groups.get(label) ?? []), item]);
    }
    return [...groups];
  };
  const media = (item: HistoryItem) =>
    item.kind === "text" && available(item) ? (
      <span
        style={{
          padding: 10,
          fontSize: 10,
          lineHeight: 1.5,
          textAlign: "left",
          whiteSpace: "pre-wrap",
          overflowWrap: "anywhere",
        }}
      >
        {item.resultText!.slice(0, 220)}
      </span>
    ) : item.asset && item.recoverable ? (
      item.asset.kind === "image" ? (
        <img
          src={resolveMediaUrl(item.asset.url)}
          alt={item.asset.name}
          draggable={false}
          loading="lazy"
        />
      ) : item.asset.kind === "video" ? (
        <video
          src={resolveMediaUrl(item.asset.url)}
          muted
          playsInline
          preload="metadata"
          tabIndex={-1}
        />
      ) : (
        <span className="history-audio-placeholder">
          <KindIcon kind="audio" size={26} />
        </span>
      )
    ) : (
      <span className="history-unavailable">
        <KindIcon kind={item.kind} size={24} />
        <span>{reasonLabel(item.reason ?? "no-result")}</span>
      </span>
    );
  const cards = (items: HistoryItem[], background = false) =>
    dateGroups(items).map(([date, records]) => (
      <section key={date ?? "unknown"} className="history-date-group" aria-label={date ?? t("history.unknownDate")}>
        <h3>
          <time dateTime={date ?? undefined}>{date ?? t("history.unknownDate")}</time>
        </h3>
        <div className="history-date-grid">
          {records.map((item) => {
            const choice = selection.get(identity(item));
            const stale = Boolean(
              choice && choice.fingerprint !== item.fingerprint,
            );
            // Only the hovered/focused card needs its details tree. Hidden
            // tooltips otherwise recreate hundreds of DOM nodes on every page.
            const detailsOpen =
              !background &&
              details?.id === item.id &&
              details.requestKey === requestKey;
            const sourceId = item.sourceNodeId || item.nodeId;
            const localSource = item.sourceProjectId === project.id;
            const canFocus =
              localSource &&
              project.nodes.some((node) => node.id === sourceId) &&
              Boolean(props.onFocusSource);
            const canResume =
              item.canResume &&
              (["interrupted", "failed"].includes(item.status) || Boolean(item.missingLastFrame));
            const title = item.title ?? (item.kind === "text" && item.resultText !== undefined
              ? t("history.textResultTitle")
              : t("history.taskTitle", { kind: t(`desktop.${item.kind}`), id: item.taskId }));
            const statusLabel = t(item.recoveringLocalResult ? "history.progress.recoveringLocal" : `history.status.${item.status}`);
            const modelDescription = item.config.provider === "mock"
              ? MOCK_PROVIDER_ENABLED
                ? item.kind === "text" ? t("history.mockText") : t("history.mockMedia")
                : item.kind === "text" ? t("history.pastTestText") : t("history.pastTestMedia")
              : item.config.model;
            const metadata = [
              title,
              item.prompt,
              modelDescription,
              t(`desktop.${item.kind}`),
              item.asset?.width && item.asset.height
                ? `${item.asset.width} × ${item.asset.height}`
                : "",
              item.asset?.duration ? `${item.asset.duration.toFixed(1)}s` : "",
              item.kind !== "text" ? item.config.ratio : "",
              item.kind !== "text" ? item.config.resolution : "",
              item.sourceProjectName,
            ]
              .filter(Boolean)
              .join("\n");
            return (
              <article
                key={item.id}
                className={
                  "history-result-card" +
                  (choice && !background ? " history-result-selected" : "") +
                  (detailsOpen ? " history-details-open" : "")
                }
                data-history-id={background ? undefined : item.id}
                tabIndex={!background && !available(item) ? 0 : undefined}
                onPointerEnter={
                  background
                    ? undefined
                    : (event) => showDetails(event.currentTarget, item.id)
                }
                onFocus={
                  background
                    ? undefined
                    : (event) => showDetails(event.currentTarget, item.id)
                }
                onPointerLeave={background ? undefined : deferHideDetails}
                onBlur={
                  background
                    ? undefined
                    : (event) => {
                        if (!event.currentTarget.contains(event.relatedTarget))
                          deferHideDetails();
                      }
                }
              >
                <button
                  type="button"
                  className="history-result-preview"
                  aria-label={
                    background
                      ? undefined
                      : t(selectMode ? "history.chooseResult" : "history.restoreResult", { title: title })
                  }
                  aria-pressed={
                    !background && selectMode ? Boolean(choice) : undefined
                  }
                  disabled={
                    background ||
                    busy ||
                    (!available(item) && !(selectMode && choice))
                  }
                  title={metadata}
                  onClick={() => choose(item)}
                >
                  <span className="history-result-thumbnail">
                    {media(item)}
                    {selectMode && !background && (
                      <span className="history-result-check" aria-hidden="true">
                        {choice && <Check size={12} />}
                      </span>
                    )}
                    {expanded && !background && (
                      <span className="history-result-kind">
                        <KindIcon kind={item.kind} size={12} />
                      </span>
                    )}
                    {item.config.provider === "mock" && (
                      <span className="history-mock-badge">{MOCK_PROVIDER_ENABLED ? "Mock" : t("history.pastTest")}</span>
                    )}
                    {item.status !== "succeeded" && (
                      <span
                        className="history-task-status"
                        data-status={item.status}
                      >
                        {!item.recoveringLocalResult && statusLabel}
                        {["queued", "running"].includes(item.status) && item.config.provider !== "agent" && <GenerationProgress progress={item.progress} status={item.status} config={item.config} stage={item.recoveringLocalResult ? LOCAL_GENERATION_RECOVERY_STAGE : undefined} createdAt={item.createdAt} />}
                      </span>
                    )}
                  </span>
                  <span
                    className="history-list-prompt"
                    title={item.prompt || title}
                  >
                    {item.prompt || title}
                  </span>
                </button>
                {detailsOpen && (
                  <div
                    className="history-result-details"
                    role="tooltip"
                    onPointerEnter={() => clearTimeout(detailTimer.current)}
                    onPointerLeave={deferHideDetails}
                  >
                    <strong>{title}</strong>
                    <span data-status={item.status}>{statusLabel}</span>
                    {item.statusNote && <p className="error-text history-status-note">{item.statusNote.code === "diagnostic"
                      ? item.statusNote.detail
                      : desktopMessage(locale, `history.note.${item.statusNote.code}`)}</p>}
                    {item.resultText !== undefined && (
                      <pre
                        aria-label={t("history.resultText", { title: title })}
                        style={{
                          whiteSpace: "pre-wrap",
                          overflowWrap: "anywhere",
                          maxHeight: 240,
                          overflow: "auto",
                          margin: 0,
                          font: "inherit",
                        }}
                      >
                        {item.resultText}
                      </pre>
                    )}
                    <PromptDocumentView
                      prompt={item.prompt}
                      document={item.promptDocument}
                      references={item.inputReferences}
                      label={t("history.prompt", { title: title })}
                      mappingLabel={t("history.references", { title: title })}
                      emptyText={t("history.noPrompt")}
                    />
                    {item.inputReferences?.some(
                      (reference) => reference.text !== undefined,
                    ) && (
                      <details>
                        <summary>{t("history.originalText")}</summary>
                        {item.inputReferences
                          .filter((reference) => reference.text !== undefined)
                          .map((reference) => (
                            <pre
                              key={reference.edgeId}
                              style={{
                                whiteSpace: "pre-wrap",
                                overflowWrap: "anywhere",
                                maxHeight: 160,
                                overflow: "auto",
                                font: "inherit",
                              }}
                            >
                              {reference.text}
                            </pre>
                          ))}
                      </details>
                    )}
                    <small>{modelDescription}</small>
                    <small>
                      {[t(`desktop.${item.kind}`),
                        item.asset?.width && item.asset.height ? `${item.asset.width} × ${item.asset.height}` : "",
                        item.asset?.duration ? `${item.asset.duration.toFixed(1)}s` : "",
                        item.kind !== "text" ? item.config.ratio : "",
                        item.kind !== "text" ? item.config.resolution : ""].filter(Boolean).join(" · ")}
                    </small>
                    <small>{item.sourceProjectName}</small>
                    {stale && (
                      <p className="error-text">
                        {t("history.staleSelection")}
                      </p>
                    )}
                    {item.reason && (
                      <p className="error-text">
                        {reasonLabel(item.reason)}
                      </p>
                    )}
                    {canResume && (
                      <button
                        className="secondary history-resume"
                        disabled={busy}
                        onClick={() =>
                          void run("resume", () =>
                            latest.current.onResume(selectionFromHistory(item)),
                          )
                        }
                      >
                        {operation === "resume"
                          ? t("history.checking")
                          : item.missingLastFrame
                            ? t("history.resumeLastFrame")
                            : item.config.provider === "local_cli"
                              ? t("history.resumeLocal")
                              : t("history.resumeRemote")}
                      </button>
                    )}
                    {props.onRetry && localSource && item.canRetry && (
                      <button className="secondary history-retry" disabled={busy} onClick={()=>void run("retry",()=>latest.current.onRetry!(selectionFromHistory(item)))}>
                        {t(item.kind === "image" ? "history.retryImage" : "history.retryClip")}
                      </button>
                    )}
                    <button
                      className="text-button history-source"
                      disabled={busy || !canFocus}
                      title={
                        !localSource
                          ? t("history.sourceOtherCanvas")
                          : !canFocus
                            ? t("history.sourceMissing")
                            : t("history.locate")
                      }
                      onClick={() => {
                        if (canFocus)
                          void run("focus", (signal) =>
                            latest.current.onFocusSource!(
                              item.sourceProjectId,
                              sourceId,
                              signal,
                            ),
                          );
                      }}
                    >
                      {localSource ? t("history.locate") : t("history.otherCanvas")}
                    </button>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      </section>
    ));
  const searchField = (background = false) => (
    <label className="history-search">
      <Search size={13} />
      <input
        aria-label={background ? undefined : t("history.searchHistory")}
        placeholder={t("history.searchHistory")}
        value={searchDraft}
        disabled={background || blocked}
        onChange={(event) => setSearchDraft(event.target.value)}
        onCompositionStart={() => setComposing(true)}
        onCompositionEnd={(event) => {
          setComposing(false);
          setSearchDraft(event.currentTarget.value);
        }}
        onKeyDown={(event) => {
          if (
            event.key === "Enter" &&
            !event.nativeEvent.isComposing &&
            event.nativeEvent.keyCode !== 229 &&
            !composing
          )
            setSearch(searchDraft.trim());
        }}
      />
      {!background && (
        <IconButton label={t("history.refresh")} disabled={busy} onClick={reloadFirst}>
          <RefreshCw size={11} />
        </IconButton>
      )}
    </label>
  );
  const selectToggle = (background = false) => (
    <button
      className={"history-select-toggle" + (selectMode ? " active" : "")}
      aria-label={t(selectMode ? "history.cancelSelection" : "history.select")}
      aria-pressed={selectMode}
      disabled={background || blocked}
      onClick={toggleSelect}
    >
      {selectMode ? t("history.cancelSelection") : t("history.select")}
    </button>
  );
  const compactHeader = (background = false) => (
    <>
      <header>
        <div className="history-heading-title">
          <IconButton
            label={t("history.close")}
            disabled={background || (blocked && operation !== "focus")}
            onClick={() => void close()}
          >
            <X size={16} />
          </IconButton>
          <strong>{props.title ?? t("history.history")}</strong>
        </div>
        <div className="history-panel-header-actions">
          {selectToggle(background)}
          <IconButton
            label={listView ? t("history.thumbnails") : t("history.list")}
            active={listView}
            disabled={background || blocked}
            onClick={() => setListView((value) => !value)}
          >
            {listView ? <Grid2X2 size={15} /> : <List size={15} />}
          </IconButton>
          <IconButton
            label={t("history.expand")}
            disabled={background || blocked}
            onClick={() => changeExpanded(true)}
          >
            <Expand size={15} />
          </IconButton>
        </div>
      </header>
      {props.topTabs}
      <div className="history-kind-tabs" role="group" aria-label={t("history.kinds")}>
        {(["image", "video", "audio", "text"] as const).map((value) => (
          <button
            key={value}
            aria-pressed={kind === value}
            className={kind === value ? "active" : ""}
            disabled={background || blocked}
            onClick={() => setKind(value)}
          >
            {t(`desktop.${value}`)}
          </button>
        ))}
      </div>
      {searchField(background)}
    </>
  );
  const paging = (pageIndex > 0 || data?.nextCursor) && (
    <div className="history-pagination">
      <button
        disabled={busy || pageIndex === 0}
        onClick={() =>
          setNavigation((old) =>
            old.key === baseKey
              ? { ...old, index: Math.max(0, old.index - 1) }
              : old,
          )
        }
      >
        {t("history.previous")}
      </button>
      <span>
        {t("history.page", { page: (pageIndex + 1).toLocaleString(locale), total: data?.total.toLocaleString(locale) ?? "—" })}
      </span>
      <button
        disabled={busy || !data?.nextCursor}
        onClick={() => {
          if (!data?.nextCursor || busy) return;
          setNavigation((old) => ({
            key: baseKey,
            cursors: [
              ...(old.key === baseKey
                ? old.cursors.slice(0, pageIndex + 1)
                : [undefined]),
              data.nextCursor,
            ],
            index: pageIndex + 1,
          }));
        }}
      >
        {t("history.next")}
      </button>
    </div>
  );
  const floatingSelection = selection.size > 0 && (
    <div className="history-selection-footer" aria-label={t("history.selectionActions")}>
      <IconButton label={t("history.clearSelection")} disabled={blocked} onClick={cancelSelection}>
        <X size={14} />
      </IconButton>
      <span>{t("history.selected", { count: selection.size.toLocaleString(locale) })}</span>
      <IconButton
        label={operation === "apply" ? t("history.applying") : t("history.apply")}
        disabled={busy}
        onClick={() => void runApply([...selected.current.values()])}
      >
        <PlusSquare size={17} />
      </IconButton>
      {[...selection.values()].every((item) => Boolean(item.assetId)) && (
        <IconButton
          label={t("desktop.download")}
          disabled={busy}
          onClick={() => {
            const request = [...selected.current.values()].map(
              selectionFromHistory,
            );
            void run(
              "download",
              () => latest.current.onDownload(request),
              request,
            );
          }}
        >
          <Download size={17} />
        </IconButton>
      )}
    </div>
  );
  const extraTop = props.renderExtraTop?.({
    scope: queryScope,
    kind: queryKind,
    search,
    expanded,
    listView,
    disabled: busy,
  });
  return (
    <>
      {expanded && (
        <>
          <aside
            className={
              "drawer history-panel history-panel-backdrop" +
              (listView ? " history-list-view" : "")
            }
            aria-hidden="true"
            inert
          >
            {compactHeader(true)}
            <div className="history-panel-scroll">
              {cards(compactSnapshot.current?.items ?? [], true)}
            </div>
          </aside>
          <div
            className="history-expanded-shade"
            aria-hidden="true"
            onPointerDown={(event) => event.stopPropagation()}
          />
        </>
      )}
      <aside
        ref={root}
        className={
          "drawer history-panel" +
          (expanded
            ? " history-panel-expanded"
            : listView
              ? " history-list-view"
              : "")
        }
        style={
          { "--history-thumbnail-size": `${thumbnailSize}px` } as CSSProperties
        }
        aria-label={t("history.panel")}
        aria-busy={busy}
        role={expanded ? "dialog" : undefined}
        aria-modal={expanded ? true : undefined}
        onPointerDown={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
      >
        {expanded ? (
          <>
            <header>
              <strong>{props.title ?? t("history.history")}</strong>
              <div className="history-panel-header-actions">
                {selectToggle()}
                <div className="history-thumbnail-controls">
                  <IconButton
                    label={t("history.decrease")}
                    disabled={blocked || thumbnailSize <= 64}
                    onClick={() =>
                      setThumbnailSize((value) => Math.max(64, value - 16))
                    }
                  >
                    <Minus size={14} />
                  </IconButton>
                  <input
                    type="range"
                    aria-label={t("history.thumbnailSize")}
                    min={64}
                    max={192}
                    step={16}
                    value={thumbnailSize}
                    disabled={blocked}
                    onChange={(event) =>
                      setThumbnailSize(Number(event.target.value))
                    }
                  />
                  <IconButton
                    label={t("history.increase")}
                    disabled={blocked || thumbnailSize >= 192}
                    onClick={() =>
                      setThumbnailSize((value) => Math.min(192, value + 16))
                    }
                  >
                    <Plus size={14} />
                  </IconButton>
                </div>
                <IconButton
                  label={t("history.collapse")}
                  disabled={blocked}
                  onClick={() => changeExpanded(false)}
                >
                  <X size={18} />
                </IconButton>
              </div>
            </header>
            <div className="history-scope" role="group" aria-label={t("history.scope")}>
              <button
                className={activeScope === "current" ? "active" : ""}
                aria-pressed={activeScope === "current"}
                disabled={blocked}
                onClick={() => switchScope("current")}
              >
                {t("assets.tab.canvas")}
              </button>
              <button
                className={activeScope === "all" ? "active" : ""}
                aria-pressed={activeScope === "all"}
                disabled={blocked}
                onClick={() => switchScope("all")}
              >
                {t("assets.tab.all")}
              </button>
            </div>
            {searchField()}
          </>
        ) : (
          compactHeader()
        )}
        <div className="history-panel-feedback" aria-live="polite">
          {notice && <p role="status">{feedback(notice)}</p>}
          {operationError && (
            <p className="error-text" role="alert">
              {feedback(operationError)}
            </p>
          )}
          {queryError === requestKey && (
            <p className="error-text" role="alert">
              {t("history.queryFailed")}
              <button disabled={blocked || loading} onClick={reloadFirst}>
                {pageIndex ? t("history.reloadFirst") : t("history.retryLoad")}
              </button>
            </p>
          )}
        </div>
        <div className="history-panel-scroll">
          {extraTop?.content}
          {cards(data?.items ?? [])}
          {loading && (
            <p className="history-loading" role="status">
              {t("history.loading")}
            </p>
          )}
          {!loading && data?.items.length === 0 && !extraTop?.hasItems && (
            <div className="history-empty">
              {t("history.empty")}
              <br />
              {t("history.emptyHint")}
            </div>
          )}
        </div>
        {paging}
        {floatingSelection}
      </aside>
    </>
  );
}
import { GenerationProgress } from "../generation/GenerationProgress";
