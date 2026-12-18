# Full desktop acceptance

### Launch isolation

The default on a workstation is to run only non-window checks. The full
entry point builds and seals the package without starting it. It records
desktop, canvas, GPU and packaged interactions as blocked and exits
nonzero. The same restriction applies to direct launches, fixture generation,
filtered replays and project isolation. R10 transport observations are retained
even where the renderer part cannot run. Do not count partial observations.
Use Node or happy-dom to test editor and action logic on a shared host.

A hidden BrowserWindow cannot prevent process startup from activating a Mac.
The native drivers require a dedicated disposable hosted workflow job matching
the current runner workspace, run and attempt. Generic CI flags and test
profile settings do not grant access. Do not emulate the workflow on a user
desktop. The launch guard prevents accidental starts. It gives no authority
to attest hardware or to merge. Hardware qualification still requires an
independent, isolated execution environment with the required display.
All native replay examples below assume such isolation.

Use a clean history including the performance baseline in cases-v1.json.
On macOS arm64 install the pinned Node, Electron, film and media dependencies
in a disposable environment. Use the supported local caches or prepare them
in advance. Keep external networking disabled during application tests.

```sh
pnpm install --frozen-lockfile
pnpm prepare:film
pnpm prepare:test-media
pnpm prepare:media
pnpm prepare:asr
pnpm prepare:node-runtime
pnpm prepare:agent-browser
pnpm prepare:image-upscale
node scripts/prepare/stage-film-browser.mjs
out=$(mktemp -d)
node scripts/acceptance/full.mjs "$out"
```

The full entry point records stages.json, ci logs, package, cert/build.json,
cert/head-<batch> and eligibility.json. It needs a clean checkout, a fresh
output on the same volume and enough time for serial desktop runs. It runs
every local suite even after a test failure. It reserves no dev server.
The default base is origin/main. For a queue or PR provide ACCEPTANCE_BASE
and ACCEPTANCE_HEAD as full commits, check out the actual landing candidate
and set ACCEPTANCE_BATCH to the run ID and attempt separated by a hyphen.
The R01 performance baseline stays fixed across rebases. The previous and
prior builds below are optional, historical debugging references available
only in checkouts retaining those objects. No promotion path uses them.

A local success reports development coverage only. The following read-only
verifier rehashes raw observations and must exit nonzero without the
independent raw data, device and rules needed for promotion.

```sh
node scripts/acceptance/audit.mjs "$out"/cert/head-*
```

## Isolated reproductions

For a fresh production replay use an unmodified package built from the same
commit. The debugging bridge launches only its own new executable in a temporary
profile with a random loopback inspector and a hidden window. It intercepts
external account, CLI and ACP transport boundaries and denies outbound calls.
It records actual renderer input, project files, IPC and adapter payloads.
The driver, fixture files and inspector client stay outside the application.
Never enable a test package flag or connect to an existing instance.
Each PACK run follows the same isolated profile through three cold starts.

```sh
export ACCEPTANCE_APP="$out/package/OpenKino-darwin-arm64/OpenKino.app"
scratch=$(mktemp -d)
node scripts/acceptance/build.mjs "$scratch" base head head-dev
node scripts/acceptance/run.mjs "$scratch" head X01-PACK X01-SWITCH X02-OK X02-WEAK R01-MASK R05-TAB R09-RACE
```

Omitting IDs runs all 239 registered cases on macOS arm64, including 11
negative controls. R01-MASK also generates R01-D10S on this host.
A filtered run is diagnostic only. Each invocation creates a
fresh batch and reports its directory. Inspect index.json, each case's
result.json, files.json and observed.json. Verify the SHA-256 of files.json and
each file it lists before review. Builds use git archive, never a running desktop
profile. Test windows load only synthetic local content. All ACP prompts go to
an in-process fake session. Real renderer queue interactions are tested separately
with simulated IPC and the same draft scenarios.

For GPU runs frames.bin concatenates raw DEFLATE streams of the green channel
of the composited panel. Read lengths and timestamps from frames.json. The
capturePage checkpoints are interleaved with beginFrameSubscription output.
points.json links layout, input and selection to frame numbers. pixels.json
contains the per-frame scores. tiles.json retains visible tile assignments,
scales, budgets and layer identities from the Chromium trace. The entire
Electron log is checked for tile budget errors. Pan intervals are measured
by requestAnimationFrame over a ten-second middle-button drag after warmup.
The paired baseline is allowed to exhibit the original pixel defect.

ink.json holds only binary fixed-ink masks, derived from visually reviewed
direct-open controls in Electron 44 on macOS. To recalibrate on a new reference
device, review DPR 1 idle, DPR 2 idle and DPR 2 first typing frames individually,
then run masks.mjs with those three paths in order. Inspect changes and rerun
the original regressions before approval. The suite never updates masks.

For the source-player regression, build the original title-bar fix (`prior`)
alongside the diagnostic reference and the candidate. This historical check
should reject the short players while accepting the 500px control.

```sh
out=$(mktemp -d)
node scripts/acceptance/build.mjs "$out" base prior head head-dev
node scripts/acceptance/run.mjs "$out" prior R05-150R1H R05-150R1S R05-220R1S R05-500R1H
node scripts/acceptance/run.mjs "$out" head R01-Z10S R05-150R1S R05-220R1S R10-STEER
```

Every transport case saves play and seek composites, full player crops and
subtitle strips. Compare clean/subtitles.json with clean/video.json and the
decoded band.png. The checker maps the 640×360 movie's centered contain
rectangle into the actual capture, probes the thumb above and below the
range element, and tests expected text and background pixels separately.
Each paused frame has a negative control with just one letter masked. The
preview and export checks reuse the same generated media.

Run `pnpm exec vitest run tests/video-playback.test.js` for deterministic clock
boundaries. Replay `node scripts/acceptance/run.mjs "$out" head R05-TAB R05-VID R05-500R1H R05-150R1S`
for the keyboard, preview, export, mouse and overlay controls. Playback traces
are in video.json (the paused row or the unsuccessful play attempt),
preview-playback.json and export/playback.json. The first trusted click records
the pre-action position and renderer clock. Each sample is timed at observation,
even when a timer or animation frame is late. Only an advancing frame on the
same player and source within the fixture deadline counts. The next trusted
activation must pause playback before seeking or navigating to the edit.

R05-TAB uses five separate windows. Clean and delayed (650 ms) must play,
pause and locate. Zero runs at rate 0, short pauses 95 ms after playing,
and timeout defers play by 2400 ms. These three must fail the same playback
check without navigating. The timeout window ends at the 2000 ms deadline
without waiting for the deferred play call. These nested controls change no
product code or registered case IDs.

A filtered R01-MASK replay automatically executes R01-D10S first in the same
new batch. Check batch.json (filter and resolved). Never copy a reference
or results across builds. A filtered run cannot sign off an entire stage.
Cold runs record input completion, state read and capture boundaries on each
point and a separate renderer-clock.json. Compare with frames.json to locate
gaps. Intervals without delivered pixels are not evidence of a good frame.

For A+B, use a fresh empty output directory on macOS and build all three
required artifacts together (include previous and previous-dev for a historical
B control). The dev bundles set the development flag for mock-provider checks in renderer and main. All cases
including desktop IPC variants run serially, using isolated local data and an
in-process ACP session. Text generation runs the archived GenerationService with a build-time offline replacement for the terminal CLI. The recorded prompt, task and terminal status must match the selected model. A blocked browser request or fetch fails the case. No system clipboard contents or original files are used.

```sh
out=$(mktemp -d)
node scripts/acceptance/build.mjs "$out" base previous previous-dev head head-dev
node scripts/acceptance/run.mjs "$out" previous R08-SAME R08-RENAME R09-REF R09-REPAIR R09-RACE
node scripts/acceptance/run.mjs "$out" head
```

The final line runs all 239 cases with ACCEPTANCE_APP set. Compare buildId and the exact artifact and
suite digests for every result with batch.json. Each B variant has its own
ui.json, host.json and captures. Refer to fault.json for negative copies.

The previous bundle pins 7070f4f, the last reviewed A and B build.
Use a new output directory for each build. Each run below creates separate
profiles and evidence, including a fresh recheck on the candidate.

```sh
set -- R04-R14A R04-PAN R06-D1650C R06-ORDER R06-SWITCH R07-NLF R07-NLU R07-RACE
node scripts/acceptance/run.mjs "$out" previous "$@"
node scripts/acceptance/run.mjs "$out" head "$@"
```

R09-RACE uses the service's optional canRead callback to revoke a node that
remains on the synthetic canvas. The desktop host normally grants access at
project scope. Check both revoked and after in node/ui.json, including refs,
agentView, the hover and trusted activation attempts. Compare nodeImage,
nodeCancel and nodeLate for thumbnails, replacement after cancellation and a
stale access reply followed by switching chats. Check host.json for the IPC
order and the delivery count relative to the seeded history. R08-RENAME covers
authorized mouse and keyboard activation.

Inspect *-detail.png against the full frame,
then ui.json for per-item glyph misses, contrast and control hit tests.
Visibility probes stay inside the specific message, editor, review dialog
or node composer. Long duplicate filenames, restricted nodes, generated
and user-provided labels, cancel/re-review and text-only controls use
independent variants. host.json includes actual delivery bytes as digests.

## Stage C replay

Use the five-bundle build above. The 88 new cases and their controls can
also be compared in isolation. The previous command should exit nonzero.
Only an unfiltered head run counts toward stage acceptance.

```sh
set -- $(node -p "require('./scripts/acceptance/cases-v1.json').cases.filter(x=>/^R0[467]-/.test(x.id)).map(x=>x.id).join(' ')")
node scripts/acceptance/run.mjs "$out" previous "$@"
node scripts/acceptance/run.mjs "$out" head "$@"
```

Each variant saves frames.json, actions.json, env.json and captures.
R04 maps an independent synthetic grid into world space. The clock driver
dispatches native input and advances queued animation callbacks. The real
variant samples native animation frames while the pointer is still. A test
build hook reads the committed selection, including virtualized nodes.
The fault suppresses animation after the box appears. Inspect the camera,
projected corners and selection on the held and release frames.

R06 and R07 share the actual local stores, preload event bridge and ACP
runtime with an offline session. host.json separates startTurn arguments
from the ACP payload, transport order and stored transcript. A file preview
is synthetic. Chat switches perform a fresh lookup on remount. The one-frame
fault unhides the old worked section, then restores its hidden state.
R07 calibrates the initial panel height, editor line height and history
spacing before input. The reader variant resolves the local approval through
the bridge to avoid scrolling to it. The following variant clicks the card.
The race driver repeats resize notifications during a trusted wheel gesture.
The negative reader control writes the bottom position during detached reading.

## Deployment and verification

Retain both workflows. Require every existing CI job plus the exact
openkino-full-acceptance workflow identity in an organization ruleset.
Host the required workflow and verifier in a protected revision approved
independently of the source branch. Pin dependencies and action revisions in
that deployment. Disallow bypass, direct pushes, stale approvals and landing
a different tree. Require fresh PR and merge queue runs even for documentation.
Require module-owner and independent test review of policy.mjs inputs,
including changes to workflow, assertions, thresholds, reference pixels and
coverage. Retain the previous images, diff and defect replays for any change.
The aggregate job normally uses the target base commit. Before the first
merge and for policy changes, prepare a separately reviewed commit on a
protected ref in the same repository. It must contain the verifier and the
exact approved policy inputs hashed by policy.mjs. Set the protected
OPENKINO_VERIFIER_SHA variable to its full commit ID and use that revision
for the independent collector too. Keep the actual base, head and candidate
in the signed run context. Never point the pin at a PR head or merge result.
Once the target base contains the approved policy, clear the pin.
Missing verifier, service, review or protection blocks promotion.
The hosted diagnostic jobs use disposable runners with read-only
checkout and no signing keys. Never run candidate code in a privileged job.

The protected scheduler runs the reviewed harness against the candidate in
fresh sandboxes with no repository credentials, shared result cache or
persistent host access. Run share-inputs.mjs on the pinned Mac first. Supply
its shared directory as ACCEPTANCE_MEDIA and ACCEPTANCE_MASK_REFERENCE to
the platform jobs. Require the same current batch and commit for every
platform. Use an exclusive locked-display arm64 machine with the approved
OS, fonts, Electron and default GPU budget. Verify the sealed products,
command exits and execution status outside the guest. Use registry.mjs to
expand the exact layer keys. Keep the complete run through review, at least
14 days for successes and 30 days for failures. Any retry starts a fresh
all-platform batch. Preserve the failed evidence.

On an independent verifier read immutable outputs using collect.mjs. Pass a
platform-to-directory map and trusted scheduler observations to collect.
Context binds repo, baseRef, baseSha, headSha, candidateSha, treeSha and
batchId. Require an independent reviewedPolicy digest, hardware record and
per-layer executions with product, retry, mode, hardware and status. Read
live rules including current queue identity, required check source, all
existing CI results, hostedStatus, no bypass and exact candidate-to-landing
mapping. Treat absent facts as failure. The controller validates the raw
files and calls the same decide function exercised by X02. Never accept a
verdict or protection assertion from a candidate artifact.

Only the external controller may sign a successful returned claim. Expose
the exact bytes as base64 payload and the Ed25519 signature as base64
signature from GET /v1/runs/{owner}/{repo}/{batchId}/{candidateSha}.
Configure OPENKINO_CONTROL_ORIGIN as a protected HTTPS origin and
OPENKINO_CONTROL_PUBLIC_KEY as its base64 PEM public key. The required
verifier checks freshness, signature, exact inventory, suite and artifact
digests, protection facts, source and live target. It remains red on
unavailable infrastructure. Before enabling merges run a deliberately
incomplete candidate and a complete one on a temporary protected branch.
Confirm the former cannot land and the latter is authorized only for the
verified tree. Reorder the queue or move the base to invalidate prior results.

### Replaying the 2x text calibration

Use the capture host, including when a different OS replays the shared
frames. The first frame records OS, CPU, system build and Electron version.
The macOS arm64 25G342 / Electron 44.3.0 capture uses a separate frozen
header and body mask at 2x. Other captures retain the original calibration.
Both use the same 1-pixel tolerance, 5% area and 10% line limits, button
masks, side borders and negative controls. Never select a profile by its
score or derive a mask from the current run.

The additional mask comes from the visually inspected synthetic direct-open
R01-D10S first frame in Actions run 50344065691, artifact 17248332729.
The uncompressed 770 × 1898 green channel has SHA-256
`3f342b16cedddb1b771843bc821d62d162e5b8df92724b83d04473cc5939b55d`.
Apply only the body and header predicates in masks.mjs at 2x to that frame
(65,940 and 4,392 foreground pixels), then deflate the binary plane at level
9 and encode as base64. Review the source, compare the earlier calibration,
and replay half-line, missing-band, empty composer and caret controls before
approving any changes. Keep the reference policy pinned independently.

The arm64 reference Mac must use accelerated compositing and rasterization.
For interaction tests on secondary x64 hosts, phase C also recognizes the
explicit software compositor and software rasterizer pair and records the
mode. It checks the scheduled viewport, pixel ratio and renderer and network
errors in either mode. This cannot satisfy a GPU registration or attest
hardware. The original frame stream remains mandatory. Turn transitions are
sampled at DOM changes as well so a short queue state between two compositor
frames can be distinguished from a missing transition.
