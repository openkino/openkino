---
name: openkino-media-sourcing
description: Find reference shots and footage on the web for a OpenKino project from a plain description ("雨夜霓虹的推镜参考"): search with the headless browser, shortlist candidates, download only the matching seconds, confirm by looking at frames, and deliver clips with their sources onto the canvas. Also records a web product demo (网页录屏, product launch video footage) with the headless browser and hands it to the rough cut. No browser window appears.
---

# OpenKino 找素材

先用 openkino-canvas 连接用户指定的项目。浏览全程用 `canvas_browser`，下载用 `canvas_download_url`。浏览默认无界面；站点拒绝无界面浏览器（打开返回 401/403）时会自动换成可见窗口，输出会说明，之后的命令都在这个窗口里执行，照常操作即可。第一次用浏览器前调用一次 `canvas_browser args=["skills","get","core"]` 读命令手册。

1. **拆需求**：把用户的话拆成可检查的条件：主体/场景、镜头语言（景别、运镜、节奏、光线）、时长、横竖屏、用途（参考只借视觉语言，还是要用作成片素材）。用途是成片素材时，只找用户有权使用的来源（用户自己的频道、明确免版权/CC 素材站），拿不准就问。条件不清时先问一句，不要猜。
2. **搜索**：按条件写 2～3 组中英文关键词，在合适的站点搜索（参考镜头：YouTube、Vimeo、B 站；免版权素材：Pexels、Pixabay 等）。`open` 搜索结果页 → `snapshot -i -c` 读结果，必要时 `screenshot` 看缩略图。每个站只翻必要的页，结果不对就换关键词，不要在一个站里无限翻。
3. **筛候选**：每条候选打开详情页，读标题、时长、简介和章节，用 `screenshot` 看画面；记下符合条件的时间段（章节、描述里的时间码，或拖到大致位置截图确认）。给用户一张候选表：标题、链接、时间段、符合哪几条、不确定点。用户没要求全自动时，先让用户选。
4. **只下需要的秒数**：`canvas_download_url` 传页面 URL 和 `start`/`end`（源视频秒数），参考镜头一般 3～15 秒；整条下载只在用户要整条时用。调用超时没有返回时，用同一个 operationId 和同样参数再调一次，等的是同一个下载；明确返回失败（committed:false）后要重试，用新的 operationId。
5. **看过才算数**：下载后用 `canvas_video_inspect`（或 `canvas_inspect_media`）抽首、中、尾帧，逐条对照第 1 步的条件。不符合的用 `canvas_manage_nodes` 删掉并换下一个候选，不要把搜到的都留下；交付时说明每条为什么符合。
6. **记来源**：把留下的片段放进一个组（如「参考 · 雨夜霓虹推镜」），节点标题写「站点 · 原标题 · mm:ss–mm:ss」；在组内建一个文本节点「素材来源」，逐条列出 标题、页面链接、时间段、用途（参考/素材）。

**要验证码或登录的站点。** 先用 `canvas_browser args=["accounts"]` 列出用户配置的登录账号。用户同意后调用 `["login","<该站网址>","--account","工作账号"]`，不存在的名称会新建账号并打开独立可见窗口；请用户在窗口里登录或完成验证，用户说好了再调用 `["login_done","--account","工作账号"]` 保存 cookies。之后浏览命令带 `"--account","工作账号"`，`canvas_download_url` 带 `account:"工作账号"`；同一账号在各项目有独立浏览会话，不读取用户 Chrome 配置。只有一个账号时默认选它；多个账号时必须指定名称，报错会列出名称；零账号时匿名访问。需要用户在当前页面过验证码、或用户想看着操作时，用 `["visible"]`（可带网址，不带则保留当前页）把本会话切到可见窗口。

**页面被拦或"无权限"时，自己想办法，不要第一次失败就停下问用户。** 按顺序试，每步都看返回原文：
1. 读拦截页判断类型：`["get","title"]`、`["snapshot","-c"]` 看标题/提示/RuleID；状态码看 `open` 输出（401/403 会自动切可见窗口并说明）。
2. 仍在无界面窗口被拒：`["visible","<网址>"]` 换可见窗口再打开。
3. 换入口：同一内容的其他地址（去掉 `from=` 等跟踪参数、移动版/PC 版域名互换、分享短链展开后的规范链接）。
4. 页面能开但内容为空：`wait` 后滚动；用 `["network","requests"]` 找页面自己的数据接口，再在页面里 `eval` 调这个接口取数据（自动带页面的 cookies）。
5. 像限流（同一页刚才能开、提示频繁/无权限/RuleID）：`["wait","30000"]` 后重试，最多 3 次、间隔递增；等待期间先做不依赖这份素材的部分（字卡、模板、参考分析），不要空等。
6. 需要登录或验证码：用 `visible` 窗口让用户在窗口里完成（只有这一步要用户动手时才开口），完成后 `login_done` 保存。
7. 全部试过仍不行：把已试的对策和每一步的原文告诉用户，给出用户能做的最小一步（例如在可见窗口里点一下、或给本地文件夹），其余能做的部分照常做完。

**点了没反应。** `click` 返回成功只说明点到了元素，不说明页面响应了；每次关键点击后用 `snapshot -i` 或 `screenshot` 核对页面是否变化。按文字点击没变化时，点击处理常挂在同一控件的图标或外框上（如图标在上、文字在下的按钮）：用 `eval` 列出该文字附近 `getBoundingClientRect` 重叠、带点击处理的元素，按其中心坐标 `["mouse","move",x,y]` → `["mouse","down"]` → `["mouse","up"]` 再点一次。

**图片和批量原图（相册、图库）。** 在页面里找原图直链：先看 `snapshot` 的链接，再看 `["network","requests"]` 里的图片/接口请求，必要时用 `eval` 读页面数据；优先原图地址，不要缩略图。把这些地址一次性传给 `canvas_download_url` 的 `urls`（最多 200 个，多的分批），带上 `account`；任一失败整次不导入，按报错修正后用新的 operationId 重试。在可见窗口里登录或过了验证后，下载会自动带上这个窗口的最新 cookies。

**yt-dlp 不认的页面。** 页面能打开但下载报错（如抖音 `Fresh cookies are needed`）：在该页 `wait` 2～3 秒后用 `["eval","document.querySelector('video').currentSrc"]` 取真实媒体地址，把这个地址交给 `canvas_download_url`（同样可带 start/end）；取到的是 `blob:` 或空值时说明该站不能这样取，换站。

**录网页产品演示（launch video 素材）。** 只适用于网页形态的产品（官网、SaaS、Web App）；本机原生 App 录不了，直接告诉用户。
1. 先写分镜表给用户确认：每镜一个卖点，写清页面、操作（点哪、输入什么、滚到哪）、目标秒数；整片一般 30～60 秒，单镜 3～8 秒。
2. 每镜单独录一条：`["record","start","<页面网址>"]` → 按分镜 `click`/`fill`/`scroll`，每步之间 `wait` 600～1200 毫秒让动画播完、画面可读 → `["record","stop"]`，停止后视频自动成为画布节点。路径由 OpenKino 决定，不要传保存路径。需要登录的产品先按上面的登录流程处理。
3. 用 `canvas_video_inspect` 抽帧检查：没有加载转圈、弹窗、错误页，关键文字清楚；不合格就重录这一镜。
4. 把各镜放进组「录屏 · <产品名>」，按分镜顺序用 `create_from_nodes({nodeIds})` 创建剪辑节点，`read_edit` 后按每条录屏 stop 返回的 `clicks`（时间与坐标）用 `apply_edit` 的 `props` 给该片段加 `motion` 关键帧、在点击处推近再拉回，最后用 `export_edit` 导出，再按用户要求加字幕、配乐。

**失败如实报告。** 下载或浏览器返回的错误原文告诉用户，不绕过付费墙、DRM，不替用户输入账号密码。浏览器提示没有安装浏览器时调用 `canvas_browser args=["install"]` 后重试。找不到合格素材时就说找不到，并给出已尝试的关键词和站点。
