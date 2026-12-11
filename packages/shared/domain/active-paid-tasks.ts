import { desktopMessage } from "../i18n/desktop-i18n";
import type { DesktopLocale } from "../ipc/desktop-language";
import type { GenerationTask, Project } from "../ipc/types";

/**
 * Count requests that closing the native process could interrupt or discard.
 * `liveTaskIds` (the generation service's in-flight jobs) is the source of truth
 * for "running now"; a persisted running row without a live job is left to
 * startup reconciliation.
 */
export function activePaidTaskCount(projects: readonly Pick<Project, "tasks">[], liveTaskIds: ReadonlySet<string>): number {
  return projects.reduce((count, project) => count + project.tasks.filter(task =>
    task.config.provider !== "mock" && liveTaskIds.has(task.id),
  ).length, 0);
}

/** Quit-dialog copy that names the providers actually running instead of assuming Google. */
export function activePaidTaskNotice(projects: readonly Pick<Project, "tasks">[], liveTaskIds: ReadonlySet<string>, locale: DesktopLocale = "zh-CN"): { count: number; message: string; detail: string } {
  const counts = new Map<GenerationTask["config"]["provider"], number>();
  for (const project of projects) for (const task of project.tasks)
    if (task.config.provider !== "mock" && liveTaskIds.has(task.id))
      counts.set(task.config.provider, (counts.get(task.config.provider) ?? 0) + 1);
  const count = [...counts.values()].reduce((sum, value) => sum + value, 0);
  const name = (provider: GenerationTask["config"]["provider"]) => {
    if (provider === "vertex") return "Google";
    if (provider === "fal") return "fal";
    if (provider === "xai") return "xAI";
    if (provider === "byok") return "BYOK";
    return desktopMessage(locale, `native.quit.provider.${provider}`);
  };
  const summary = [...counts].map(([provider, value]) => desktopMessage(locale, "native.quit.providerCount", {
    provider: name(provider), count: value.toLocaleString(locale),
  })).join(locale === "zh-CN" ? "、" : ", ");
  return {
    count, message: desktopMessage(locale, count === 1 ? "native.quit.pendingTask" : "native.quit.pendingTasks", { count, summary }),
    detail: [
      counts.has("vertex") && desktopMessage(locale, "native.quit.vertexDetail"),
      counts.has("local_cli") && desktopMessage(locale, "native.quit.cliDetail"),
      (counts.has("fal") || counts.has("byteplus") || counts.has("byok")) && desktopMessage(locale, "native.quit.providerDetail"),
      desktopMessage(locale, "native.quit.waitDetail"),
    ].filter(Boolean).join(locale === "zh-CN" ? "" : " "),
  };
}
