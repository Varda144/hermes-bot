# Baseline audit — Varda144/hermes-bot (before expansion)

Date: 2026-11-30. Branch at audit time: `master`, HEAD `1bcc12d`.

## 1. Repository inventory

| Path | State | Notes |
|---|---|---|
| `.github/workflows/build.yml` | ✅ working | Root workflow; JDK 17 + Gradle 8.7 + preinstalled Android SDK; `assembleDebug`; artifact `hermes-bot-debug` |
| `android-app/.github/workflows/build.yml` | ⚠️ redundant | GitHub ignores nested workflows; kept from earlier structure — harmless but should be removed in the feature branch |
| `android-app/` | ✅ working | Dependency-free Kotlin WebView host + HTML/CSS/JS UI |
| `app/src/main/assets/app.js` | ✅ working (1118 lines) | Single IIFE: state, bridge, API, 6 screens, modals, toasts |
| `app/src/main/assets/app.css` | ✅ working (484 lines) | Dark-only theme, responsive mobile layout |
| `app/src/main/assets/index.html` | ✅ working (66 lines) | 6 screen sections, 5-tab bottom bar |
| `MainActivity.kt` | ✅ working (152 lines) | `HermesBridge.request` over HttpURLConnection, callback to JS |
| `docs/REA_ANALYSIS.md`, `FEATURE_INVENTORY.md`, `WORKFLOWS.md`, `IMPLEMENTATION.md` | ✅ present | Evidence-backed analysis of reference APK |
| `mcp_client.py`, `pull_bundle.py`, `push_apk_to_mt.py` | ✅ present | MT MCP streamable-HTTP helpers used for artifact transfer |
| `routes.json` | ✅ present | 199 static route strings from reference JS bundle |

No tests, no Compose, no Gradle wrapper, no version catalog, no modularization.

## 2. Functionality audit

### Completed and working
- Hermes Gateway OpenAI-compatible chat (`POST /v1/chat/completions`, `stream:false`).
- Bearer key + configurable base URL/model; connection test via `GET /v1/models` (test currently calls completion).
- Local sessions, per-session chat history, new/delete/clear chat.
- Bot profiles with system prompt (prepended as `role:"system"`), activate/edit/delete.
- Routines as saved prompts; "Run" sends them into a new chat.
- Memories as local key/value notes.
- Back-stack handling, modal forms, toasts, error messages, loading indicator.
- GitHub Actions builds an installable debug APK; artifact downloaded and verified.

### Incomplete
- Streaming is **simulated** typewriter over a non-streaming response; no SSE reader.
- Markdown/code rendering is plain `textContent` — no headings, lists, fenced code or highlighting.
- Message edit / regenerate / stop / branching / reactions / copy / share are absent.
- Search over conversation history is absent.
- Attachments and message queue are absent.
- Voice (STT/TTS/hands-free/audio controls) is absent.
- Skills/tool history/MCP/tool permissions/approval UI are absent.
- Memory sync/history is absent; memories are device-local only.
- Automation scheduling/triggers/history are absent (routines are manual prompts).
- Browser/computer task surfaces, workspace explorer, terminal, canvas, media are absent.
- Notification channel, connection status indicator, appearance/privacy settings, export/import are absent.
- Credentials are in WebView `localStorage` (not encrypted); `.env` key is not read by the app.

### Broken / risky
- **Host model provider**: chat request reaches Gateway but configured Gemini provider returns HTTP 404 → no real replies until `hermes model` is fixed (host-side, not app code).
- `pm install` from the proot shell is blocked (`Operation not permitted`); APK must be tapped/installed via MT Manager or Android installer.
- Gateway is bound `0.0.0.0` with local terminal backend — full host-user tool access to anyone on LAN with the Bearer key.
- Duplicate nested workflow file could confuse maintainers.
- `android:allowBackup="true"` would back up WebView localStorage containing the API key.
- No reconnection/backoff logic; one in-flight request only; no cancellation.
- REA JADX method-level decompilation of large classes fails with `Java heap space` (906 MiB budget).

### Missing entirely
- Tests, lint, release signing, versioning strategy, modular feature architecture, offline cache invalidation.

## 3. Reference APK investigation summary (evidence-backed)

Evidence gathered with REA and raw bundle extraction:

- Artifact: `Grok Bot_1.27.0.apks` → `base.apk` SHA-256 `9a9afcb1…b50b4`; 4,175 archive members inspected
  (`inspect_artifact` evidence `ev_5eba8186…`, inventory `ev_2291d442…`): 175 layouts, 376 drawables,
  6 dex files, 71 assets.
- Package/manifest: `ai.x.grok.bot`, v1.27.0 (3283), minSdk 28/targetSdk 36, launcher `MainActivity`,
  5 deep-link schemes, ~40 permissions, 22,398 DEX classes (`ev_24ecb0b1…`, `ev_89e88e73…`).
- JS bundle: 40 MiB Metro bundle; 199 static route strings (`routes.json`); 234 URL-like literals;
  hosts `api.x.ai`, `api2.cursor.sh`, `api3.cursor.sh`, `grok.com`, `cursor.com`.
- REA JS semantic graph could not be built (`invalid_utf8_files: 1`, `ev_6003a759…`); route inventory is
  string-level evidence only. Presence of a route/string is **not** proof of a working feature.
- Observed workflows (`docs/WORKFLOWS.md`) are static reconstructions, explicitly marked with confidence.
- No runtime observation: adb binary absent and port 5555 closed on target device.

Full detail: `docs/REA_ANALYSIS.md`, `docs/FEATURE_INVENTORY.md`, `docs/WORKFLOWS.md`.

## 4. Baseline verdict

The existing app is a solid **core chat client** but covers roughly 6 of 13 requested module families,
and most advanced behaviors are absent or simulated. The expansion must preserve the working WebView
+ bridge architecture, add real streaming and native capabilities, and avoid inventing unsupported
Hermes endpoints. Only verified Hermes capabilities may be exposed (`/v1/chat/completions`,
`/v1/models`, plus Gateway capabilities explicitly documented in the installed source).

## 5. Decisions for the feature branch

- Keep WebView + Kotlin bridge (Jetpack Compose is not compatible with the existing zero-dependency
  project and would force a risky full rewrite on a 4 GB device). Improve modularity by splitting JS
  into feature modules with a shared core API.
- Add native bridge capabilities incrementally: SSE streaming, secure secret storage via Android
  Keystore, speech recognition/synthesis where available, file picker, notifications.
- Never hardcode credentials; never fake AI generation; hide unsupported capabilities with explicit
  "requires provider X" states.
- Preserve `master`; implement on `feature/hermes-expansion`; no merge/release without permission.
