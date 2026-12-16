import { desktopMessage } from '../../../../packages/shared/i18n/desktop-i18n';
import type { DesktopLocale } from '../../../../packages/shared/ipc/desktop-language';

/** Shared display strings for the native application menu and About panel. */
export function appBuildInfo(metadata: unknown, appVersion: string, locale: DesktopLocale = 'zh-CN') {
  const values =
    metadata && typeof metadata === 'object' && !Array.isArray(metadata) ? (metadata as Record<string, unknown>) : {};
  const text = (key: string) => (typeof values[key] === 'string' ? values[key].trim() : '');
  const version = text('canvasStudioBuild') || appVersion;
  const commit = text('canvasStudioBuildCommit');
  const time = text('canvasStudioBuildTime');
  const date = time ? new Date(time) : undefined;
  const pad = (value: number) => String(value).padStart(2, '0');
  const timeLabel =
    date && Number.isFinite(date.getTime())
      ? `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
      : undefined;
  const buildTimeLabel = timeLabel
    ? desktopMessage(locale, 'native.build.packedAt', { time: timeLabel })
    : desktopMessage(locale, 'native.build.development');
  return {
    version,
    versionLabel: desktopMessage(locale, 'native.build.version', { version }),
    buildTimeLabel: !timeLabel && commit ? `${buildTimeLabel} · ${commit}` : buildTimeLabel,
    aboutVersion: commit ? `${buildTimeLabel} · ${commit}` : buildTimeLabel,
  };
}
