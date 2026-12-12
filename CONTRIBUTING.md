# Contributing to OpenKino

Thank you for contributing to OpenKino.

## Architecture Overview

- `apps/desktop/main/` — Electron main process (local storage, media/FFmpeg, offline ASR/vision/matting, MCP bridge, agent runtimes).
- `apps/desktop/renderer/` — React + TypeScript renderer (infinite 2D canvas, node inspectors, timeline workspace shell, agent panel).
- `packages/shared/` — Shared domain model, validated commands, schemas, and i18n copy.
- `packages/film/` — Embedded MIT multi-track film studio and compositor.
- `packages/openkino/` — External agent CLI launcher (`openkino` MCP bridge).
- `native/` — First-party macOS Swift utilities (Vision, Cutout, VideoToolbox, Power) and C pixel kernels.
- `skills/` — Built-in creative workflow skills for agents.

## Pull Request Workflow

Create a topic branch and open a pull request against `main` for every change. Merge through GitHub and never push directly to `main`.

Use English for commit messages, pull request titles, descriptions, and review comments. Explain what changed, why it matters, and how you verified it.

## Local Verification Before Opening a PR

The root project is pnpm-only (version pinned by `package.json#packageManager`); the vendored `packages/film` is installed with `pnpm prepare:film`.

```bash
pnpm install
pnpm prepare:film
pnpm typecheck
pnpm test
pnpm build
```

Please keep PRs focused, follow Conventional Commits, avoid introducing telemetry or hardcoded credentials, and preserve human/agent command parity.
