# OpenKino Architecture

OpenKino is a local-first desktop AI film studio built with **Electron**, **React 19**, **TypeScript**, and an embedded **HTML-film multitrack timeline engine** (`packages/film`).

## High-Level System Diagram

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│                       Renderer Process (Sandboxed UI)                        │
│  apps/desktop/renderer/                                                      │
│  ┌────────┐ ┌─────────┐ ┌────────┐ ┌────────────┐ ┌──────────┐ ┌──────────┐ │
│  │  home  │ │  canvas │ │ editor │ │ agent-chat │ │ settings │ │  shell   │ │
│  └────┬───┘ └────┬────┘ └───┬────┘ └─────┬──────┘ └────┬─────┘ └────┬─────┘ │
│       └──────────┴──────────┴────────────┴─────────────┴────────────┘       │
│                     Typed IPC Proxy (window.studio)                          │
└────────────────────────────────────┬─────────────────────────────────────────┘
                                     │ contextBridge (preload.ts)
┌────────────────────────────────────▼─────────────────────────────────────────┐
│                    Main Process (Node / Electron Host)                       │
│  apps/desktop/main/                                                          │
│  ┌───────────┐ ┌──────────┐ ┌──────────┐ ┌────────────┐ ┌─────────────────┐ │
│  │  canvas/  │ │  agent/  │ │  media/  │ │ generation/│ │    editor/      │ │
│  │ Project   │ │ ACP CLI  │ │ FFmpeg   │ │ BYOK APIs  │ │ FilmHost        │ │
│  │ Store &   │ │ pi-agent │ │ Whisper  │ │ Approvals  │ │ FilmEditorView  │ │
│  │ History   │ │ MCP Hub  │ │ Cutout   │ │ Workers    │ │ EditNodes       │ │
│  └─────┬─────┘ └────┬─────┘ └────┬─────┘ └─────┬──────┘ └────────┬────────┘ │
│        │            │            │             │                 │          │
│        ▼            ▼            ▼             ▼                 ▼          │
│   .canvas.json   Loopback    Native Swift   Provider APIs   packages/film   │
│   + .assets/     MCP/ACP     Helpers        (or Cloud)      Studio Process  │
└──────────────────────────────────────────────────────────────────────────────┘
```

## Core Layers

### 1. Shared Contracts (`packages/shared/`)
Pure TypeScript with zero Electron or DOM dependencies:
- `domain/` — Canvas project schema, node/edge/stack/group reducers, viewport math, history, layout rules.
- `ipc/` — `NativeAPI` contract, `studio-api` renderer proxy, Zod-validated request schemas for editor, Agent chat, language, and power management.
- `models/` — Model registry metadata and generation input schemas.
- `i18n/` — Default English (`en`) and Simplified Chinese (`zh-CN`) message catalogs.
- `media/` — Media URL resolution, prompt documents, composition and media-analysis helpers.

### 2. Main Process (`apps/desktop/main/`)
Owns all privileged state and external boundaries:
- **`app/`** — Window lifecycle (`CloseCoordinator`, `window-bounds`), OS Keychain-backed `LocalCipher`, `desktop-language`, `feedback-bundle` (with automatic path & credential redaction), auto-updater, and clipboard/downloads.
- **`canvas/`** — `ProjectStore` (atomic temp-write + `.bak` rotation, compact JSON, viewport-isolated commits), query worker, portable project import/export, HTML cards, and read-only local browser sharing.
- **`editor/`** — `FilmHost` manages the bundled standalone Node Studio server (`packages/film`) on loopback `127.0.0.1`; `FilmEditorView` embeds Studio in a sandboxed `WebContentsView`, prewarming it on Home and switching projects via in-page SPA navigation.
- **`agent/`** — Unified chat store (`PersistentAgentChatStore`) and `AgentIpcHub` driving local CLI agents (Claude Code, Codex, Antigravity via ACP), cloud `pi-agent`, external MCP clients (`canvas-agent-mcp`, `desktop-control`), and isolated headless browser sessions.
- **`media/`** — Bundled FFmpeg/FFprobe, offline Whisper ASR (`whisper-cli` + Silero VAD), RNNoise audio denoising, native macOS Vision/Cutout/VideoToolbox helpers (`native/`), font management, and video poster generation.
- **`generation/`** — Provider adapters (`fal.ai`, `xAI`, `BytePlus`, local CLI), polling job manager, native paid-generation confirmation gates, and composition rendering.
- **`platform/`** — Optional cloud gateway integration (auth, cloud sync, share publishing).

### 3. Renderer Process (`apps/desktop/renderer/`)
Sandboxed React 19 UI bundled with Vite & Rolldown code splitting:
- Heavy editors (`ImageEditor`, `VideoEditor`, `AudioEditor`, `SettingsModal`, `ProductionPlanDialog`) are lazy-loaded via `React.lazy`.
- The Home composer and docked Agent panel share `AgentModelMenu` and matching visual tokens (`design-tokens.css`, `agent-chat.css`).
- Floating dialogs and menus (`[role="dialog"]`, `[role="menu"]`) automatically coordinate with `VideoEditorWorkspace` so native `WebContentsView` overlays never clip HTML menus.

### 4. Native Helpers & Embedded Packages
- `native/` — macOS Swift/Objective-C helpers compiled during full builds (`scripts/build/build-native-*.mjs`).
- `packages/film/` — Embedded multitrack Studio editor and headless Playwright renderer.
- `packages/openkino/` — Standalone CLI launcher.
- `skills/` — Bundled creative workflow skills and the public `skills/openkino/SKILL.md` entry point.
