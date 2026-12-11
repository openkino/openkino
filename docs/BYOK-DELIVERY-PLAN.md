# OpenKino BYOK Phased Delivery Plan

- **Status**: Phases 1, 2, and 3 implemented on `feat/byok-phase1` (rollback anchor tag `pre-byok-v1` preserved on `main`; awaiting end-to-end macOS + Windows VM acceptance before merging to `main`)
- **Date**: 2026-12-10
- **Scope**: Unified Bring-Your-Own-Key (BYOK) support for OpenKino Desktop, decoupled from optional cloud billing (`https://desktop.openkino.app`).

## Provider Matrix (Phase 1)

| Service ID | Default Base URL | Auth Header | Capabilities | Notes |
| --- | --- | --- | --- | --- |
| `openkino` | `https://desktop.openkino.app/v1` | `Authorization: Bearer` | Chat, Image, Video, Audio | All-in-one keyless desktop & API gateway |
| `fal` | `https://fal.run/openrouter/router/openai/v1` (LLM) / `https://queue.fal.run` (media) | `Authorization: Key` | Chat, Image, Video, Audio | Single `FAL_KEY` covers built-in Agent + media + resume recovery |
| `openrouter` | `https://openrouter.ai/api/v1` | `Authorization: Bearer` | Chat, Image, Video | Local audio/video reference uploads require `openkino` or `fal` |
| `openai-compatible` (collapsible) | User-configured | `Authorization: Bearer` | Chat, Image, Video | Compatible with Ollama, NewAPI, OneAPI, and custom gateways |

## Security Architecture Invariants

1. **OS-sealed storage at rest**: Keys are encrypted in the Electron main process via `LocalCipher` (`OKK1` header sealed with `safeStorage` / Keychain / DPAPI + AES-256-GCM). Plaintext keys never enter project JSON, Git, or the renderer.
2. **Zero plaintext readback**: Renderer and MCP tools receive only `byokConfigured` booleans and safe last-4 masks (`••••1234`). No `getByokKey` IPC exists.
3. **Subprocess isolation**: Built-in Pi Agent receives tokens exclusively over `fd 3` into process memory (never `process.env`, never written to `models.json`, unreachable by bash tools).
4. **Outbound security door (`apps/desktop/main/generation/byok-door.ts`)**:
   - Strict 1-to-1 key-to-host binding (`allowedHosts` per service).
   - `redirect: "manual"` blocks 3xx redirect key theft.
   - Non-loopback custom base URLs require `https:` and undergo pre-flight `dns.lookup` private/reserved IP blocking (defending against SSRF & DNS rebinding).
   - Every error and diagnostic bundle (`feedback-bundle.ts`) scrubs active secrets plus `Bearer` and fal `Key id:hex` patterns.
5. **Explicit billing confirmation**: Every paid BYOK generation requires native confirmation (`allowPaid: true`) and sets `autoRecoveryDisabled: true` so restarts never resubmit paid calls automatically.

## Phased Delivery

- **Phase 1 (Implemented & Verified on macOS)**: Encrypted storage + `byok-door` + OpenKino API / fal.ai (incl. LLM) / OpenRouter / collapsible custom gateway + free connection test + unlocked Settings UI + Pi Agent BYOK routing + Canvas BYOK dispatch + security tests + live packaged verification.
- **Phase 2 (Implemented)**: Authenticated main-process BYOK local proxy (`apps/desktop/main/generation/byok-proxy.ts`) handed to Film Studio over IPC memory only (never `process.env`, keeping `openfilm.dev` blocked) + active BYOK discovery & `provider: "byok"` exposed in MCP tools (`canvas_get_context` / `canvas_generate_media`).
- **Phase 3 (Implemented)**: Headless CLI (`packages/openkino`) `openkino byok status` and `openkino byok check [service]` reading environment variables only (`OPENKINO_API_KEY`, `FAL_KEY`, `OPENROUTER_API_KEY`, `OPENKINO_CUSTOM_API_KEY` + `OPENKINO_CUSTOM_BASE_URL`), never writing plaintext key files to disk.

## Rollback

- Tag `pre-byok-v1` marks the clean pre-BYOK state on `main`.
- Rolling back is `git checkout main` (or `git reset --hard pre-byok-v1` if merged); legacy `falKey` storage stays synchronized so user keys survive rollback untouched.
