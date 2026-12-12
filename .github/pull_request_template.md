## Summary

<!-- What changed, why it matters, and which issue it closes (e.g. `Closes #123`). -->

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor / internal change
- [ ] Documentation
- [ ] Build, CI, or packaging
- [ ] Other

## Verification

<!-- Paste the commands you ran and their result, plus any manual check. -->

- [ ] `pnpm prepare:film` (needed on a fresh clone; re-run when `packages/film` changes)
- [ ] `pnpm typecheck`
- [ ] `pnpm test`
- [ ] `pnpm build`
- [ ] `pnpm package:desktop` (only when packaging changes; macOS)
- [ ] Manual check in the app — describe below

**Manual verification:**

<!-- e.g. "Opened a project with 40 nodes, arranged a long webpage card, exported the edit node." -->

## Screenshots / recordings

<!-- Required for canvas, editor, agent panel, settings, and other UI changes. Drag files here. -->

## Platforms tested

- [ ] macOS (Apple Silicon)
- [ ] macOS (Intel)
- [ ] Windows (x64)
- [ ] Windows (ARM via Prism)

## Checklist

- [ ] Commit messages and PR text are in English and follow Conventional Commits
- [ ] Change is focused and easy to revert; no unrelated formatting churn
- [ ] No secrets, API keys, personal paths, build artifacts (`dist/`, `dist-electron/`, `release/`), or scratch reports
- [ ] Canvas/timeline mutations go through the validated commands in `packages/shared/` (human/agent parity preserved)
- [ ] User-facing strings are localized in `packages/shared/i18n/` (`en` and `zh-CN` both updated)
- [ ] Docs updated when commands, structure, or behavior changed (`README.md`, `README.zh-CN.md`, `AGENTS.md`)
- [ ] Security boundaries preserved (`contextIsolation`, `sandbox`, no Node/secret access from the renderer)
