# External desktop control checks

The 22 PR1 records in `pr1.json` retain the v3 inputs, expected fields, phase order and suite labels. Each fixture uses fresh synthetic projects. T07 uses the production Electron bundle with a scripted model. T08 uses the desktop control service, canvas tools and disk store. Four T08 cases also run in separate Electron processes, including both directions of compatibility with the Git baseline.

## Reproduce locally

Run from a clean checkout with Node, pinned pnpm, macOS and Git history containing `71a5843d2ca39bfe5a388342a726d2ecf6542b03`. The following commands skip shared hook installation and stage the local Node executable for the test host.

```sh
pnpm install --frozen-lockfile --ignore-scripts --package-import-method=copy
pnpm prepare:film
node --use-env-proxy node_modules/electron/install.js
mkdir -p release/node-runtime .local-data/test-home .local-data/test-temp
test -e release/node-runtime/node || cp "$(command -v node)" release/node-runtime/node
pnpm typecheck
OPENKINO_FAST_BUILD=1 pnpm build
HOME="$PWD/.local-data/test-home" TMPDIR="$PWD/.local-data/test-temp" OPENKINO_TEST_EVIDENCE=1 node_modules/.bin/vitest run tests/project-isolation/connection.test.js --reporter=verbose
node tests/project-isolation/desktop.mjs
node tests/project-isolation/desktop.mjs T08-oldClient T08-oldServer
node tests/e2e/single-desktop.mjs
```

For the two PR1 smoke records, run `node tests/project-isolation/desktop.mjs T07-none` and add `-t T08-stable` to the Vitest command. The standalone task observer test adds coverage without adding a v3 ID.

## Evidence and boundaries

The desktop runner emits one JSON record per completed case. The event array includes startup. `setupEnd` marks the start of the external query after B has durably committed. Compare window selection, app and window focus requests, grant changes, observed accesses and committed revisions. The host intercepts show and focus calls at the Electron boundary and keeps all windows hidden. The trace establishes focus requests, without testing the OS window manager. Each worker checks its profile before requesting the single-instance lock and verifies the MCP descriptor PID and loopback address. Only the model and external services are scripted. The host observes actual project storage, chat waits and grants in a disposable copy of the build.

A dormant binding can query its original project summary with `target_project` using the original `bindingId` and `projectId`. Omit navigation or pass `none`. The chat list, wait and pending-card tools return status fields while dormant. Task queries need explicit IDs. Receipts use the owner session including project and access level. No observer can write to an inactive project. Releasing, revoking or evicting a binding ends its pending queries. Check `list_projects.capabilities.targetProjectNavigation` before requesting explicit `show` or `focus`. Without that capability, require a unique matching window and send both IDs or pause.

## Project runtime checks

Run the 15 PR2 parameters and the extra lifecycle checks with the same isolated environment. The runtime suite uses esbuild to launch an independent Node reader in the test directory. Set OPENKINO_TEST_EVIDENCE to include observations and SHA-256 digests for synthetic fixtures.

```sh
mkdir -p .local-data/test-home .local-data/test-temp
HOME="$PWD/.local-data/test-home" TMPDIR="$PWD/.local-data/test-temp" OPENKINO_TEST_EVIDENCE=1 node_modules/.bin/vitest run tests/project-isolation/runtime.test.js --reporter=verbose
```

The two smoke cases can be selected with `-t 'R01-20|R04-during'`. For the window pins and writer references in the production Electron bundle, rebuild and rerun the desktop commands above.

Each store owns its registry. The runtime object identifies a particular loaded context. Its instance ID is stable across idle eviction and changes on delete/restore or restart. A lease holds resources until release. A writer must validate the target synchronously inside the existing transaction. The registry provides no approval or turn authority. The main process tracks real window and writer lifetimes. R03 exercises turn and approval holds directly at the registry boundary.

R05 compares a fixed manifest across the live runtime, a new runtime on the same store and an independent process. History means persisted task history via HistoryService. The undo stack remains process-local. R06 uses the existing editor path migration from fluxProjectPath to popProjectPath, plus an interrupted historical task without a provider ID or operation receipt. A byte-verified, independent .pre-pop file is retained outside the rotating .bak. The interruption child exits with code 86 immediately before primary rename. The parent must verify the checkpoint and original bytes, reopen the old project and separately restore a project from just the backup. A successful outer test exits 0.
