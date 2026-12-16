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

## Lint, Formatting, and Editor Setup

ESLint (flat config in `eslint.config.mjs`) and Prettier (`.prettierrc.json`) cover `apps`, `packages/shared`, `scripts`, `tests`, and the root config files. The vendored `packages/film` keeps its own toolchain and is ignored.

```bash
pnpm lint          # ESLint over the repository
pnpm lint:fix      # apply ESLint's automatic fixes
pnpm format        # Prettier-write all configured source paths
pnpm format:check  # verify Prettier formatting without writing files
pnpm lint:staged   # lint and format the currently staged files
pnpm check         # lint + format check + typecheck
```

Style rules include single quotes (including JSX attributes), `import type` for type-only imports (inline `type` specifiers in mixed imports), a blank line around function declarations, no trailing whitespace, and a final newline at end of file.

`pnpm test` also lints the `tests/` directory with ESLint and runs `prettier --check tests` before Vitest starts, so unit tests follow the same lint and formatting rules as application code.

`pnpm install` runs the `simple-git-hooks` `prepare` script and installs a `pre-commit` hook. The hook runs `lint-staged`: staged JavaScript/TypeScript is fixed with ESLint, then staged code, JSON, CSS, and HTML is formatted with Prettier. Autofixes are re-staged automatically; ESLint errors that remain stop the commit. ESLint warnings (for example `no-explicit-any` and `react-hooks/exhaustive-deps`) are reported but do not block the commit.

The checked-in `.vscode/settings.json` works for both VS Code and Cursor. Install the recommended extensions (`dbaeumer.vscode-eslint` and `esbenp.prettier-vscode`); on save the editor formats with Prettier and runs the ESLint `source.fixAll.eslint` code action. Lint diagnostics come from the same `eslint.config.mjs`.

Prettier is adopted incrementally: files are formatted when they are saved or staged, so an unrelated file may change when you first touch it. Avoid mass-formatting unrelated files in a pull request.

Please keep PRs focused, follow Conventional Commits, avoid introducing telemetry or hardcoded credentials, and preserve human/agent command parity.
