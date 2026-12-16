/** Canvas chrome palette. The embedded Agent retains its upstream theme. */
export const canvasTheme = {
  background: '#000000',
  panel: '#131313',
  surface: '#202020',
  hover: '#292929',
  border: '#303030',
  borderStrong: '#747474',
  text: '#dedede',
  secondary: '#a8a8a8',
  muted: '#828282',
  selected: '#c3c3c3',
  accent: '#d7ddbd',
  accentSoft: '#292d24',
  onAccent: '#171b14',
  videoBadgeBg: '#12344d',
  videoBadgeBorder: '#4385b7',
  videoBadgeText: '#9ed8ff',
  audioBadgeBg: '#3d2c1b',
  audioBadgeBorder: '#92612e',
  audioBadgeText: '#f5ce9c',
  textBadgeBg: '#302936',
  textBadgeBorder: '#726080',
  textBadgeText: '#ded2f2',
  font: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", "Helvetica Neue", sans-serif',
} as const;

export const canvasThemeProperties: Record<string, string> = Object.fromEntries(
  Object.entries(canvasTheme).map(([key, value]) => [`--canvas-${key}`, value]),
);

/** The embedded Agent uses the native dark palette. */
export const claudeAgentTheme = { id: 'dark', background: '#201D17' } as const;

/** No palette, font, radius or button overrides: upstream owns its theme. */
export const embeddedAgentThemeCss = `html { color-scheme: dark; }`;
