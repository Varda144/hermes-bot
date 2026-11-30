# Hermes Bot v2 — expansion release notes

Branch: `feature/hermes-expansion` (NOT merged to `master`, no release published — per instruction).
Repository: https://github.com/Varda144/hermes-bot

## CI builds

- Final v2.0.0 build: run `46361449356` — https://github.com/Varda144/hermes-bot/actions/runs/46361449356
- Earlier successful v2 build: run `46361056336` — https://github.com/Varda144/hermes-bot/actions/runs/46361056336
- Artifact: `hermes-bot-debug` → `app-debug.apk` (REA verified: `ai.hermes.bot` v2.0.0, versionCode 2,
  minSdk 24, targetSdk 35; permissions INTERNET, RECORD_AUDIO, POST_NOTIFICATIONS)
- Two earlier runs failed on Kotlin compile errors and were fixed in subsequent commits:
  `46360618812` (Notification import / KeyPair certificate), `46360845458` (bridge Context).

## Implemented (real functionality)

| Module | Status | Notes |
|---|---|---|
| Repository audit + APK investigation | ✅ | `BASELINE_AUDIT.md`, `REA_ANALYSIS.md`, `FEATURE_INVENTORY.md`, `WORKFLOWS.md`, `ARCHITECTURE_PLAN.md` |
| Chat | ✅ | SSE streaming from `/v1/chat/completions` with non-streaming fallback; Markdown + fenced code + syntax highlighting; edit/regenerate/stop/branch; reactions; copy/share; search; attachments; FIFO queue; cancel on lifecycle pause |
| Agents | ✅ | Multiple profiles, system prompt, optional model override, clone/switch/activate/delete, local activity view, local group simulation clearly labelled |
| Voice | ✅ | Android STT (`SpeechRecognizer`) + TTS (`TextToSpeech`), hands-free toggle, voice history; graceful degradation |
| Skills / tools | ✅ | Real `GET /v1/skills`, `GET /v1/toolsets`; local enable/disable and history; approval only for real run ids |
| Memory | ✅ | Local CRUD, search, change history; explicit export via `POST /api/sessions` (not a memory-sync API) |
| Automation | ✅ | `GET/POST /api/jobs`, local routines while app open, enable/disable, status and failure history |
| Browser / workspace / terminal | ✅ (bounded) | Real run/event views from `/v1/runs`, `/v1/runs/{id}/events`, stop via `/v1/runs/{id}/stop`; file picker and preview; no arbitrary shell from phone |
| Canvas / media | ✅ (bounded) | Local persistent text workspace and export/share; media history only from real provider URLs; no fake generation |
| Notifications / settings | ✅ | Notification channel, connection status, endpoint/model/key config, theme, privacy note, JSON export/import, Keystore-backed key |
| Native bridge | ✅ | `stream`, `cancelStream`, `secureSet/Get`, `speak/stopSpeech`, `listen/stopListen`, `pickFile`, `notify`, `share`, `copy` |
| CI | ✅ | Debug APK on push/manual dispatch, JDK 17 + Gradle 8.7, artifact upload; verified installable by REA manifest check |

## Deferred / intentionally not implemented

- Jetpack Compose/Compose Navigation: would require a full rewrite and heavy AndroidX dependencies on a 4 GB device. WebView + native bridge retained.
- True multi-agent group chat: Hermes Gateway has no verified multi-agent group endpoint; local simulation uses one model and is labelled as such.
- Server-side memory sync and memory change history from Hermes: no verified endpoint; local history only.
- Background scheduling when the app is closed: host-side cron/jobs must be configured on Hermes.
- Real-time tool approval push: only real run ids already in local history can be approved; no invented endpoints.
- Screenshots/browser session management unless a real run returns a URL.
- AI image/video generation unless a provider is configured on the host; no fake generation.
- Release signing / Play distribution; debug-signed APK only.

## Known limitations

- Host model provider (Gemini) currently returns HTTP 404; replies require fixing with `hermes model` on the host.
- The API key remains in app settings for request auth in addition to Keystore storage; do not share the device config.
- `pm install` is blocked in the proot shell; install by tapping the APK in MT Manager / Android installer.
- REA could not build a JS semantic graph from the reference bundle (invalid UTF-8); feature inventory is string-level evidence, not runtime verification.
- No on-device automated UI tests were run (no ADB/Emulator); verification was static + CI build + REA manifest check.

## Device delivery

- Final v2.0.0 APK uploaded to `/storage/emulated/0/MT2/mcp/HermesBot-v2.0.0-debug.apk`
  (SHA-256 `13ad1c2334057968561f7f2e3528b206c5fdba9650fad066871f8954824e1412`).
- Earlier v2 preview at `/storage/emulated/0/MT2/mcp/HermesBot-v2-debug.apk`.
