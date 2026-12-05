# T4 Code - Zero Data Sending Privacy Layer Design Specification

## 1. Visual Direction & Principles

T4 Code extends T3 Code's minimal, high-craft Swiss-precision coding agent GUI with a first-class **Zero Data Sending (ZDS) Privacy Pre-Router** surface.

- **Aesthetic Fidelity:** Reuse T4 Code's native `@shadcn` / Base UI primitives (`SettingsPageContainer`, `SettingsSection`, `SettingsRow`, `SettingsGroup`, `Badge`, `Button`, `Switch`, `Input`, `Textarea`, `SharedTooltipTrigger`). Zero generic card bloat, zero continuous GPU animations, zero restyle overrides.
- **Color & Status Semantics:**
  - Active Air-Gap / ZDS Protected: emerald accent (`text-emerald-600 dark:text-emerald-400`, `Badge variant="success"` or subtle emerald ring).
  - Standby / Local Warning: amber (`Badge variant="warning"`).
  - Offline / Fail-Closed Error: destructive (`Badge variant="destructive"`).
  - Monospace precision (`font-mono text-xs`) for endpoints, synthetic tokens, entity scores, latency readouts, and MCP JSON blocks.
- **Zero-PII UI Invariant:** Audit feeds display metadata only (event ID, timestamp, surface, provider, action, entity count, latency). Raw sensitive values never enter audit tables or telemetry logs. Only the ephemeral Test Cloak Sandbox shows round-trip comparison in transient browser memory.

## 2. Surfaces & Information Architecture

### A. Brand Identity (`T4 Code`)

- App display name defaults to `T4 Code` (`apps/web/src/branding.ts`, `apps/web/index.html`).
- Isolated default state directory (`~/.t4` via `T4CODE_HOME` / `--base-dir`, never writing to `~/.t3/userdata`).

### B. Settings Page (`/settings/privacy`)

Registered in `SettingsSidebarNav` under `Connections` (with `ShieldCheckIcon`) and in `settingsSearch.ts` for instant `/` and `Cmd+F` searchability, marked device/environment accessible in `SETTINGS_DEVICE_ONLY_PATHS`.

Five crisp `SettingsSection` blocks:

1. **Zero Data Sending Perimeter (Status & Controls):**
   - Live status row: Rust GLiNER ONNX engine readiness (`rust_ort_gliner_span`, `gliner-pii-fp16`, `2,720` entity types, air-gap status, active vault mappings).
   - Agent Env Interception switch: automatically injects `ANTHROPIC_BASE_URL`, `OPENAI_BASE_URL`, `GEMINI_API_BASE_URL`, `T4_PRIVACY_ROUTER_URL`, `T4_PRIVACY_MCP_URL`, and `NO_PROXY` into spawned Claude Code, Codex, Cursor, OpenCode, Pi, Kiro, ACP, and terminal processes.
   - 3-Tier Cache telemetry row: total requests, exact hits, semantic hits, provider KV cache tokens read, estimated USD saved.
2. **Test Cloak Sandbox (Ephemeral Dry-Run):**
   - Prompt input + "Run Sandbox Test" button (`POST /api/privacy-router/test-cloak`).
   - Two-column read-only diff cards: **Cloaked Outbound** (synthetic text leaving device) vs **Restored Inbound** (exact real values restored locally), plus detected entity type pills and latency in milliseconds.
3. **Connect Any LLM (Universal Multi-Provider Registry):**
   - Live list of all 14+ built-in and custom providers (`openai`, `anthropic`, `gemini`, `openrouter`, `groq`, `deepseek`, `mistral`, `xai`, `ollama`, `lmstudio`, `vllm`, etc.) with protocol badge and key status (API keys are never echoed back).
   - Compact inline "Add Provider" form (name, protocol, base URL, optional API key, default model) calling `POST /api/privacy-router/providers`.
4. **Native MCP Server (Streamable HTTP & Stdio):**
   - Copy-ready JSON blocks for Streamable HTTP (`"type": "streamable"`, `"url": "http://127.0.0.1:8899/mcp"`) and Stdio (`privacy-router --mcp-stdio`), plus a 1-click "Verify MCP" ping button testing JSON-RPC `tools/list`.
5. **Zero-PII Audit Log & Vault Controls:**
   - Compact metadata-only audit log table (`GET /api/privacy-router/audits`) + "Purge Default Vault" action (`POST /api/privacy-router/workspace/default/purge`).

### C. Live Chat Header Shield (`ChatHeader.tsx`)

- Compact clickable `ZDS` status button/badge positioned beside `GuestShareIndicator` in `ChatHeader`.
- Displays emerald shield + `ZDS` when Rust GLiNER sidecar is healthy and interception is active, amber `ZDS Off` when paused, or subtle muted state when sidecar is not running. Clicking navigates directly to `/settings/privacy`.

## 3. Performance & Accessibility Checklist

- Single lightweight status fetch on mount with AbortController cleanup; zero polling intervals that wake idle tabs.
- Keyboard-accessible buttons, explicit `aria-label` on icon controls, high contrast in both light and dark T4 themes.
