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

## Turn authorization and approvals

The 61 PR3 rows in `pr3.json` exercise the installed production bundle through isolated Electron, the loopback MCP transports, project files and chat store. Run the build command above first. The model is scripted, and synthetic gateway requests stop inside the test process. Use a macOS desktop session. For the two native window tests the host forbids activation, disables focus and checks opacity before minimizing. The restore test also makes the window click-through and orders it with `showInactive` so AppKit can restore it. Recorded states include actual minimization, focus events and comparison to the original selection generation. Other show and focus requests remain intercepted at the OS boundary.

```sh
OPENKINO_TEST_EVIDENCE=1 node tests/project-isolation/turn-desktop.mjs T06-revoke-queued T09-post-price
OPENKINO_TEST_EVIDENCE=1 node tests/project-isolation/turn-desktop.mjs
OPENKINO_TEST_EVIDENCE=1 node tests/project-isolation/turn-desktop.mjs guards
HOME="$PWD/.local-data/test-home" TMPDIR="$PWD/.local-data/test-temp" node_modules/.bin/vitest run tests/project-isolation/turn-security.test.js --reporter=verbose
```

A group or case ID selects a subset, for example `T04 T16-reopen`. Evidence mode adds a cleanup record for each host PID. A forced exit fails the command. A resumed case starts a separate host on the same disposable profile. The old turn bearer is tested only against a verified new loopback endpoint. The eight additional desktop checks pause admission, adapter preparation, the final transport setup or an already accepted request. The six service checks use a scripted ACP session, an offline connector and the real chat and project stores.

The host fixes project instance, chat, turn and original window epoch. A 24-hour maximum lifetime is independent of panel activity. New turns receive fresh endpoints. Project tools can continue after navigation. An unclassified tool or a window operation waits for foreground review when the original epoch ends. A dormant edit client can answer an authorized pending card with its original binding, chat, card and turn IDs. Policy, actor, parameters and a fresh quote are checked before consumption and before the generation POST. After revocation only the existing task's status fields can be recorded by its worker. An ambiguous submission stays interrupted for reconciliation.

Turn start receipts are scoped to the project, client and request parameters. Reusing a request ID returns the original admission result even if the current turn status has changed. Query the chat for its current state. An interrupted claim without a confirmed result cannot launch a replacement. The restart test interrupts a real claim after sync and before chat creation.

The PR2 legacy migration uses a hard link for exclusive publication of the verified backup copy. A filesystem that cannot publish that backup must leave the primary unchanged.

## Concurrent edits and crash recovery

PR4 includes 22 desktop cases (T05 and W01–W04) and 12 persistence cases (D01–D04). Use the clean build and isolated directories above. The first two commands run the two smoke cases. The desktop runner also accepts group names or individual IDs.

```sh
OPENKINO_TEST_EVIDENCE=1 node tests/project-isolation/writes-desktop.mjs T05-agent12
HOME="$PWD/.local-data/test-home" TMPDIR="$PWD/.local-data/test-temp" OPENKINO_TEST_EVIDENCE=1 node_modules/.bin/vitest run tests/project-isolation/durable.test.js --reporter=verbose -t D02-response
OPENKINO_TEST_EVIDENCE=1 node tests/project-isolation/writes-desktop.mjs
HOME="$PWD/.local-data/test-home" TMPDIR="$PWD/.local-data/test-temp" OPENKINO_TEST_EVIDENCE=1 node_modules/.bin/vitest run tests/project-isolation/durable.test.js tests/project-isolation/write-queue.test.js --reporter=verbose
OPENKINO_TEST_EVIDENCE=1 node tests/project-isolation/draft-desktop.mjs
OPENKINO_TEST_EVIDENCE=1 node tests/project-isolation/timeline-desktop.mjs
OPENKINO_TEST_EVIDENCE=1 node tests/project-isolation/timeline-crash.mjs
```

T05-multi uses four fresh profiles to give each writer the first commit. The offline adapter returns a synthetic text result through the real generation service. Conflict records preserve the task's result. The draft test types into a sticky note, reopens it in a fresh Electron process and checks the published document and recovery copy separately. Project queues, multiple owners, late revocation and disk stalls have dedicated service checks.

The timeline runners require the isolated development build without a staged export browser. They disable the remote library and allow the main process to reach only its own Studio project API. The four desktop scenarios are `bound`, `first`, `read` and `none`. The last observes the original HTTP server closing and verifies refusal on the original loopback port. The crash runner stops its own Node writer with SIGKILL at three observed filesystem boundaries. It uses Studio's checked edit implementation in that writer, then launches two independent Electron and Studio hosts per boundary. The second restart checks a subsequent human edit. A missed boundary, teardown timeout or unexpected child exit fails the runner.

Name an explicit `editNodeId` to use the original project's saved timeline after switching tabs. Call `read_edit` first. Send its `rev` as `base` and a stable `operationId` to `apply_edit`. Use the same ID with `read_edit` to inspect the receipt. If the outcome is unknown, inspect the project before any further edits. Startup reconciles the staged file identity and content digest against the authoritative film. Ambiguous evidence remains pending. An interrupted card refresh can invalidate the old summary and cover until the next refresh. A shared film ID across projects blocks background editing until the alias is resolved.

## Background generation and download recovery

PR5 covers 28 integration and 12 process cases in `pr5.json`. The following commands run the two smoke cases and then all 40 cases with five additional recovery checks and 16 production client checks.

```sh
HOME="$PWD/.local-data/test-home" TMPDIR="$PWD/.local-data/test-temp" OPENKINO_TEST_EVIDENCE=1 node_modules/.bin/vitest run tests/project-isolation/jobs.test.js --reporter=verbose -t 'J05-race|T11-unknown'
HOME="$PWD/.local-data/test-home" TMPDIR="$PWD/.local-data/test-temp" OPENKINO_TEST_EVIDENCE=1 node_modules/.bin/vitest run tests/project-isolation/jobs.test.js --reporter=verbose
```

Each case starts a separate loopback server and an isolated Node host with fresh synthetic projects. The host uses the actual ProjectStore, ProjectTurn, canvas tools, generation service, media importer and history reader. The runner checks child exit status, reads the resulting project and asset files independently and compares them with the server ledger. A new host restarts from those files at each required boundary. An expected SIGKILL must include evidence of the checkpoint. A timeout fails the test.

The test transport supports lookup by the original operation key and remote cancellation. The production client checks use OpenkinoMediaClient with synthetic DNS and fetch responses routed to the test ledger. That client can poll a known request ID. It has no key lookup or remote cancellation interface. An ambiguous submission stays in `submit_unknown` and unconfirmed cancellation stays in `cancel_pending`. Neither permits automatic resubmission. The ledger counts input uploads, generation requests, acceptances, settlements and media chunks separately. A sealed request can already have an input upload even when the last permission or price check blocks generation.

New cloud tasks bind to the account and persisted project instance at admission. Only a proven unsent request can be claimed with fresh authorization. A stopped turn cannot continue a workflow on restart. Completed Agent results carry `agentDeliveryPending` for explicit follow-up. A changed, locked or revoked target can retain a result in history without changing the node. Restoring a deleted project creates a new instance. Older tasks without an account binding retain legacy recovery behavior. Resuming an already verified, staged file before its original publication requires a filesystem that supports hard links.

## Background timeline exports

PR6 includes nine desktop cases, one process crash and three integration cases in `pr6.json`. Build the desktop and Film first. The offline runners require the staged Node executable, macOS arm64, Homebrew FFmpeg and ffprobe, and a local installation of Chrome. Leave the packaged Film browser directory unstaged. The harness uses a disposable loopback-only Chrome profile in headless mode. It adjusts the offscreen content size for full Chrome's window insets and refuses to launch without a unique profile and mock keychain. Studio and the desktop use their regular render, media import and project publication paths.

```sh
OPENKINO_TEST_EVIDENCE=1 node tests/project-isolation/export-desktop.mjs T15-stay-published
OPENKINO_TEST_EVIDENCE=1 node tests/project-isolation/export-desktop.mjs
OPENKINO_TEST_EVIDENCE=1 node tests/project-isolation/export-process.mjs
OPENKINO_TEST_EVIDENCE=1 node tests/project-isolation/export-extra.mjs
OPENKINO_TEST_EVIDENCE=1 node tests/project-isolation/export-guards.mjs
OPENKINO_TEST_EVIDENCE=1 node tests/project-isolation/export-disconnect.mjs
OPENKINO_TEST_EVIDENCE=1 node tests/project-isolation/export-disconnect.mjs cleanupHeld
OPENKINO_TEST_EVIDENCE=1 node tests/project-isolation/studio-stop.mjs
OPENKINO_TEST_EVIDENCE=1 node tests/project-isolation/export-compat.mjs
OPENKINO_TEST_EVIDENCE=1 node tests/project-isolation/export-process.mjs settings
```

The desktop driver drops actual HTTP replies, uses a second project's identically named timeline and observes project selection, access and commits. Independent FFmpeg decoding checks every frame of each synthetic video. Compare `counts.requests` at the publication boundary with `counts.writes` from committed project changes and `counts.versions` from saved media lists. An interrupted publication can have two requests and a single write. E01 stops Studio, kills the writer at the durable artifact boundary, and uses a fresh desktop authorization in a new process. E02 changes the file between verification and import. One variant keeps the same size and remains decodable. The extra runners check legacy calls, another account, later manual edits and invalidation after confirmation. They intercept the native dialog and use real desktop IPC.

For a background export, give `export_edit` an explicit `editNodeId`, `base` from the saved timeline and a stable `operationId`. After a lost reply query `read_edit` with that ID as `exportId`. Keep using the original binding and arguments. A restart does not restore old turns or bindings. The trusted desktop may call `window.studio.videoEditor` with action `inspect_export` or `resume_export` and the original `projectId`, `nodeId`, `exportId` and `base`. A verified but unpublished artifact requires explicit user confirmation. A completed operation returns its original receipt even after a newer edit. Neither action starts a render. A missing, altered or conflicting artifact requires review. A crash before the durable artifact registration can leave a rendering record that also requires review. Snapshot inputs must be local files inside the film folder. HTML clips and style URLs can require copying and verifying their supporting tree.

### Recovering an unnumbered call

An older client can omit the operation ID. Each active binding has one implicit export per account, project instance, edit and timeline revision. Concurrent calls share that export. The application checks the frozen input digest and export settings before reusing it. A different option or an in-place media replacement requires review. To intentionally render another version of the same revision, supply a fresh explicit operation ID. A new revision gets a separate implicit export.

If the response disappears, call `read_edit` on the same binding before submitting anything else. For the current revision, `exportReceipt` gives the original `exportId` and status. Keep that ID to query an earlier revision explicitly. A `rendering` response means the task has been registered. Check back on the original operation. A disconnected caller can leave a validated video in `built` without publishing it. Repeat the same request on the active binding to publish after fresh permission, version and file checks. A `published` receipt identifies the existing result. Reconnecting cannot restore an expired binding.

The disconnect runner closes only the selected HTTP socket, once during rendering and once after the canvas write. It verifies the server observed the disconnect, reads the in-flight operation and retries concurrently. Additional cases corrupt the staged file, change the timeline or revoke the binding. With evidence enabled, the client, main process and isolated browser record request deadlines, render and receipt transitions, publication, socket closure and shutdown. The host must exit cleanly. A deadline failure fails the run.

The `cleanupHeld` case delays the signal from the render worker after the browser has closed. It disconnects a real client and checks the original receipt before concurrent numbered and unnumbered retries. The shutdown runner traces both standard pipes, process exit and close. It stops a warm Studio normally, then stops a separate Studio twice during a browser launch and checks that a new launch is denied.

## Task center, approvals and event delivery

PR7 exercises eight notification scenarios and four Task center actions in the production desktop bundle. Use the same isolated desktop prerequisites as PR6, including FFmpeg. The first command covers the cross-project sequence collision smoke case. The guard suite covers 13 authorization, subscription and job outcome checks. Three additional cases block a real approval transcript append, then let it complete, fail it or revoke access. The signal that releases the tool must follow persistence and a final authority check. Screenshots are optional and restricted to a directory under the local ignored `tmp/` tree.

```sh
OPENKINO_TEST_EVIDENCE=1 node tests/project-isolation/activity-desktop.mjs T17-collision
OPENKINO_TEST_EVIDENCE=1 OPENKINO_ACTIVITY_SCREENSHOTS=tmp/activity/screens node tests/project-isolation/activity-desktop.mjs
OPENKINO_TEST_EVIDENCE=1 OPENKINO_ACTIVITY_SCREENSHOTS=tmp/guards/screens node tests/project-isolation/activity-guards.mjs
OPENKINO_TEST_EVIDENCE=1 OPENKINO_ACTIVITY_SCREENSHOTS=tmp/answers/screens node tests/project-isolation/activity-guards.mjs writeOK writeFailure writeRevoke
HOME="$PWD/.local-data/test-home" TMPDIR="$PWD/.local-data/test-temp" node_modules/.bin/vitest run tests/project-isolation/turn-security.test.js tests/turn-webhook.test.ts tests/external-approvals.test.ts tests/canvas-web-browser.test.ts
```

Task center shows the latest turn for each chat in this desktop session and jobs bound to the current account and project instance. A renderer restart reconnects to the main process and reads current state. A new desktop process can recover persisted jobs. It does not restore a turn, approval authority or an external connection. A waiting form must be filled out in the original chat. Changing a delegate's access invalidates that delegate's reply. Removing the requesting turn's edit access cancels its outstanding edit approvals and records the reason in chat history. Read access and accepted jobs have their own lifetimes.

The offline host buffers actual invalidations, reorders or drops deliveries and records reads and actions separately. An event contains only a scope, an event ID and a local sequence. Opening the panel, reconnecting, manual refresh and periodic reconciliation while open obtain a fresh snapshot. External webhook delivery is independently optional. The scripted receiver, model and generation service transport stay offline. The desktop driver inspects the real renderer, native IPC, transcript and project files. It checks DOM focus, draft recovery files and requests to focus or switch windows. The host suppresses OS activation and all external notifications. Compare the approval decision, generation request, acceptance, terminal status and downloaded bytes separately. A remote acceptance can still lead to failure or an unconfirmed submission.

## Background write controls

Pause background writes in the desktop task center. This applies to all projects, including operations waiting for approval or publication. The switch keeps manual editing, authorized reads, receipt lookups and tracking of accepted requests available. A task may succeed with `writeConflict: BACKGROUND_PAUSED`. Its output stays in History and does not update a canvas node. Check the original receipt or task ID before making another request. A failed primary setting write leaves a separate pause marker. If both writes fail, the task center warns that the pause lasts only for the current session.

Resuming permits new authorizations. It never promotes existing turns or connections. Release an old external binding with `desktop_release` and request a fresh edit binding before starting new work. A dormant `track_progress` query with the original task ID returns the status, progress and any write conflict. The query does not activate a window.

After the isolated desktop build, run the following in the same offline test environment.

```sh
HOME="$PWD/.local-data/test-home" TMPDIR="$PWD/.local-data/test-temp" OPENKINO_TEST_EVIDENCE=1 node_modules/.bin/vitest run tests/project-isolation/{background-policy,jobs}.test.js --reporter=verbose
export OPENKINO_TEST_EVIDENCE=1 OPENKINO_ACTIVITY_SCREENSHOTS=tmp/policy/screens
node tests/project-isolation/pause-desktop.mjs
node tests/project-isolation/policy-boundaries.mjs
node tests/project-isolation/activity-guards.mjs writePolicy
node tests/project-isolation/export-guards.mjs policy
```

The job harness returns a single response to the production media client. Its loopback server sends two separately logged chunks for that response to make interruption deterministic. Compare the offsets, byte counts and hashes with the received response and the independently read asset.

## Native CI partitions

Pull requests and pushes to main run the existing full build, then check the host and run project isolation explicitly. The ordinary CI test step passes `"--exclude=tests/project-isolation/**"` to Vitest. Local `pnpm test` still includes these files. The separate service step requires all files in the inventory, the expected test counts, the named v3 cases and all five rounds of each T01 service probe. A skipped test, a failed check or a missing record fails the job. Update the inventory in `ci.mjs` with any new service tests.

| Host                                  | Service checks  | Native checks                                                             | Unpackaged Electron                           |
| ------------------------------------- | --------------- | ------------------------------------------------------------------------- | --------------------------------------------- |
| Ubuntu Linux x64                      | All eight files | Bundle syntax, native canvas and sharp, test FFmpeg and FFprobe           | Outside this job                              |
| Windows x64                           | All eight files | Same as Ubuntu                                                            | T01 a–d and queued, T18 rollback and reenable |
| Intel Mac x64 and Apple Silicon arm64 | All eight files | Same checks plus six Swift executables and the composition addon via lipo | Same as Windows                               |

The service partition covers T08, R01–R06, D01–D04, T10–T13, J01–J07, T01 a–d, write queues, turn revocation, approval persistence, pause and resume. The interruption tests require a matching child PID, a successful kill by the parent and a reported `SIGKILL` with no numeric exit code on all three platforms. A separate test rejects an unrelated checkpoint followed by an ordinary exit code of 1.

For example, use a clean Windows x64 checkout with the locked dependencies and Film prepared. The ordinary test step prepares the pinned test media. The desktop check stages a copy of the current Node executable in the ignored runtime directory. It refuses to overwrite a different runtime.

```sh
pnpm test "--exclude=tests/project-isolation/**"
pnpm run build
node tests/project-isolation/ci.mjs native win32 x64
node tests/project-isolation/ci.mjs services win32 x64
node --use-env-proxy node_modules/electron/install.js
node tests/project-isolation/ci.mjs desktop win32 x64
```

Use `darwin x64`, `darwin arm64` or `linux x64` on the matching native host. Omit the last two commands on Linux. The desktop check uses fresh private profiles and verifies the Electron binary, PID, architecture and clean exit on every launch. When Playwright launches through `cmd.exe` on Windows, Electron must be its direct child. The check matches the Electron PID to the MCP descriptor and verifies that both processes exit. It runs T01 a–d five times each, T01-queued once and both pause cases, including a restart. Window activation is intercepted. The model and provider are offline.

These checks do not exercise installers, packaged startup, real providers, OS focus, notifications or the full rendering and manual suites. The separate Apple Silicon packaging job remains in place. The Windows ZIP script uses macOS tools for cross-packaging. The Intel app needs media and agent-browser resources whose preparation scripts currently require arm64. Linux has no new distribution target.

## End-to-end recovery, load and output review

Use a disposable account with the offline desktop build and the same local media tools as the export cases. Keep the development server disabled. Each desktop checks its private profile before taking the single-instance lock. Services bind dynamically to loopback, and headless Chrome can reach only the launching Studio or render process's own listeners.

```sh
mkdir -p tmp
OPENKINO_TEST_EVIDENCE=1 node tests/project-isolation/orders-desktop.mjs
node tests/project-isolation/resources.mjs
OPENKINO_TEST_EVIDENCE=1 node tests/project-isolation/synthesis-desktop.mjs tmp/media-review
```

- S01 keeps a synthetic provider alive while its desktop exits at recorded checkpoints. The three source IDs are required in the same assembly request in both scenarios. With no third asset the editor must reject that input and leave the project unchanged.
- S02 exercises the production runtime and local text queue in disposable Node processes. The idle interval changes from 60 seconds to 50 milliseconds only in the test. After each batch, the test checks both the live store's registrations and weak references to retired objects. A scripted adapter holds the single compute slot until the competing project's manual edit reaches disk.
- S03 requires an unused output directory below `tmp/`. For each case, compare the six synthetic clips in `sources/` with `mapping.tsv`, `evidence.json` and the published MP4 files. Verify A1, A2, A3 at 360, 480, 600 Hz. The two-project case also publishes B1, B2, B3 at 720, 840, 960 Hz. Every segment lasts two seconds. The provider returns clips in order 3, 1, 2 while the canvas places them in reverse spatial order. Check the foreground project's selection and draft before, during and after publication. Automated decoding leaves manual review pending.

## Canvas insertion and result slots

Use the built desktop and the offline profiles described above. Each run owns its project directory, opens hidden windows and uses dynamically assigned loopback ports. No development server, logged-in session or model is needed.

```sh
node tests/project-isolation/canvas-placement.mjs
node tests/project-isolation/canvas-slots.mjs
```

The placement script checks saved positions against rendered card bounds. It covers double-click and context menu anchoring after a long pan, reversed creation order, toolbar and sticky notes, undo/redo, duplicate, transformed overlays, narrow editing areas at two heights, a modal, interrupted input, and explicit and implicit Agent placement. The idle case checks that navigation occurs only on request, the selected blank image rejects exactly one quote without creating a task, and jumping back restores the previous view. The narrow cases keep the saved anchor fixed and require zero translation at 722 px and exactly 13 px of upward translation at 629 px. The blocked-corners case tracks minimap movement as the prompt opens under dynamic corner constraints. The tall-selection case verifies that a duplicated group keeps its first title clickable before fitting the whole selection. Pass individual case names to run a subset.

The slots script seeds a synthetic terminal batch between desktop launches. It checks the failure ordinal, clears it through the real UI, reopens the project and reuses the space without losing either successful asset or the task history. It does not submit a generation request. The domain tests in `tests/canvas-slots.test.ts` cover the out-of-order transitions separately. `tests/node-placement.test.js` compares indexed and exhaustive placement on deterministic randomized boards.

On a prepared Mac or Windows runner, use `node tests/project-isolation/ci.mjs canvas darwin arm64` (substitute `darwin x64` or `win32 x64` as appropriate). This entry point checks the native architecture, the Electron version, all 20 placement cases and the four failure patterns (first, middle, last and all), including normal cleanup for all 32 launches. Set `OPENKINO_CANVAS_SCREENSHOTS=1` to save the synthetic canvas in `tmp/canvas-screens/`. Linux runs the shared placement and storage tests without launching Electron.

A hidden desktop cannot verify OS input methods or spoken feedback. In a disposable interactive session check keyboard insertion and undo, Chinese composition, screen reader announcements, reduced motion, and keyboard clear and jump back. Check the slot number, failure reason and restored focus with synthetic data. Keep these results separate from CI.
