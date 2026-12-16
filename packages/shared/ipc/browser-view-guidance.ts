// Plain JS syntax only: scripts/canvas-control.mjs imports this file directly under Node.

/** How an Agent with a built-in browser uses the OpenKino page (desktop_open_view). */
export const browserViewGuidance =
  "The OpenKino page in the built-in browser is for the user. In Codex open it with codex_app open_in_codex (placement right, target browser), not a computer-use browser tab, which can hang. The browser shows the canvas; the owned timeline UI opens in the desktop App. Use edit_open and edit_* tools to edit timelines through MCP. Open its URL once and leave it open: it updates live after every OpenKino tool call, so do not reload, reopen or navigate it. Make every change, video edits included, with OpenKino tools, never by clicking, typing, scrolling, reading the DOM or screenshotting the page: browser automation is slow and competes with the video editor's playback. Check results with OpenKino reads (canvas_read_nodes, canvas_inspect_media, edit_preview_frame), not page screenshots.";

/** Codex keeps only the first ~247 characters of MCP initialize instructions, so the rule must fit in this lead. */
export const browserViewRule =
  "OpenKino is the user's local canvas and video editor. Edit only with OpenKino tools (target_project first). Its browser page is for the user: open the URL once (Codex: open_in_codex), then never click, type, reload, read the DOM or screenshot it.";

/** MCP initialize instructions of the external stdio server: known before OpenKino is reachable. */
export const externalServerInstructions =
  browserViewRule +
  " Reuse target_project's bindingId; its result carries the full working rules. " +
  browserViewGuidance;
