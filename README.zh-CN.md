<p align="center">
  <a href="https://openkino.app">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="./assets/brand/wordmark-dark.svg">
      <source media="(prefers-color-scheme: light)" srcset="./assets/brand/wordmark-light.svg">
      <img alt="OpenKino" src="./assets/brand/wordmark-light.svg" height="54">
    </picture>
  </a>
</p>

<p align="center">
  <strong>开源 AI 视频工作室 &amp; 本地优先桌面剪辑器</strong>
</p>

<p align="center">
  <a href="README.md">English</a> ·
  <a href="README.zh-CN.md">简体中文</a> ·
  <a href="https://openkino.app/zh/">官网</a> ·
  <a href="https://openkino.app/zh/quickstart/">快速开始</a> ·
  <a href="https://openkino.app/zh/download/">下载</a> ·
  <a href="https://openkino.app/agent.md">MCP 指南</a> ·
  <a href="https://discord.gg/FJP4RZpuNu">Discord 社区</a> ·
  <a href="assets/brand/wechat-group.png">企业微信内测群</a> ·
  <a href="LICENSE">Apache-2.0 协议</a>
</p>

---

## 简介

**OpenKino** 将无限 2D 媒体画布、多轨时间线剪辑器、免费离线媒体工具、模型无关 BYOK 生成与原生 MCP Agent 协作整合进一款轻量高速的桌面端软件。

- **本地优先、项目可便携**：项目以 `.canvas.json` + 本地 `.assets/` 文件夹保存，无强制上云、无导出水印、无供应商锁定。
- **100% 离线本地工具**：本地 Whisper 词级字幕、智能镜头切分、跟脸重构图（`9:16`、`1:1`、`4:5`）、本地人像视频抠像（导出 ProRes 4444 透明通道或绿幕 MP4）以及本地音视频降噪。
- **BYOK 多模型 + 可选云端网关**：支持自带 API Key（`fal.ai`、`xAI`、`BytePlus` 或本地 CLI），每次付费提交前均弹出原生确认框；也可按需连接云端模型网关，免去分别管理多家账号。
- **人机能力对等（MCP 原生）**：所有画布与时间线操作均通过同一套校验命令层，人类创作者与内置 Agent、Claude Code、Codex 及外部 MCP 客户端可以安全协同编辑同一项目。

## 目录结构

OpenKino 采用按领域分层的开源工程结构，便于开发者与 AI 编程助手快速理解（详见 [`AGENTS.md`](AGENTS.md) 与 [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)）：

```text
apps/desktop/
  main/        # Electron 主进程：app/ canvas/ editor/ agent/ media/ generation/ platform/
  renderer/    # React 19 界面：home/ shell/ canvas/ editor/ agent-chat/ settings/ generation/ media/
packages/
  shared/      # 跨进程领域模型、IPC 协议、模型元数据、多语言与媒体工具
  film/        # 内嵌多轨时间线与 HTML 影片渲染引擎
  openkino/    # 命令行启动器
native/        # macOS 原生 Swift/ObjC 视觉、抠像与视频编解码辅助工具
skills/        # 内置创作工作流技能与公开 Agent 技能入口
scripts/       # 按职责分组：build/ prepare/ package/ control/
docs/          # 架构文档
tests/         # Vitest 单元测试与集成测试
```

## 本地开发

环境要求：Node.js `>=22.23.0`（macOS Apple Silicon 原生支持 Swift 视觉与抠像工具）。

```bash
npm install
npm run prepare:media
npm run prepare:asr
npm run prepare:node-runtime
npm run prepare:agent-browser
npm run dev
```

### 构建与本地打包

```bash
npm run typecheck
npm run build
npm run package:desktop
```

## 社区

- **Discord**：[加入 OpenKino 官方 Discord](https://discord.gg/FJP4RZpuNu)（默认英文主频道，另设 `#chinese-中文` 中文交流专区）
- **企业微信内测群**：扫码加入 [OpenKino VIP 内测群二维码](assets/brand/wechat-group.png)，获取最新内测包与问题反馈支持
- **官网与文档**：[openkino.app/zh/](https://openkino.app/zh/) · [快速开始](https://openkino.app/zh/quickstart/) · [MCP 指南](https://openkino.app/agent.md)

## 协议

本项目采用 [Apache License 2.0](LICENSE) 开源协议。第三方开源致谢见 [NOTICE.md](NOTICE.md)，商标使用规范见 [TRADEMARK.md](TRADEMARK.md)。
