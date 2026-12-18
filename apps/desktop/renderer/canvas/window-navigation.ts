const key = 'openkino.window-navigation.v2';

export type HomeSection = 'home' | 'projects' | 'assets' | 'plugins';
const sections: readonly HomeSection[] = ['home', 'projects', 'assets', 'plugins'];

export interface WindowNavigation {
  homeOpen: boolean;
  agentOpen: boolean;
  /** Which page of the home tab is showing. */
  homeSection: HomeSection;
  /** The window's open project tabs, in strip order (project ids). */
  tabs: string[];
}

/** sessionStorage survives renderer reloads but belongs to this window only.
 * The native window still owns the project; never restore project data here. */
export function readWindowNavigation(restoreCanvas = false): WindowNavigation {
  if (globalThis.__OPENKINO_MEDIA_BASE__) return { homeOpen: false, agentOpen: false, homeSection: 'home', tabs: [] };
  const fallback: WindowNavigation = { homeOpen: !restoreCanvas, agentOpen: false, homeSection: 'home', tabs: [] };
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    if (!value || typeof value !== 'object') return fallback;
    const state = value as Partial<WindowNavigation>;
    if (typeof state.homeOpen !== 'boolean' || typeof state.agentOpen !== 'boolean') return fallback;
    return {
      homeOpen: state.homeOpen,
      agentOpen: state.agentOpen,
      homeSection: sections.includes(state.homeSection as HomeSection) ? (state.homeSection as HomeSection) : 'home',
      tabs: Array.isArray(state.tabs) ? state.tabs.filter((id): id is string => typeof id === 'string') : [],
    };
  } catch {
    return fallback;
  }
}

export function saveWindowNavigation(state: WindowNavigation): void {
  try {
    sessionStorage.setItem(key, JSON.stringify(state));
  } catch {
    /* Navigation must still work when session storage is unavailable. */
  }
}
