# Phase 2 — Architecture and verified integration plan

## Verified Hermes capabilities (from installed source, not invented)

Inspected `/root/.hermes/hermes-agent/gateway/platforms/api_server.py` and
`api_server_openai_routes.py`. Advertised endpoints (`_CAPABILITY_ENDPOINTS`):

- `GET /health`, `GET /health/detailed`
- `GET /v1/models`, `GET /api/model/options`
- `POST /v1/chat/completions`, `POST /v1/responses`, `POST /v1/runs`
- `GET /v1/runs/{id}`, `GET /v1/runs/{id}/events`, `POST /v1/runs/{id}/approval`,
  `POST /v1/runs/{id}/steer`, `POST /v1/runs/{id}/stop`
- `GET /v1/skills`, `GET /v1/toolsets`
- `GET /api/sessions`, `POST /api/sessions`, `GET/PATCH/DELETE /api/sessions/{id}`,
  `GET /api/sessions/{id}/messages`, `POST /api/sessions/{id}/chat[/stream]`,
  `POST /api/sessions/{id}/fork`, `POST /api/sessions/{id}/model`
- `GET /api/jobs`, `POST /api/jobs`

Streaming chat is verified: `stream:true` yields SSE frames
`data: {"object":"chat.completion.chunk",...,"choices":[{"delta":{"content":"..."}}]}` and
terminates with `data: [DONE]`. Structured events use `event:` lines (`hermes.status`,
`hermes.tool.progress`, `approval.request`). Non-streaming path uses
`choices[0].message.content`.

Authorization is `Authorization: Bearer <API_SERVER_KEY>` for all `/v1` and `/api` routes.

## Architecture decision

Keep the existing **Kotlin WebView host + HTML/JS assets** rather than moving to Jetpack Compose:
the project is zero-dependency, builds in ~1 minute on GitHub Actions, and must run on a 4 GB
device. Compose would require a full rewrite plus heavy AndroidX dependencies. "Native Android
experience" is delivered through a native Activity, bridge, Keystore, speech, notifications, file
picker and lifecycle handling.

### Modules (JS, loaded as ordered `<script>` tags)

| File | Responsibility |
|---|---|
| `core.js` | State/store, bridge API, HTTP + SSE client, navigation, drawer, theme, modal, toast, markdown/code renderer, event bus, screen registry |
| `chat.js` | Streaming chat, edit/regenerate/stop/branch, reactions, copy/share, search, attachments, queue |
| `agents.js` | Agent profiles, create/clone/switch, status, activity, groups |
| `systems.js` | Skills/toolsets/MCP/permissions/approvals, memory sync/history, automation/jobs, browser tasks, workspace/files, terminal, canvas/media |
| `settings.js` | Gateway config, model/provider, auth, appearance, privacy, export/import |
| `voice.js` | STT/TTS, hands-free mode, audio controls, voice session history |

`core.js` exposes a documented global `window.Hermes` contract. Modules only use that contract and
register screens with `Hermes.registerScreen(name, descriptor)`. No module touches another module's
state directly.

### Native bridge v2 (`HermesBridge`)

Existing: `request`, `setStackDepth`.
Added: `stream(id, method, url, headers, body)` + `cancelStream(id)` (SSE callbacks via
`window.HermesStreamChunk`), `secureSet/secureGet` (Android Keystore-backed secret for the API key),
`speak/stopSpeech`, `listen/stopListen`, `pickFile`, `notify`, `share`, `copy`.

JS callbacks are delivered through `window.HermesCallback`, `window.HermesStreamChunk`,
`window.HermesVoiceResult`, `window.HermesFileResult`.

### Security and lifecycle

- API key stored in Keystore-encrypted SharedPreferences; WebView localStorage keeps only a masked
  marker, never the raw key. `android:allowBackup="false"`.
- Cleartext restricted to LAN ranges; HTTPS allowed for remote gateways.
- Streaming connections cancelled on `onPause`/`onStop` and on screen change; executor shutdown in
  `onDestroy`; WebView paused/resumed with Activity lifecycle.
- No hardcoded credentials, no fake generation. Media/canvas surfaces call only configured
  providers; unsupported capabilities show explicit "not connected" states.

## Phased delivery

| Phase | Scope | Status |
|---|---|---|
| 1 | Audit + APK investigation + baseline report | ✅ complete |
| 2 | Architecture + verified integration plan | ✅ this document |
| 3 | Core refactor, streaming chat, agent management | in progress |
| 4 | Voice, skills/tools, memory | planned |
| 5 | Automation, browser, workspace, terminal | planned |
| 6 | Canvas, media, integrations | planned |
| 7 | Notifications, settings, security | planned |
| 8 | CI build, verification, release notes | planned |

## Constraints and honest limitations

- No device-side ADB/shell install: APK is built in Actions, uploaded to MT home, installed by user.
- No backend beyond the user's Hermes Gateway; no hosted AI, no Docker.
- Hermes host-side model provider must be healthy for replies (Gemini 404 noted in baseline).
- REA could not build a semantic JS graph from the reference bundle (invalid UTF-8); feature
  inventory is static string evidence only. No claim of runtime parity with Grok Bot is made.
