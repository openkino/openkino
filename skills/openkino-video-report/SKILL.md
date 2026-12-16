---
name: openkino-video-report
description: Analyze a video in OpenKino and produce a mobile-first interactive standalone HTML webpage report (微表情与语气波动分析 / 爆款视频拉片拆解 / 画布作品审片展示) with synced video playback, interactive SVG fluctuation/energy curve, click-to-seek event cards, optional 9:16 vertical MP4 export via render_webpage_video, and confirm-gated webpage sharing via canvas_share_webpage. Use when the user drops in a video for analysis, micro-expression/tone fluctuation review, shot-by-shot breakdown, or wants a shareable video report webpage.
---

# OpenKino Video Report

Turn a canvas video into two coordinated deliverables from one verified analysis dataset:
1. **Interactive standalone webpage report** (`canvas_create_node` `kind:"html"`, publishable to `desktop.openkino.app` via `canvas_share_webpage`).
2. **Optional 9:16 vertical short video** (`1080×1920`, 30–60 s) rendered from the same analysis data via `render_webpage_video` + `apply_edit` + `export_edit` for social distribution (Xiaohongshu / Douyin / Reels).

Every timestamp, quote, visual observation, and audio metric in the report must come from actual tool outputs on the user's video. Never fabricate timestamps, quotes, facial details, or waveform data.

## 1. Identify the Scenario (One Pipeline, Three Modes)

Choose the scenario from the user's request (default to Scenario B when the user asks to "拆解 / 拉片 / 分析视频", Scenario A when they ask about "微表情 / 语气波动 / 测谎感 / 访谈反应", Scenario C when they want to "展示成品 / 审片 / 分享作品"):

- **Scenario A — Micro-expression & Vocal Tone Fluctuation Report (微表情与语气波动分析)**:
  - **Mandatory compliance & wording rules**:
    - Always render the fixed footer disclaimer verbatim:
      `AI 表情与语气波动分析 · 仅供娱乐参考，不构成事实判断`
    - **Strictly forbidden wording**: never write「说谎概率」「他在说谎」「撒谎指数」「测谎结果」「真假判断」or any factual accusation.
    - **Required neutral terminology**: use「语气与微表情偏移指数」「异常变化点」「停顿/语速变化」「眼神与微动作偏移」.
- **Scenario B — Viral Video / Ad / Short-Film Shot Breakdown (爆款拉片拆解)**:
  - Focus on hook timing, shot rhythm, shot sizes (远/全/中/近/特), camera moves, pacing shifts, BGM energy peaks, and speech/subtitle sync.
  - Highlight reusable creative takeaways ("为什么前 3 秒留住人", "节奏切换点").
- **Scenario C — OpenKino Canvas Showcase & Review Page (画布作品展示与审片)**:
  - Present the finished cut alongside key storyboard frames, version/take comparison, and production notes / prompts so collaborators or viewers can review from a phone link.

## 2. Default Local Analysis Pipeline (No External Video-LLM Dependency)

Do not assume GPT-6.3 Astra or any unintegrated external video-understanding API is available. Run OpenKino's local-first pipeline on the target video node:

1. **Confirm target & read node**: locate the video node with `canvas_get_context` / `canvas_query`, then read its metadata (`duration`, `assetId`, `version`) with `canvas_read_nodes`. If the user has not dropped a video in yet, ask them to drag or import the video onto the canvas.
2. **Timed transcript (`canvas_transcription`)**: start local Whisper transcription (`action:"start"`), poll (`action:"status"`) until complete, and read the timed text node (`canvas_read_nodes` `fields:["text"]`) for exact word/segment timestamps and spoken lines.
3. **Visual sweep (`canvas_video_overview` → `canvas_video_inspect`)**:
   - Call `canvas_video_overview` first to get the timestamped contact sheet across the clip.
   - For Scenario A/B, call `canvas_video_inspect` (`mode:"cuts"` for shot boundaries in Scenario B; `mode:"frames"` with `times` or `range` + `crop` on the speaker's face/hands in Scenario A) to verify concrete visual evidence at candidate inflection points.
4. **Audio loudness, pauses & rhythm (`canvas_run_steps`)**:
   - Run `analyze_audio` (via `canvas_run_steps`) on the video node (or extracted audio) to obtain RMS/energy curve, pauses, speech cadence, beats, and audio hits.
   - Never fake RMS values: sample the real `sections` / `rms` / `hits` data from the analysis JSON (`canvas_read_nodes` `contentPage`) to build the SVG fluctuation curve.
5. **Synthesize 4–8 Key Event Nodes**:
   - Distill **4 to 8** high-signal timestamped events (`ts` in exact seconds, e.g. `12.4`), each grounded in at least two concrete cues (speech line + facial/body cue, or cut + BGM hit + framing change).
   - Structure one clean `REPORT_DATA` JSON object at the top of the webpage `<script>` so both the interactive webpage and the 9:16 vertical export read from the same data schema:
     ```json
     {
       "scenario": "A | B | C",
       "title": "concise headline",
       "subtitle": "one-line summary (<= 80 chars)",
       "duration": 58.4,
       "metricLabel": "偏移指数 | 节奏能量 | 审片评分",
       "curve": [{ "t": 0, "v": 22 }, { "t": 4.2, "v": 78 }],
       "captions": [{ "start": 0.4, "end": 3.1, "text": "..." }],
       "events": [
         {
           "id": "ev-1",
           "ts": 12.4,
           "end": 15.8,
           "level": "high | medium | normal",
           "score": 86,
           "tag": "语气上扬 · 视线右移",
           "title": "短标题（<= 14 字）",
           "quote": "原话摘录",
           "evidence": "基于抽帧与音频数据的客观观察",
           "takeaway": "简短解读或可复用技巧"
         }
       ]
     }
     ```

## 3. Standalone Webpage Visual & Interactive Standard

Create the report with `canvas_create_node` (`kind:"html"`, `html: { source, assets: { video: videoAssetId, ...optionalFrameAssets } }`).
Include `<meta name="openkino-skill" content="openkino-video-report">` in `<head>` and a clear `<title>` so one-click「分享为网页」prefills the title and attaches the「做同款」deep link automatically.

### Anti-Slop Cinema Monitor Aesthetic
- **Palette**: deep charcoal canvas `#0B0D12`, elevated surface `#121620`, hairline border `rgba(255,255,255,0.08)`, primary ink `#F3F5F9`, secondary ink `#96A0B5`.
- **Restrained signal accents**: one crisp primary accent (`#38BDF8` cyan or `#22C55E` monitor green) + amber warning `#F59E0B` + crimson peak `#F43F5E`. Never use rainbow gradients, neon purple glow cards, generic glassmorphism bubbles, or emoji bullet lists.
- **Typography**: clean system sans (`-apple-system, BlinkMacSystemFont, "PingFang SC", "Noto Sans SC", sans-serif`) for reading + `ui-monospace, SFMono-Regular, Menlo, monospace` with `font-variant-numeric: tabular-nums` for every timecode (`00:12.4`), index score (`86`), and shot counter.
- **Strict self-contained CSP**: never load external fonts, CDNs, scripts, or images (`default-src 'none'` applies in both desktop cards and shared pages). All media uses `/assets/<alias>`, all icons and charts are inline SVG.
- **Mobile-first layout**: design first for `375px–430px` portrait phone screens with zero horizontal overflow (`box-sizing: border-box`, `overflow-x: hidden`). On desktop (`@media (min-width: 900px)`), center in a crisp `max-width: 520px` monitor column or switch cleanly to a sticky-video left + timeline-cards right dual-column (`max-width: 1080px`). Leave `padding-bottom: 84px` so the shared page's fixed「用 OpenKino 制作 · 做同款」footer never obscures content.

### Required Interactive Modules
1. **Sticky Top Video Monitor (`position: sticky; top: 0; z-index: 20`)**:
   - `<video id="player" src="/assets/video" playsinline webkit-playsinline controls preload="metadata"></video>` with clean dark matte framing and sensible max-height (`42vh` on mobile portrait so the curve and first card stay visible).
   - **Lightweight HUD capsule** overlaid inside the monitor frame (`pointer-events: none` so native controls stay unobstructed):
     - Current timecode (`00:00.0 / 00:58.4`, `tabular-nums`)
     - Realtime metric pill (live interpolated fluctuation index / current shot label, colour-coded by threshold)
     - Compact live caption bar synced to `video.currentTime` (1–2 lines max, clean semi-opaque `#0B0D12CC` strip)
2. **Interactive Full-Duration Inline SVG Waveform / Fluctuation Curve**:
   - Smooth `<path>` area + stroke derived from `REPORT_DATA.curve`, spanning `0..duration`.
   - Highlighted clickable marker dots for every key event node (colour-coded: amber for medium, crimson for high peak).
   - Live vertical playhead `<line>` + glow dot that moves smoothly on `timeupdate` (and `requestAnimationFrame` while playing).
   - Clicking anywhere on the SVG seeks proportionally; clicking any marker dot immediately calls `seekTo(ev.ts)` (`video.currentTime = ts; video.play().catch(() => {})`) and scrolls/highlights the matching event card.
3. **Key Event Cards List (4–8 Cards)**:
   - Compact, scannable cards with: timestamp badge (`00:12.4`), signal tag, index score bar, spoken quote, and concise evidence line.
   - Clicking any card immediately runs `video.currentTime = ts; video.play().catch(() => {})`.
   - Active card automatically highlights (`data-active="true"`) as the video plays through its `[ts, end]` window.
4. **Summary Strip & Scenario-Specific Section**:
   - Scenario A: top 3 peak shift summary + **mandatory fixed compliance bar** at the bottom:
     `AI 表情与语气波动分析 · 仅供娱乐参考，不构成事实判断`
   - Scenario B: pacing/shot-count metrics strip (avg shot length, hook window, energy peak) + reusable creative takeaways.
   - Scenario C: storyboard/frame strip bound via `/assets/<frameAlias>` + concise prompt/production notes.

### Inspect Before Finishing
Call `canvas_inspect_media` (`kind:"html"`, `viewport:{ width: 412, height: 892 }`) on the created webpage node (and optionally desktop `1200×630` to verify how the social cover will frame!) to check contrast, typography, SVG curve clarity, and zero clipping or console errors. Fix any visual flaw with `canvas_update_node` before handing it to the user.

## 4. Dual-Output Loop: 9:16 Vertical MP4 Export (`1080×1920`, 30–60 s)

> Permitted exception: `openkino-video-report`'s 9:16 real-time animated SVG telemetry/fluctuation HUD export is an explicitly allowed exception to the general rule against compositing video footage via `render_webpage_video`. Always pair the rendered silent HUD video with the original speech/audio track on the edit node's timeline via `apply_edit` before calling `export_edit`.

When the user wants a vertical short video for Xiaohongshu / Douyin / Reels (or proactively offer right after the report webpage is ready):
1. Select the strongest **30–60 s** highlight window (or full video if ≤ 60 s) from the same `REPORT_DATA`.
2. Create a companion animated webpage node (`canvas_create_node` `kind:"html"`) declaring:
   - `html.assets`: `{ video: videoAssetId }`
   - `html.animation`: `{ width: 1080, height: 1920, fps: 30, durationSeconds: <30..60> }`
   - `window.renderFrame(seconds)`: seeks `<video src="/assets/video" muted preload="auto">` to `startOffset + seconds` (awaiting `seeked` deterministically) and updates the realtime cinema HUD overlay:
     - Top title badge + live fluctuation/energy meter & animated SVG mini-curve with moving playhead
     - Active key-event alert pill when crossing an event timestamp
     - Bold high-contrast synced captions
     - Scenario A compliance watermark (`AI 表情与语气波动分析 · 仅供娱乐参考，不构成事实判断`)
     - Final 2.5 s closing CTA card（「完整互动报告 · 用 OpenKino 制作」）
3. Render and assemble with audio preserved:
   - Ensure an edit node exists (`list_edits` or `create_from_nodes` with the original video so original speech/audio track stays intact).
   - Call `render_webpage_video` on the animated 9:16 webpage node to produce the silent `1080×1920` MP4 in the edit media pool.
   - Place the rendered video clip onto the edit timeline via `apply_edit` synced to the original video's audio segment, then `export_edit` and visually verify key frames (opening, peak event alert, closing CTA) via `canvas_video_inspect`.

## 5. Confirm-Gated Public Sharing (`canvas_share_webpage`)

When the user asks to share/publish the report webpage:
1. Call `canvas_share_webpage` with:
   - `nodeId`: the interactive report webpage node ID
   - `title`: crisp share title (matches page `<title>`)
   - `description`: concise summary ≤ 200 chars (appears in X / Telegram / Slack / iMessage social preview card)
   - `skillId`: `"openkino-video-report"` (powers the「做同款 →」deep link on the shared page)
2. **Never bypass confirmation**: `canvas_share_webpage` always requires explicit user confirmation (`desktop_confirm` / approval dialog) stating that the webpage and its embedded video/images will be publicly uploaded to `desktop.openkino.app` and accessible to anyone with the link. If the user declines, stop immediately and do not retry.
3. Once confirmed and published, return the `https://desktop.openkino.app/s/...` link cleanly alongside the canvas node deep link.
