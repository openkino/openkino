# Desktop acceptance · A

Run on macOS arm64 from a clean checkout with the pinned desktop dependencies,
Electron and the repo's test FFmpeg already installed. No dev server is needed.
Use an otherwise idle machine for the paired p95 tests.

```sh
out=$(mktemp -d)
node scripts/acceptance/build.mjs "$out" base head
node scripts/acceptance/run.mjs "$out" base R01-Z10S R01-D10S R01-MASK R05-500R0H R05-500R1H R10-DRAFTDEL R10-STEER R10-FULL
node scripts/acceptance/run.mjs "$out" head
```

The historical control command should exit nonzero. Omitting case IDs runs all
53 cases in A. A filtered run is diagnostic only. Each invocation creates a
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
