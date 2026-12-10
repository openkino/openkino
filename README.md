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
  <strong>The open-source AI video studio &amp; local-first desktop editor.</strong>
</p>

<p align="center">
  <a href="README.md">English</a> ·
  <a href="README.zh-CN.md">简体中文</a> ·
  <a href="https://openkino.app">Website</a> ·
  <a href="https://openkino.app/quickstart/">Quickstart</a> ·
  <a href="https://openkino.app/download/">Download</a> ·
  <a href="https://openkino.app/agent.md">MCP Guide</a> ·
  <a href="https://discord.gg/FJP4RZpuNu">Discord</a> ·
  <a href="assets/brand/wechat-group.png">WeCom Group</a> ·
  <a href="LICENSE">Apache-2.0 License</a>
</p>

---

## Overview

**OpenKino** is a local-first desktop app combining an infinite 2D media canvas, a multi-track timeline video editor, offline local media utilities, Bring Your Own Key (BYOK) multi-model AI generation, and native MCP agent collaboration.

- **Local-First & Portable**: Projects live on your disk as `.canvas.json` plus a local `.assets/` folder. Zero watermarks and zero forced cloud uploads.
- **Offline Local Media Tools**: Word-timed local Whisper captions, smart scene-cut detection, face-tracking smart reframe (`9:16`, `1:1`, `4:5`), portrait video matting (ProRes 4444 alpha or green-screen MP4), audio/video denoising, and beat detection.
- **Model-Agnostic BYOK + Optional Cloud Gateway**: Bring your own provider API keys (`fal.ai`, `xAI`, `BytePlus`, or local CLI tools) with explicit native confirmation before every paid submission — or optionally connect to [PopShot Cloud](https://popshot.ai) for unified multi-model credits.
- **Human & AI Agent Parity (MCP Native)**: Every canvas and timeline edit runs through validated shared commands, allowing humans, the built-in Agent, Claude Code, Codex, and external MCP clients to collaborate on the exact same project.

## Architecture

OpenKino uses a clean domain-oriented layout designed for both human engineers and AI coding agents (see [`AGENTS.md`](AGENTS.md) and [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)):

```text
apps/desktop/
  main/        # Electron host: app/, canvas/, editor/, agent/, media/, generation/, platform/
  renderer/    # React 19 UI: home/, shell/, canvas/, editor/, agent-chat/, settings/, generation/, media/
packages/
  shared/      # Pure domain logic, IPC contracts, model schemas, i18n, media helpers
  film/        # Embedded multitrack HTML-film Studio engine
  openkino/    # CLI launcher
native/        # macOS Swift/ObjC vision, matting & hardware video helpers
skills/        # Built-in creative workflow skills & public agent skill
scripts/       # Organized by job: build/, prepare/, package/, control/
docs/          # Architecture and design documentation
tests/         # Vitest unit & integration tests
```

## Development

Requirements: Node.js `>=22.23.0` and macOS (Apple Silicon) for native Swift vision/matting helpers.

```bash
npm install
npm run prepare:media
npm run prepare:asr
npm run prepare:node-runtime
npm run prepare:agent-browser
npm run dev
```

### Build & Package Locally

```bash
npm run typecheck
npm run build
npm run package:desktop
```

## Community

- **Discord**: [Join the OpenKino Discord](https://discord.gg/FJP4RZpuNu) (English default, plus `#chinese-中文` for Chinese discussions)
- **WeCom / WeChat Beta Group**: Scan the [official group QR code](assets/brand/wechat-group.png) to join the Chinese creator & beta community
- **Website & Docs**: [openkino.app](https://openkino.app) · [Quickstart](https://openkino.app/quickstart/) · [MCP Guide](https://openkino.app/agent.md)

## License

Licensed under the [Apache License 2.0](LICENSE). See [NOTICE.md](NOTICE.md) for third-party attributions and [TRADEMARK.md](TRADEMARK.md) for brand guidelines.
