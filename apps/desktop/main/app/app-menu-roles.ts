/** Do not use Electron's viewMenu role: it adds reload actions in packaged apps. */
export function appViewMenuRoles(
  isPackaged: boolean,
): Array<"reload" | "forceReload" | "toggleDevTools" | "resetZoom" | "zoomIn" | "zoomOut" | "togglefullscreen"> {
  return [
    ...(!isPackaged ? (["reload", "forceReload"] as const) : []),
    "toggleDevTools",
    "resetZoom",
    "zoomIn",
    "zoomOut",
    "togglefullscreen",
  ];
}
