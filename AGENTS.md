# AGENTS.md — OpenKino Desktop

This file is the working guide for AI coding agents (Claude Code, Codex, Cursor, OpenCode, Antigravity) and human contributors working in `openkino/openkino`.

## Repository Map

```text
apps/
  desktop/
    index.html                 # Renderer HTML shell (strict CSP)
    main/                      # Electron main process (owns disk, secrets, processes, MCP)
      index.ts                 # Main entry point & IPC registration
      preload.ts               # Context-isolated window.studio bridge
      app/                     # Window lifecycle, OS Keychain cipher, updates, language, feedback, power
      canvas/                  # Project storage (.canvas.json), history, import/export, share, local-view
      editor/                  # FilmHost, FilmEditorView (prewarmed SPA), EditNodes, timeline tools
      agent/                   # ACP local CLI runtimes, pi-agent, chat-store, MCP server, browser, skills
      media/                   # FFmpeg, offline Whisper ASR, cutout/matting, vision, denoise, fonts, posters
      generation/              # BYOK providers (fal, xAI, BytePlus, local CLI), jobs, approvals, composition
      platform/                # Optional cloud gateway auth, sync, and billing adapters
    renderer/                  # React 19 + TypeScript UI (zero Node/secret access)
      main.tsx / App.tsx       # Root window & workspace shell
      home/                    # Home hero cards, composer, banner, onboarding
      shell/                   # Tab strip, feedback dialog, language picker, assets/plugins views
      canvas/                  # Infinite 2D canvas, nodes, edges, drawers, minimap, readonly share
      editor/                  # Multitrack editor host, image/audio/video editors, production plans
      agent-chat/              # Docked Agent chat panel, composer, model menu, live cursors
      settings/                # Settings modal, provider keys, browser accounts, approvals
      generation/              # Prompt composer, references, annotations, comparisons, favorites
      media/                   # Media preview lightbox, versions, audio players
      shared-ui/               # Design tokens, base styles, reusable primitives
      web-runtime/             # Read-only local browser view & web shim
packages/
  shared/                      # Cross-process contracts, pure domain logic, schemas & locales
    domain/                    # Project/canvas/node/stack/history pure reducers & validators
    ipc/                       # NativeAPI types, studio-api proxy, Agent & Editor IPC schemas
    models/                    # Model catalogs, input schemas, capability metadata
    i18n/                      # English (default) & Simplified Chinese copy + locales
    media/                     # Media URLs, prompt documents, composition & analysis helpers
  film/                        # Embedded HTML-film Studio timeline editor engine
  openkino/                    # CLI launcher (`npx openkino`)
native/                        # macOS Swift/Objective-C helpers (vision, matting, VT video, power)
assets/                        # Brand icons, bundled fonts, RNNoise audio denoise model
skills/                        # Built-in creative workflow skills & public `skills/openkino/SKILL.md`
scripts/
  dev.mjs                      # Local dev server + Electron launch
  build/                       # esbuild, share-canvas, tool catalog, native helper compilation
  prepare/                     # Runtime staging (ffmpeg, whisper-cli, standalone Node, Chromium, film)
  package/                     # Electron packaging, macOS code signing & resource slimming
  control/                     # External MCP launcher & canvas control CLI
docs/
  ARCHITECTURE.md              # Deep architectural overview and data-flow diagrams
tests/                         # Vitest unit & integration tests
```

## Architecture & Invariants

1. **Process & Security Boundaries**:
   - Keep `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false` on every window and `WebContentsView`.
   - Never expose API keys, session tokens, or filesystem primitives to `apps/desktop/renderer/`.
   - Local credentials are encrypted with `LocalCipher` (`apps/desktop/main/app/local-cipher.ts`) backed by OS key storage (`safeStorage`) when available.
   - Diagnostic feedback bundles redact local usernames, home paths, and credentials transparently in `apps/desktop/main/app/feedback-bundle.ts`.
2. **Single Source of Truth & Human/Agent Parity**:
   - Every canvas and timeline mutation—whether triggered by the GUI, built-in Agent, or external MCP clients—goes through the same validated commands in `packages/shared/`.
   - `.canvas.json` project files and `.assets/` folders remain local-first and portable.
3. **Default Locale**:
   - The application defaults to English (`"en"`), with user-selectable Simplified Chinese (`"zh-CN"`) persisted per data directory.
4. **Embedded Video Editor (`packages/film`)**:
   - Studio runs in a bundled standalone Node process (`apps/desktop/main/editor/film-studio-process.mjs`) bound strictly to loopback (`127.0.0.1`).
   - While on Home, `FilmEditorView.warm()` prestarts Studio and preloads its shell so opening an edit node switches via in-page SPA navigation without reloading the page.

## Essential Commands

```bash
pnpm install               # Install root dependencies (pnpm 12.29.0 is pinned by packageManager)
pnpm prepare:film          # Install the vendored packages/film runtime (own pnpm lockfile)
pnpm typecheck             # Strict TypeScript check across apps/, packages/shared/, tests/
pnpm test                  # Run Vitest unit & integration tests
pnpm dev                   # Start Vite dev server + Electron desktop app
OPENKINO_FAST_BUILD=1 pnpm run build   # Fast production bundle (skips recompiling Swift helpers)
pnpm run build             # Full production build (tsc + Vite + Electron + Swift native helpers)
pnpm package:desktop       # Package signed desktop app into release/
```

## Contribution Rules

- Submit every change to `main` through a pull request from a topic branch. Never push directly to `main`.
- Write commit messages, pull request titles, descriptions, and review comments in English.
- Keep a pull-request branch linear: refresh it with `git rebase origin/main` (enable `git config rerere.enabled true` once per clone), never `git merge origin/main`. A merge-forward refresh needs the pull-request author's explicit request.
- Publish a rewritten branch with `git push --force-with-lease`, abort if the remote moved, and re-confirm checks and mergeability afterwards. Never use raw `--force`, and never rewrite `main` or a branch you do not own.
- Split independent changes into separate pull requests, and fix a problem in the pull request that introduced it instead of a follow-up.
- Keep changes small, focused, and easy to revert.
- Never commit secrets, personal paths, build artifacts (`dist/`, `dist-electron/`, `release/`), or ad-hoc scratch reports.
- Run `pnpm typecheck`, `pnpm test`, and `pnpm build` before opening a pull request.
