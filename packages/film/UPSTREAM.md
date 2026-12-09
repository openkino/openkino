# OpenFilm Studio upstream

- Source: https://github.com/openfilm/openfilm
- Upstream commit: `6948906`
- License: MIT. The upstream `LICENSE` file remains in this copy.

## OpenKino 0.3 WP1 changes

- Kept only the `edit` and `color` plugins; removed Adobe, Canva, Canvas, Dropbox, Frame.io, Notion, Screening, and Vimeo.
- Removed the project, desktop, account, community/discover, skills store, update, examples, and plugin-window entry points from the Studio shell.
- Reduced the top bar to the project title, history, export tools, and layout.
- Replaced the OpenFilm brand text and mark with OpenKino text branding.
- Kept only `en` and `zh-CN` translations and updated visible brand text.
- Left server-side studio files in place; this pass removes their UI entry points only.

## Sync notes

When syncing upstream, preserve the plugin allowlist and the reduced shell surface. Re-check `studio/ui/src/shell/top-bar.tsx`, `studio/ui/src/shell/library.tsx`, `studio/ui/src/shell/ProjectFrame.tsx`, `studio/ui/src/i18n/index.ts`, and `BrandLogo.tsx` for reintroduced entries. Keep the MIT `LICENSE` file and review any new plugin or locale before copying it into this independent OpenKino package.

## OpenKino look (0.1 interaction)

- `studio/ui/src/openkino-theme.css` maps Studio's variables onto OpenKino's single visual source, `src/design-tokens.css` (`--tn-*`); imported after `globals.css` in `main.tsx`.
- Playhead: `PlayheadKnob` in `components/Timeline.tsx` is OpenKino's gold downward triangle; the playing time in `components/ViewerBar.tsx` is gold.
