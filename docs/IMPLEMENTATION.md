# Implementation — Hermes Bot Android client

## Architecture

```
Android phone                         Host (10.103.186.248)
┌───────────────────────┐             ┌──────────────────────────────┐
│ Hermes Bot (WebView)  │  LAN HTTP  │ Hermes Gateway API server    │
│  HTML/CSS/JS UI       │ ─────────► │ 0.0.0.0:8642/v1              │
│  HermesBridge (Kotlin)│  Bearer    │ /v1/chat/completions         │
│  localStorage state   │            │ Hermes agent (local tools)   │
└───────────────────────┘             └──────────────────────────────┘
```

- Native host: `android-app/app/src/main/java/ai/hermes/bot/MainActivity.kt` — a WebView with a
  `HermesBridge` JavaScript interface that performs HTTP on a worker pool and calls back on the UI
  thread. No third-party libraries.
- UI: `android-app/app/src/main/assets/{index.html,app.css,app.js}` — dark Grok-style chat UI with
  five tabs (Chat, Bots, Routines, Memories, Settings).
- Persistence: `localStorage` inside the WebView (sessions, bots, routines, memories, settings).

## API mapping

| GrokBot feature | Hermes endpoint / equivalent |
|---|---|
| Send message | `POST {baseUrl}/chat/completions` with `{model, messages, stream:false}` |
| Auth | `Authorization: Bearer <API_SERVER_KEY>` (entered in Settings, never committed) |
| Model list / connection test | `GET {baseUrl}/models` |
| Bot system prompt | prepended as `messages[0] = {role:"system", content:prompt}` |
| Routines | local prompt records; "Run" sends the prompt into the active chat |
| Memories | local key/value notes; can be appended to the system prompt |
| Chat history | local session list; no server-side session sync in v1 |

Default base URL in the app is `http://10.103.186.248:8642/v1` (the host LAN address). The key is
read from `hermes_api_key.txt` locally and entered by the user in the app's Settings screen.

## Server setup performed

`/root/.hermes/.env` now contains:

```
API_SERVER_ENABLED=true
API_SERVER_KEY=<64-hex random key; stored only in hermes_api_key.txt>
API_SERVER_HOST=0.0.0.0
API_SERVER_PORT=8642
```

Gateway was restarted and verified:

- `GET /health` → `{"status":"ok","platform":"hermes-agent","version":"0.23.5"}`
- `GET /v1/models` with Bearer key → returns model `hermes-agent`.
- `POST /v1/chat/completions` reached the agent successfully, but the configured model provider
  (Gemini via `GOOGLE_API_KEY`) returned HTTP 404. This is a host-side model configuration issue,
  not an app issue. Fix with `hermes model` / a valid provider key before expecting real replies.
- Security note: the Gateway warned that `0.0.0.0` + local terminal backend gives the API caller
  full host-user tool access. Keep port 8642 firewalled to trusted LAN devices, or bind only to the
  LAN interface and use the strongest key.

## Build pipeline

- GitHub repo: `https://github.com/Varda144/hermes-bot` (public, source only — no APK, no key, no
  analysis artifacts).
- Workflow: `.github/workflows/build.yml` (repo root) — checkout, JDK 17, Gradle 8.7, Android SDK
  from the runner image, `gradle assembleDebug --no-daemon`, artifact `hermes-bot-debug`.
- Output: `app-debug.apk` (debug-signed, installable with "unknown sources" enabled).

**Status:** completed. A PAT with `workflow` scope was supplied by the user, `gh auth login
--with-token` + `gh auth setup-git` were used, and the workflow was pushed. Actions run
`46355197354` finished successfully in 1m3s; artifact `hermes-bot-debug` was downloaded as
`app-debug.apk` (825,377 bytes, SHA-256
`945765bf16f44beecff241be65d885d061316d545af6b3774f051c033e29e82a`). REA verified the built
APK as `ai.hermes.bot` v1.0, minSdk 24, targetSdk 35. Security note: the PAT now replaces the
previous `gh` OAuth token in `~/.config/gh/hosts.yml`; rotate/revoke it when done.

## Delivery to device

After the artifact is downloaded to `hermes-clone/app-debug.apk`, upload it to MT home with the
MT MCP client:

```python
# using mcp_client.py from this directory
c = MCPClient(); c.initialize()
# read local file in <=1 MiB chunks, write via mt_file_write_bytes with targetVersion from previous response
```

Target: `/storage/emulated/0/MT2/mcp/HermesBot-debug.apk`. The MCP file policy grants read-write
inside MT home only, so the APK must be written there.

## Verification checklist

- [ ] REA analysis documents complete (`REA_ANALYSIS.md`, `FEATURE_INVENTORY.md`, `WORKFLOWS.md`)
- [ ] Hermes API server enabled and reachable on LAN
- [x] GitHub repo created and source pushed
- [x] Workflow file pushed with `workflow`-scoped token
- [x] Actions run succeeded; APK artifact downloaded
- [x] APK uploaded to MT home via MCP (`/storage/emulated/0/MT2/mcp/HermesBot-debug.apk`)
- [ ] On-device install + Settings connection test performed by user
- [ ] Host model provider (Gemini 404) fixed so replies are generated
