# OpenKino Film upgrade — 2026-12-12

## 实施前框架与验收点

第一轮接入 #624、#626、#637。第二轮按审查要求扩大格式、Windows 和字幕覆盖。保留 OpenKino 交互，在现有工程导出菜单加入 OpenTimelineIO。沿用 MIT 授权和 Windows LGPL FFmpeg，不接 #630 的 GPL 发行方式。

| 层 | 唯一数据源、谁读谁写 | 本层验收 |
| --- | --- | --- |
| 存储 | 节点 film.html、素材引用及 .film 状态由现有宿主/Studio管理；画布项目仍由宿主 ProjectStore 管理 | 在临时数据副本导入、保存与重开；不迁移格式 |
| 数据模型/修改接口 | Studio ops 及现有共享验证命令；GUI/Agent 都经既有 edit 接口修改 film.html | 真实音源的边界裁切、拼接、嵌套音频；M4A封面 NLE 分类 |
| 运行时 | 现有 48 kHz 混音、ffmpeg 与现有原子文件工具；使用取消信号发布产物 | 先跑下层回归，再跑 film 套件；取消后无半成品且可重导；H.264/AAC ffprobe 与完整解码 |
| UI/Agent | 现有 FilmEditorView 与 read_edit/apply_edit/export_edit；宿主独占画布回写 | macOS 开发/生产构建入口→导入→编辑→导出；异常取消→重导；关键步骤截图、回读 |

# OpenFilm upstream audit — 2026-12-12

## Scope and evidence

OpenKino checkout `feat/night-film-20261212`; read-only audit. `packages/film/UPSTREAM.md` records upstream `6948906` and explicitly preserves edit/color only, reduced shell, OpenKino branding and visual tokens. Actual tree evidence: upstream `69489069aefb547e6bc9f8fd6a750f66aedd14a8:packages/openfilm/src/timeline.mjs`, `studio/server/derived.mjs`, `studio/server/nle.mjs`, and `studio/ui/src/lib/timeline-edit.ts` are byte-identical to this checkout; `src/host.mjs` and package.json differ. Thus baseline is strongly evidenced, but current copy is locally adapted, not an intact upstream tree. The initial OpenKino commit is `f1e087e`; PopShot separately identifies its import as `f93530ffa` from the same baseline. MIT license retained.

Remote verified via `git ls-remote` and read-only upstream clone: [main 0055095](https://github.com/openfilm/openfilm/commit/0055095baa10c9492d688dceb0f36aeb285e0b1d), [latest release v0.5.5](https://github.com/openfilm/openfilm/releases/tag/v0.5.5) = `bdc315ad735027393164dd473439387202317dab` (GitHub latest API published 2026-12-08). Git `rev-list`: 59 commits baseline..main, 38 baseline..v0.5.5; the sets overlap in 36 commits, with 23 main-only and two release-only commits; their union has 61 commits. The two histories diverge even though the release aggregate carries content also represented on main. [Full compare main](https://github.com/openfilm/openfilm/compare/6948906...0055095baa10c9492d688dceb0f36aeb285e0b1d), [release compare](https://github.com/openfilm/openfilm/compare/6948906...v0.5.5). Main was verified against remote at audit time, not a guarantee of future head.

## Decision boundary

Adopt means targeted behavioral backport, not whole-commit cherry-pick. In later upstream history Film moved from `packages/openfilm` into `plugins/film`; OpenKino kept baseline layout in `packages/film`. Defer means plausible value needs fixture, compatibility or product scope validation. Reject means no direct fit now, not a claim that upstream change is bad. In particular release aggregate commits contain additional diffs and cannot be treated as mere version bumps; do not bulk merge.

Preserve authoritative canvas/project storage and validated human/Agent command path: editor reads/writes edit-node `film.html`, media references and captions; desktop host owns storage, assets, runtime and canvas writeback. Do not import upstream desktop/project/canvas shells, plugin catalog or theme. Test film layer first, then host reopen/canvas writeback and human/Agent commands. No packaged or Windows acceptance is implied by this audit.

Reference PopShot `main..fix/openfilm-model-chain-20261212`: `283be6cde` adapts #624/#626/#637 into the old layout, including its own tests; `c1bc1e151`, `5efb70607`, `56167d275` additionally cover encoder readiness/H.264 quality/HEVC alpha capability. They are a reference, not evidence of OpenKino compatibility or upstream commits. Existing OpenKino lacks imported upstream Film tests; restore only relevant tests with actual dependencies. #637's upstream retry is for external OS file locking, not a general internal error fallback; match explicit project policy and the real Windows boundary.

## Exhaustive commit assessment

Every commit in the union of baseline..main and baseline..v0.5.5 is listed once; release column marks membership in baseline..v0.5.5. Recommendations are scoped to this upgrade, and title plus reason is an assessment, not runtime acceptance.

Compatibility cost categories, assessed per change by touched paths (combined where applicable): **media** = test rendered output and `film.html` round trip; canvas writeback, host storage and Agent edit commands must remain unchanged; **editor** = validate `film.html` persistence, canvas writeback and shared human/Agent edits while preserving OpenKino UI and host storage; **host** = upstream host/project storage is incompatible by default, so validate canvas and `film.html` ownership and Agent commands before any adaptation; **provider** = validate host-owned provider/auth and Agent command contract, with `film.html` and canvas unchanged; **maintenance** = no intended user-data change, confirm canvas, `film.html`, host storage and Agent commands remain unchanged. These are integration costs, not evidence of a failure.

| Commit | In v0.5.5 | Change / user benefit | Compatibility cost | Decision and reason |
| --- | --- | --- | --- | --- |
| [71d0351e](https://github.com/openfilm/openfilm/commit/71d0351e319584f4e08dc219d4a094d97fc86799) | yes | Providers: Google runs a Gemini Omni clip in the background: asked after until done, cancelled when stopped, deleted once finished (#306) | provider | **延后** — Provider Gemini polling/cancel lifecycle is separate BYOK integration; inspect current provider before changing. |
| [1bd67d23](https://github.com/openfilm/openfilm/commit/1bd67d23b32511b35680f7ae93c2054ceef89ee6) | yes | Film: a clip placed with a width but no height exports as it is shown (#517) | media | **接入** — a2a6c14。仅指定宽度的素材按原始比例导出。宿主探测、时间线和 NLE 共同采用素材尺寸，竖屏中的横图通过 CapCut 草稿几何回归。 |
| [f27d12f3](https://github.com/openfilm/openfilm/commit/f27d12f3084807624bd9afbc277dd204e9fde540) | yes | look: a media sheet must stop inside the video track, not the container (#523) | media | **接入** — bd132e0。媒体联系表的采样终点限制在视频轨内，长音轨不再让末格取空。仅改 look，短视频加长音轨回归通过。 |
| [0a76889e](https://github.com/openfilm/openfilm/commit/0a76889e6d39dc243ddad661cbea7e3d25c3fb1f) | yes | Studio: footage linked into My library on Windows without Developer Mode comes in as a file, not EPERM (#532) | maintenance | **接入** — cbb4061、2c4d24b。Windows 拒绝链接时，项目保留引用机制，素材库文件和目录通过已有临时路径完成复制再发布。真实 MP4、模拟 EPERM 回归通过。 |
| [45594a56](https://github.com/openfilm/openfilm/commit/45594a56253b3c28ac6c91302fb5d2db17a1208f) | yes | Studio: two labels that showed their lookup path say their words (#529) | editor | **不接** — Project and recycle-bin labels belong to removed upstream shell, not OpenKino editor. |
| [e36b9d06](https://github.com/openfilm/openfilm/commit/e36b9d061973dcb917d2e2cb72bcd46a5372a33b) | yes | Studio: speech is transcribed by Alibaba Cloud Model Studio's Qwen Audio, with word timings (#531) | editor, provider | **延后** — Adds external Qwen transcription/provider contract; product/provider choice and remote calls outside this repair. |
| [137ab13d](https://github.com/openfilm/openfilm/commit/137ab13d4bcee77600e2386fdd77e3d030745fa8) | yes | Studio: a voice-over is spoken by a model that has its voice (#536) | maintenance | **延后** — Voice/model mapping changes generation provider contract; requires integration and model validation. |
| [c386aeb7](https://github.com/openfilm/openfilm/commit/c386aeb789f32e065f988eeb47fb7615cee07619) | yes | Desktop: a conversation whose only turn was undone goes on with the agent and model picked last (#542) | host | **不接** — Upstream desktop chat session state has separate OpenKino agent ownership. |
| [c78f6b00](https://github.com/openfilm/openfilm/commit/c78f6b00a8d39e6cf8ae91fae832d6853c1e23af) | yes | OpenFilm 0.5.0 (#547) | media, editor, host, provider | **延后** — Release aggregate contains many code changes, not a version-only commit; inspect changes individually before any migration. |
| [da554f09](https://github.com/openfilm/openfilm/commit/da554f0958bf5fb66f006af530be02cf3a6bd0ec) | yes | OpenFilm 0.5.2 (#554) | media, editor, host, provider | **延后** — Release aggregate contains broad desktop, Studio and runtime changes; bulk copy risks host integration and UI. |
| [312d4b46](https://github.com/openfilm/openfilm/commit/312d4b46252fd8bea46da84dd7a6b1fda2aee06a) | yes | Cut: the inspector button follows the inspector in a narrow layout (#563) | editor | **延后** — Inspector visibility is UI behavior in later Cut plugin; validate applicable OpenKino layout first. |
| [4c961f0a](https://github.com/openfilm/openfilm/commit/4c961f0aeb39274a4fff85048e8ca99a36d853b9) | yes | Cut: a layout box picked in Layers stays selected after it is aligned (#561) | editor | **延后** — Layer alignment selection changes stage UI; verify current version and preservation of OpenKino editing behavior. |
| [5fcaf262](https://github.com/openfilm/openfilm/commit/5fcaf26284d65351150e6111ec5ce56455685e62) | yes | Subtitles: Portuguese and Spanish titles (Sra., Dra., Profa.) do not end a sentence (#555) | media | **接入** — 74f1732。葡语和西语称谓与人名保持在同一句，断句测试覆盖 Sra.、Dra.、Profa.、Srta.，不改字幕存储。 |
| [d424cb4e](https://github.com/openfilm/openfilm/commit/d424cb4e74f37d33a920176e2c376ea8d041f8f3) | yes | Subtitles: a short Portuguese line keeps its "um" (#553) | media | **接入** — f7d8093。葡语短句保留 um，英语语气词规则保持。使用 M4A、VTT 和 filmCaptions 验证。 |
| [cb5a4e47](https://github.com/openfilm/openfilm/commit/cb5a4e47a769df0309c5391ecb855885dbd505dd) | yes | OpenFilm 0.5.3 (#567) | media, editor, host, provider | **延后** — Release aggregate mixes desktop and film changes; assess individual diffs before migration. |
| [a097e440](https://github.com/openfilm/openfilm/commit/a097e440f3c1b34f89f63887a2bdb095526eca80) | yes | Remove #553's changeset, which 0.5.3 already consumed (#568) | maintenance | **不接** — Release bookkeeping only; no runtime improvement. |
| [c987f0c4](https://github.com/openfilm/openfilm/commit/c987f0c483a9e7145e2dc8b24e9e399bfa014977) | yes | Services: Alibaba makes music and sound effects with Qwen Audio 3.1 TTS Next (#564) | provider | **延后** — New Alibaba music/sound provider requires external service and product integration. |
| [817fef6e](https://github.com/openfilm/openfilm/commit/817fef6e2d487cc580645c2fba8908980e09bcc2) | yes | Subtitles: word highlight prints the line as it reads, without its fillers (#573) | media | **延后** — Caption word highlighting and filler handling affects text rendering and film.html output; needs dedicated caption fixtures. |
| [4a7f9e38](https://github.com/openfilm/openfilm/commit/4a7f9e38af11319a24b007626926646cf0e4a109) | yes | Changeset: #564 is a patch (next release 0.5.4) (#588) | provider | **不接** — Changeset bookkeeping only. |
| [ee01518a](https://github.com/openfilm/openfilm/commit/ee01518a1147ecfeb74b2da83b3e92a0953c44ad) | yes | Desktop: a project deleted on the projects page leaves the projects in front (#576) | host | **不接** — Upstream project window lifecycle is replaced by OpenKino host. |
| [06a4244a](https://github.com/openfilm/openfilm/commit/06a4244a23d0c13a4e343feddd9a382543a3319b) | yes | Desktop: keep unknown update outcomes distinct from failures (#586) | editor, host | **延后** — Upstream agent update status/UI differs from OpenKino runtime; independently evaluate if affected. |
| [fdf2168b](https://github.com/openfilm/openfilm/commit/fdf2168bd706330afb56b334ff5f9c96092ede43) | yes | CLI: Wait for Windows plugins to finish cancellation cleanup (#577) | maintenance | **不接** — 无宿主调用。只有独立 CLI 的 bin/openfilm.mjs:152 调用 runPluginCommand。apps/desktop/main/editor/film-studio-process.mjs:36–37 直接导入 Studio 和 host。桌面取消不会进入此 CLI，改动不能改善该路径。 |
| [26f6bf6d](https://github.com/openfilm/openfilm/commit/26f6bf6db96360c3d4a78035b0fd6e33db14c2c7) | yes | Desktop: a project renamed on the projects page takes its new name in the sidebar (#572) | editor, host | **不接** — Upstream project sidebar and library are removed; host owns project naming. |
| [ecce0d37](https://github.com/openfilm/openfilm/commit/ecce0d37a3ee5372d5c77daae6383ecc94b81258) | yes | Desktop: add Linux .deb and AppImage packaging and runtime fixes (#583) | host | **延后** — Linux packaging includes broad upstream desktop assumptions; separate platform support decision. |
| [399d97d9](https://github.com/openfilm/openfilm/commit/399d97d90f4a13e1eee42f1a86585e3445cdd37f) | yes | Studio: Keep Projects open after deleting the current film (#579) | editor, host | **不接** — Upstream project navigation/deletion shell conflicts with host-owned project UI. |
| [967c9210](https://github.com/openfilm/openfilm/commit/967c92103e01aca80560b5daac5f53f366817d5d) | yes | Plugins: check own properties in JSON Schema and manifest validation (#591) | maintenance | **延后** — JSON schema own-property safety could apply to plugin validation; verify active OpenKino plugin path and existing dependencies. |
| [3512d4b7](https://github.com/openfilm/openfilm/commit/3512d4b777c573d98bbcad6ec8acc5f4b05781af) | yes | CI: make the flaky Studio browser tests reliable (#593) | media, editor, host | **延后** — Test reliability plus watch changes should be assessed against OpenKino tests and runtime, not blindly imported. |
| [63f83e35](https://github.com/openfilm/openfilm/commit/63f83e355d641843ac19b7228e8f0fd97da9b226) | yes | Subtitles: guard out-of-range numeric entities and prototype lookups in WebVTT (#592) | media | **接入** — fb98c23。WebVTT 的越界实体与原型属性名按文本保留，合法数字实体仍解码。覆盖正文和语音注释，沿用现有字幕解析器。 |
| [57e05b73](https://github.com/openfilm/openfilm/commit/57e05b73e84dad2c876d241316aa6516ca30e1fc) | yes | Cut: Keep timeline tabs visible without a main film (#596) | media, editor | **延后** — Multi-timeline behavior changes server storage and display; validate host writeback, reopen, and Agent edits. |
| [c1288b01](https://github.com/openfilm/openfilm/commit/c1288b0197762eaec4f44e9021b7c6dd00774132) | yes | Cut: Scroll timeline tabs with the mouse wheel (#595) | media, editor | **延后** — Timeline tab wheel interaction requires compatible multi-timeline UI and persistence. |
| [8f30dc17](https://github.com/openfilm/openfilm/commit/8f30dc1749506e86658bcdbfe747835afa28aec4) | yes | fix(film): avoid Windows EPERM on .pages-* cleanup and await compose workers on browser disconnect (#598) | media | **接入** — 42b8d23、d8ed935。浏览器断开时中止页面等待并等渲染任务退出，既有 sweep 识别退出进程的 .pages-*。实测断开和存活目录保留。本版没有上游 compose.mjs 或生成该目录的独立进程，未引入其吞错分支。 |
| [260775e8](https://github.com/openfilm/openfilm/commit/260775e819d7524d149c32d199306bac40c5ce72) | yes | Support for exporting the project in OpenTimelineIO format (#578) | media, editor | **接入** — 068cd09。在现有导出菜单复用 planNleTimeline，写入 OTIO、媒体与标记。无新增工程存储，官方解析器回读轨道、裁切范围和路径。 |
| [f4ac2cdb](https://github.com/openfilm/openfilm/commit/f4ac2cdbd20175f4d0dbf037e865bee94c50a9f7) | yes | fix(encoders): add process-wide NVENC session limit across exports and compose workers (#599) | media | **延后** — NVENC session limiting spans encoder and compose workers; requires Windows NVIDIA hardware concurrency tests. |
| [f7b10982](https://github.com/openfilm/openfilm/commit/f7b10982472fb568bd32a3eb0ca84fa6b9f6236c) | yes | feat(film): support AV1 and VP9 footage in browser-color compose (#597) | media | **已有路径验证** — 0ac036f。现有浏览器可渲染 AV1/VP9，实测调色像素与完整解码。上游 browser-color.mjs 依赖本版没有的 compose 管线，未移植该优化，不宣称加速。 |
| [17a80348](https://github.com/openfilm/openfilm/commit/17a80348e26043dfa15042667ab783832547d4c8) | yes | fix(deps): patched cross-spawn, ws, minimatch and tar; Cut's viewer tests wait for the shown film (#600) | media, editor | **接入** — 93f8ac6。只更新根锁文件中确实受影响的 cross-spawn、ws、minimatch。两份锁文件无 tar。上游 Cut 测试与本版目录不同，未改测试等待逻辑。 |
| [c856eb85](https://github.com/openfilm/openfilm/commit/c856eb855f1bf31e8184e32a2bbcd857985f645a) | yes | OpenFilm 0.5.4 (#604) | media, editor, host, provider | **延后** — Release aggregate mixes many changes; no wholesale replacement of OpenKino shell. |
| [e72445b1](https://github.com/openfilm/openfilm/commit/e72445b1b3c40920ad1632b9f83cbd62f943bd8b) | no | OpenFilm 0.5.5 (#610) | media, editor, host, provider | **延后** — Release aggregate mixes many changes; review underlying individual paths before adoption. |
| [b1366c56](https://github.com/openfilm/openfilm/commit/b1366c56d53a08644d9db8cf441cbe6f27ebf322) | no | Studio: keep Git import progress available in non-English locales (#611) | maintenance | **延后** — Git import progress is only useful if OpenKino exposes upstream import; inspect host workflow. |
| [f8d5df3e](https://github.com/openfilm/openfilm/commit/f8d5df3e37426843264981bc91ce8a0df4581ff4) | no | Desktop: the docked sidebar keeps its width when the app starts with no project open (#609) (#618) | editor | **不接** — Upstream desktop-home sidebar width is not OpenKino host layout. |
| [920792e4](https://github.com/openfilm/openfilm/commit/920792e464dce4e2da99e6521c983c848d167b11) | no | Render: a transparent WebM whose alpha tag reads ALPHA_MODE keeps its alpha (#603) (#619) | media | **接入** — 3e98416。按大小写无关的方式读 alpha_mode，覆盖探测、look、NLE。重封装大写标签和透明 ProRes 实测保留透明与不透明像素。 |
| [a2750840](https://github.com/openfilm/openfilm/commit/a2750840dd754776931351e1142981b3d179daeb) | no | Canvas: "Make all" leaves what is made and unchanged (#620) | host | **不接** — Upstream canvas implementation is distinct from OpenKino canvas source of truth. |
| [e568ceb5](https://github.com/openfilm/openfilm/commit/e568ceb53ad5e11b07b169df14173f25bba5797a) | no | Canvas: a long text is kept whole (#621) | host | **不接** — Upstream canvas storage differs from OpenKino validated canvas commands. |
| [91b5df0f](https://github.com/openfilm/openfilm/commit/91b5df0f5d9719571de0d4f08c10645173517f4a) | no | Desktop: on Windows an agent's Git Bash finds the app's own openfilm (#623) | host | **延后** — Windows Git Bash CLI discovery depends on OpenKino agent packaging, not upstream desktop path. |
| [86958e1d](https://github.com/openfilm/openfilm/commit/86958e1d957bc458c99f9f68dfcd93e3f3178d1e) | no | Render: a range that starts where a sound ends is mixed, without a piece of that sound left by rounding (#624) | low: media | **接入** — Range edge audio sample rounding causes audible residual; backport mapped film paths and test adjacent/nested ranges. |
| [9c4c19af](https://github.com/openfilm/openfilm/commit/9c4c19afcd7218fe75c805122c0cd1059a6c57ad) | no | Export: a song with its cover picture in it is a sound in an editor's project, not a video (#626) | low: media | **接入** — Attached cover art misclassifies audio in NLE exports; backport stream disposition handling and audio fixture. |
| [b2ae432f](https://github.com/openfilm/openfilm/commit/b2ae432f8888512a2e1104fddd000bc577357095) | no | Actions: a long answer of one run apart keeps its text (#627) | provider | **延后** — Actions response parsing may affect CLI only; confirm OpenKino Agent command path and long response fixture. |
| [0d3afa8f](https://github.com/openfilm/openfilm/commit/0d3afa8f19ccdc4c0c0b6f000d1ae8604a0659f2) | no | Studio: handle openfilm:// deep links and host commands on DesktopHome (#629) | editor | **不接** — Upstream DesktopHome deep links and host commands conflict with OpenKino host navigation. |
| [9ecce452](https://github.com/openfilm/openfilm/commit/9ecce452089dadafc57712d1c537884cd9ee30e9) | no | Desktop: fix Linux workbench window layout, taskbar urgency, and deep-link matching (#631) | host | **不接** — Linux upstream desktop window/deep links have no direct OpenKino implementation mapping. |
| [f511233b](https://github.com/openfilm/openfilm/commit/f511233bc4c900a6637ffa29de91f430a5e788b4) | no | Desktop: add Linux terminal launcher for agent sign-in, install, and update (#632) | host | **延后** — Linux terminal agent auth launcher belongs to separate host integration and platform validation. |
| [a1a838eb](https://github.com/openfilm/openfilm/commit/a1a838eb8def1b6d9294c6b03e0bfa76a4b36d4d) | no | Actions: a switch written before a word is on, and the word stays the command's (#625) | provider | **延后** — Actions CLI option parsing may matter if used by Agents; reproduce with current command interface. |
| [000a018e](https://github.com/openfilm/openfilm/commit/000a018eabf4bdee9010cd25236f681afe54dc6a) | no | Bump katex from 0.16.47 to 0.18.10 (#605) | maintenance | **延后** — KaTeX upgrade should follow actual local version and lockfile security audit, not upstream blind bump. |
| [b1f9a6ce](https://github.com/openfilm/openfilm/commit/b1f9a6ce31c125585461c4a0062121caf1551d06) | no | Studio: on Windows a project can be deleted right after a chat in it (#622) | host | **延后** — Windows project deletion after chat spans upstream agent/session and storage; assess OpenKino host lifecycle independently. |
| [c360e3bc](https://github.com/openfilm/openfilm/commit/c360e3bc51ef1a486bf97f22c66a85cd6a7ba52d) | no | CI: the nightly agent check builds Studio with room, and two Cut tests wait as long as the others (#639) | media, editor | **不接** — Upstream CI sizing/test timeout, not shipped Film behavior. |
| [113ad3f9](https://github.com/openfilm/openfilm/commit/113ad3f96b2ac08d20e0d385c4432f8a80299851) | no | fix(studio): stream ffprobe packet output in keyTimes (#640) | media | **延后** — Streaming ffprobe packets benefits long recordings; validate derived cache, cancellation and long-file memory before integration. |
| [2dc84df3](https://github.com/openfilm/openfilm/commit/2dc84df35170dc0dad76e115aa97c91c03f39f92) | no | Desktop: fix Linux unit tests for stopTree zombies and connector CLI Node path (#628) | host | **不接** — Upstream Linux desktop tests only; different host and platform. |
| [bdb9a26b](https://github.com/openfilm/openfilm/commit/bdb9a26b5734c3698a0930e77bb77aecfff5407e) | no | fix(win32): kill process trees on cancel and retry locked renames (#637) | low: media | **接入** — Windows process-tree cancellation and atomic rename affect proxy/preview/export lifecycle; map existing helpers and validate on Windows. |
| [25315ed0](https://github.com/openfilm/openfilm/commit/25315ed0b7e5be62d2cf8477dadf40123811876d) | no | fix(studio): order soundAhead queue smallest-first (#641) | media | **延后** — Smallest-first audio prefetch improves responsiveness; dedicated queue and latency evidence needed. |
| [7b6184f6](https://github.com/openfilm/openfilm/commit/7b6184f6485067a5fc4b0755648b0326df3d7f45) | no | Desktop: switch Linux x64 bundled FFmpeg to BtbN static GPL 8.1.3 for PNG and NVENC support (#630) | host | **不接** — Upstream Linux desktop FFmpeg distribution/licensing decision is not OpenKino packaging. |
| [0055095b](https://github.com/openfilm/openfilm/commit/0055095baa10c9492d688dceb0f36aeb285e0b1d) | no | OpenRouter: send OpenFilm's app attribution headers (#644) | provider | **不接** — OpenRouter attribution belongs to upstream provider branding, not OpenKino. |
| [2aa5c1c6](https://github.com/openfilm/openfilm/commit/2aa5c1c6) | yes; release only | Release aggregate carries installer, conversations, project storage, skills, effects and Studio changes since 0.5.4. | media, editor, host, provider | **延后** — broad release-side aggregate overlaps main changes; inspect individual patches; copying it would change OpenKino host and shell. |
| [bdc315ad](https://github.com/openfilm/openfilm/commit/bdc315ad735027393164dd473439387202317dab) | yes; release only | Publishes package versions and release notes for 0.5.5. | editor, maintenance | **不接** — upstream version numbers, changelogs and what's-new are not OpenKino product releases; no direct Film fix. |


## 第一轮实施与验收边界

| 接入项 | 本地提交 | 真实素材回归 |
| --- | --- | --- |
| [#624](https://github.com/openfilm/openfilm/pull/624) | `c6a5b61` | `src/audio-boundary.test.mjs`：已有 `library/sounds/rain.m4a`，单段/拼接边界、微小seek、嵌套film；3项通过，同一组在原基准均失败。 |
| [#626](https://github.com/openfilm/openfilm/pull/626) | `b3dde31` | `studio/server/cover-art.test.mjs`：已有rain音效+letterbox海报封装M4A；look、probe、FCPXML和CapCut均识别为音频，1项通过。 |
| [#637](https://github.com/openfilm/openfilm/pull/637) | `2d3d331` | `studio/server/export-cancellation.test.mjs`：已有letterbox视频/rain音效，已取消发布、预取消编码、ffmpeg退出、同项目重导，4项通过。 |

#637 适配复用 OpenKino 已有进程树终止和原子文件工具；不新增通用重试、吞错或fallback。只补齐取消信号传递、原子发布和旧预览任务身份检查，不引入上游新的存储/同步层。

代码候选为 `2d3d331`。根仓库 `npm run typecheck`、`npm run test -- --reporter=dot`（14文件/97项）、`OPENKINO_FAST_BUILD=1 npm run build` 均通过；Film `npm run build:ui --prefix packages/film` 和 `npm --prefix packages/film test`（当前副本实际包含的8项测试，0跳过）通过。当前副本原先未带上游测试文件，不能把8项称为整个上游套件。

macOS arm64 用生产bundle（非正式包）及全新临时STUDIO_DATA_DIR完成首页→画布导入→打开剪辑→GUI裁切/拆分/非连续拼接→音频边界→H.264/AAC导出→取消→同项目重导→画布回写→重开。真实H.264/AAC素材由20秒裁成来源[1,3]与[6,8]两段。边界范围0.3–0.8秒导出15帧/0.500000秒；全片重导120帧/4.000000秒，均为480×854、48kHz立体声AAC，ffprobe及ffmpeg -xerror完整解码通过。原始输出、10步截图、拼图及画布回读在交付证据包中，未提交媒体或个人路径。

扩大测试另将6948906的测试恢复到临时副本、覆盖OpenKino实现：修改前全量上游命令尝试已中止，已输出569通过/11失败/7跳过，属于不完整计数。插件测试的 CORE_SKILLS 断言与 OpenKino 裁减冲突；其他失败包括上游Canvas/Studio界面及多视频一致性，未把所有失败都归因于裁减。最终候选的19文件核心子集完成：285项，282通过、0失败、3个上游条件跳过（2个Windows文件锁测试、1个需本机Final Cut Pro DTD）。这些跳过项未验证；本轮没有新增条件跳过。前一轮失败的多视频一致性在最终候选通过，但旧失败缺少诊断，不能推断原因。不宣称上游全量已全绿。

第一轮未验收Windows客体文件锁/进程树、正式包或外部Agent会话。桌面控制台实际出现了禁用控制服务环境下的Agent面板错误、源素材末尾缩略图HTTP422及未打包Electron警告，均保留原始日志，前两项已在第二轮处理。没有付费调用、push、PR或发布。

## 第二轮结果与适配范围

61 个上游提交中，13 个接入、1 个通过现有路径验证、29 个延后、18 个不接。上表的提交链接对应上游原始改动。#603 与 #619 合并在同一上游提交。#597 验证的是现有浏览器路径，没有移植新合成架构。#577 的独立 CLI 未接入。原生 Windows 运行结果仍未知。

本轮代码与 Windows 包候选为 `58b9e01`，含用仓内视频和音频执行的回归。未增加运行时依赖。依赖变更依据是两份 npm 锁文件和上游 #600 的版本核对。

| 依赖 | 原版本 → 当前版本 | 依据 |
| --- | --- | --- |
| cross-spawn | 7.0.6 → 7.1.2 | [Windows 批处理命令转义](https://github.com/advisories/GHSA-ghv9-86vm-4v8m) |
| ws | 8.21.3 → 8.23.1 | [自动 pong 队列限制](https://github.com/websockets/ws/releases/tag/8.23.1) |
| minimatch | 9.0.9、10.2.6、11.0.3 → 11.0.10 | [escape 受影响版本覆盖 7.4.0 至 11.0.7](https://github.com/advisories/GHSA-c859-jr93-m5j4)，[缓存问题](https://github.com/advisories/GHSA-hqmv-qgp3-jx75) |

`npm ls` 确认实际解析版本。以 MOV 路径匹配、子进程调用 ffprobe 和本机 WebSocket 回读结果验证。Windows 包内也核对了三个版本。没有新增 GPL/AGPL 组件，FFmpeg 主程序的许可证为 LGPLv3，启用 libdav1d、libvpx 和 libopenh264。

### 宿主修复

- `f415507` 修正缩略图边界。原始 MP4 容器为 20.038821 秒，视频轨为 20 秒、30 fps，20 秒处无新视频帧。缓存探测结果保留视频轨时长减一个平均帧间隔作为取帧上限。先在回归复现 422，修复后原片 20000 ms 请求得到 HTTP 200、7070 字节 JPEG。该算法没有逐帧扫描可变帧率素材。
- `d1df3cd` 去掉同时挡住内部连接初始化的外层判断，保留发布外部连接时的判断。关闭外部控制后，内置面板可以打开，外部状态 disabled，绑定数为零，无外部连接描述文件。未登录时云模型预热的认证错误仍可见，未执行模型对话。

### 验收

- 根项目 typecheck、Vitest 97/97、Film UI 构建、Mac 快速生产构建、Film 自带测试 21/21 通过。Film UI 单独类型检查通过。Film 服务端单独类型检查仍有 6 个 TS7006，分别位于 files.mjs:90、700 和 pages.mjs:55，已在 a4a76ef 临时副本复现相同六条。
- Mac 未打包生产构建通过宿主 importFiles、create_from_nodes 加载由真实原片转出的 AV1 MKV、VP9 WebM、透明 ALPHA_MODE WebM、ProRes MOV 和 AAC M4A。经 Studio edit 接口将四段视频分别取 0.5 到 1 秒，顺序拼为 2 秒并配音轨和 3 条格式说明字幕。导出操作走桌面菜单，6 个任务完成，再取消一次 H.264，未发布半成品。回到画布显示 5 clips、2 秒和 Exported。
- MP4 为 H.264/AAC、MOV 为 ProRes 4444/PCM，均 480×854、60 帧、2 秒，ffmpeg -xerror 全解码通过。四个片段中点有画面，两个音轨非静音。透明段 1.2 秒取样有 133650 个全透明、270758 个不透明像素。两套工程中的透明素材也保留 alpha。
- OpenTimelineIO 0.18.1 读回四段视频和一段音频，核对各源范围及相对路径。FCPXML 1.10 解析、四段偏移、五个媒体引用和三条字幕标题通过。SRT 和 VTT 均经 ffprobe 和文本比对，三段起点为 0、1、1.5 秒。未在第三方编辑器实机导入。
- 快速修改期间旧预览版本请求返回 409，timeline.mjs 读取带脚本的过期版本通知页后报告一次脚本解析错误。保存的 film.html 无脚本，六个导出通过。该预览竞态未修复。保留未登录、未打包 CSP 和主动取消时的宿主日志。
- Windows x64 未签名便携 ZIP 为 805076012 字节，SHA256 `74e650ca0cff112be84612fccb48e2d820614a7d12960091597f0c6c3c4885cc`。33743 个条目 CRC 通过，关键 Film 源文件与候选一致，PE 与打包脚本启动引用检查通过。虚拟机要求密码，未验证 Windows 启动、文件锁、系统编码器及实际剪辑导出。

### 第一轮上游测试中止前的 11 个失败

旧快照通过恢复上游基准测试覆盖 OpenKino 实现生成。9 个 UI 测试在旧快照复跑均失败。另两项在本轮临时副本分别复现和通过。没有把精简掉的上游 UI 入口加回产品，也没有修改上游断言。以下文件名相对于上游测试目录。

| # | 测试 | 定位 |
| --- | --- | --- |
| 1 | src/plugins.test.mjs:107，插件开关 | 复跑实际失败在 115 行。OpenKino 的 CORE_SKILLS 为 film、media，上游还期望 canvas。 |
| 2 | src/timeline.test.mjs，多视频同帧一致性 | 首次 96 秒失败未输出堆栈。两次后续复跑分别约 16.7 秒和 19.4 秒通过。原始原因未确定。 |
| 3 | studio/asset-library.test.mjs:11，素材库 | 等待 Voices 按钮超时。OpenKino 的 LibraryDrawer.tsx 的 CATEGORIES 已移除 voice。 |
| 4 | studio/canvas-hidden.test.mjs:12，返回编辑 | 等待 data-work-mode=edit 超时。精简顶栏不挂载 ModeSwitcher。 |
| 5 | studio/canvas-turn-restore.test.mjs:11，恢复对话 | 同一编辑入口缺失，未到达恢复操作。 |
| 6 | studio/canvas-video.test.mjs:13，视频上传与移动 | 同一编辑入口缺失，未到达上传。 |
| 7 | studio/canvas-warm.test.mjs:53，服务登录变化 | 等待 data-work-mode 超时，未到达服务登录。 |
| 8 | studio/canvas-warm.test.mjs:104，视频比例 | 同一编辑入口缺失，未到达比例操作。 |
| 9 | studio/canvas-warm.test.mjs:168，隐藏画布预热 | 同一编辑入口缺失，未到达切换。 |
| 10 | studio/canvas-warm.test.mjs:213，预热前打开 | 同一编辑入口缺失，未到达加载界面。 |
| 11 | studio/canvas-warm.test.mjs:240，可选预加载失败 | 未收到测试等待的 CanvasView-*.js 请求。上游预热依赖启用的 canvas 插件，OpenKino 仅保留 edit/color。旧覆盖副本保留额外插件文件，超时的具体调用链未确定。 |
