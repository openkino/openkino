# Desktop acceptance · A + B

Run on macOS arm64 from a clean checkout with the pinned desktop dependencies,
Electron and the repo's test FFmpeg already installed. No dev server is needed.
Use an otherwise idle machine for the paired p95 tests.

```sh
out=$(mktemp -d)
node scripts/acceptance/build.mjs "$out" base head head-dev
node scripts/acceptance/run.mjs "$out" base R01-Z10S R01-D10S R01-MASK R05-500R0H R05-500R1H R10-DRAFTDEL R10-STEER R10-FULL
node scripts/acceptance/run.mjs "$out" head
```

The historical control command should exit nonzero. Omitting case IDs runs all
127 registered cases in A and B. A filtered run is diagnostic only. Each invocation creates a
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

The final line runs all 127 cases. Compare buildId and the exact artifact and
suite digests for every result with batch.json. Each B variant has its own
ui.json, host.json and captures. Refer to fault.json for negative copies.

The previous bundle pins bd4dc26. Expect R09-RACE to fail on that build.
Use a new output directory for each build. Each run below creates separate
profiles and evidence, including a fresh recheck on the candidate.

```sh
set -- R08-SAME R08-RENAME R09-REF R09-REPAIR R09-RACE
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
