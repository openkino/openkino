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

## Keeping a Branch Clean

Refresh a pull-request branch by rebasing it onto `main` instead of merging `main` into it:

```bash
git config rerere.enabled true   # once per clone: reuse recorded conflict resolutions
git fetch origin
git rebase origin/main
git push --force-with-lease
```

A linear branch lets reviewers see only the commits the pull request adds, and it keeps each conflict resolution in the commit that owns it. Merge `main` into a branch only when the pull-request author explicitly asks for a merge-forward refresh, for example to preserve a finished conflict resolution as a recovery point.

Publish rewritten branches with `git push --force-with-lease`; when the remote has moved, stop and fetch instead of forcing. Never use raw `--force`, and never rewrite `main` or a branch authored by someone else. After a rewritten push, confirm that CI and mergeability still pass before merging.

Split independent changes into separate pull requests. When a pull request turns out to be wrong or incomplete, fix it in the pull request that introduced the problem instead of opening a follow-up.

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
