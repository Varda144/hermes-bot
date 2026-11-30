# REA analysis — Grok Bot 1.27.0 (ai.x.grok.bot)

Analysis date: 2026-11-30. All findings below come from static REA evidence; the APK was never executed. Strings, manifest text and decompiled candidates are observations, not proof of runtime behavior.

## Artifact identity and acquisition

| Item | Value |
|---|---|
| Source on device | `/storage/emulated/0/MT2/mcp/Grok Bot_1.27.0.apks` (58,140,624 bytes) |
| Local copy | `hermes-clone/Grok Bot_1.27.0.apks` |
| Bundle SHA-256 | `dadc95767a1f6c2b36f47ece04c121d2de4ee89b094181000317049fd64480ac` |
| Bundle members | `base.apk` (86,032,192), `split_config.arm64_v8a.apk`, `split_config.en.apk`, `split_config.xhdpi.apk` |
| `base.apk` SHA-256 | `9a9afcb1269624efd49734c7f222602a4c86221a0af5f20de1e878454f1b50b4` |
| Pull method | MT MCP `mt_file_read_bytes`, 64 KiB pages, over streamable HTTP; SHA verified at completion |

## REA engine configuration

- `inspect_android_package` initially returned `capability_unavailable` (JADX provider missing).
- Downloaded the pinned engine `jadx-headless-mcp-0.7.1-all.jar`; SHA-256 verified as
  `6e5eacf500b64292bfb73c49797c1958f6ee44646e43e868039ae7feb573ff75`.
- Registered it via `REA_JADX_MCP_JAR` in the OpenCode MCP environment and reloaded the connection.
- Subsequent calls succeeded with engine `jadx-headless-mcp 0.7.1`, Java 25, 8 processors, 1 worker, 906 MiB heap.

## Package / manifest (Evidence `ev_24ecb0b...`, summary `ev_5f87489b...`)

- Package: `ai.x.grok.bot`; versionName `1.27.0`; versionCode `3283`; minSdk 28; targetSdk 36.
- Main launcher: `ai.x.grok.bot.MainActivity` (exported, `MAIN`/`LAUNCHER`), with deep-link schemes
  `sand-mobile`, `sandmobile-auth`, `grokbot`, `grokbotinternal`, Google sign-in callback, plus
  `https://x.ai/bot/*`, `https://cursor.com/*`, `https://grok.onelink.me/ARQJ`.
- Application class: `ai.x.grok.bot.MainApplication`.
- Notable native helpers: `co.anysphere.sandpush.SandFirebaseMessagingService`,
  `SandNotificationsService`, `expo.modules.nativehelpers.GrokBotVoiceInteractionService`,
  `GrokBotRecognitionService`, `GrokBotShareActivity`, `GrokBotPresenceProvider`.
- Permissions include `INTERNET`, camera, microphone, fine/coarse location, contacts, calendar,
  `SYSTEM_ALERT_WINDOW`, `POST_NOTIFICATIONS`, foreground microphone/location, biometrics, billing,
  and many launcher-badge vendor permissions.
- Manifest parse status: complete (44,339 UTF-16 code units).
- Signature was **not** verified here (manifest declarations do not establish authenticity).

## DEX inventory (Evidence `ev_89e88e73...`, `ev_c46f573...`)

- JADX reports **22,398 top-level classes** in `base.apk`.
- App-owned classes: `ai.x.grok.bot.MainActivity`, `MainApplication`, `R`,
  `ai.x.grok.bot.glide.SandGlideModule`, `glide.a`, `glide.b`.
- `expo.modules.nativehelpers` contributes 22 classes (voice interaction, recognition, share,
  presence, focus keyboard, text selection, raster image, package registrar and helpers).
- `inspect_android_class` on `MainActivity` failed with `Java heap space` under the 906 MiB JADX
  budget (host has ~3.5 GiB total, ~1 GiB available). Conclusion: **class-name inventory is complete;
  method-level decompilation of the largest classes is not** — we did not infer behavior from it.

## JavaScript application layer

- `assets/index.android.bundle` is 41,995,776 bytes (40 MiB) and holds the Expo Router UI.
- `assets/app.config` identifies the Expo project as `SandMobile` / slug `sand-mobile`, version
  `1.27.0`, runtimeVersion `8d518fe...`, orientation portrait, OTA updates at
  `https://api2.cursor.sh/updates/sand-mobile/api/manifest`.
- Static route extraction found **199 route files** (see `FEATURE_INVENTORY.md`).
- Observed service hosts in the bundle/config: `api.x.ai`, `api2.cursor.sh`, `api3.cursor.sh`,
  `grok.com`, `cursor.com`, `exp.host`, `sentry.io`. Observed route families include
  `/bot/[agentId]`, `/chat/[agentId]`, `/profile/[agentId]`, `/settings/*`.
- REA `analyze_javascript_application` inventoried the directory but reported
  `invalid_utf8_files: 1`, `parsed_javascript_files: 0` — the Hermes/Metro bundle is not valid UTF-8
  text, so the semantic graph could not be built from it. Route inventory therefore comes from
  exact string extraction over the raw bundle, not from a parsed AST. This is an explicit coverage gap.
- Observed app-owned strings include `GROK_BOT_STATE_GROUP`, `GROK_BOT_ATTACHMENT_UPLOAD_MODE_SINGLE_PUT`,
  `GROK_BOT_MESSAGING_GROUP_CHAT_LOG_STATE_UNAVAILABLE`, `/api/auth/mobile-bootstrap`,
  `/api/auth/logout`, `/api/auth/super-grok/link`, and `aiserver.v1.AuthService/GetSessionToken`.
  These indicate a server-driven architecture: chat state, auth and most features are owned by a
  remote backend, with the native app acting as a client.

## Implication for the Hermes port

The original app is a thin, heavily integrated client of Cursor/xAI backend services (auth,
GraphQL/gRPC-style APIs, OTA updates, Sentry, Braze, AppsFlyer, billing). Byte-patching a few URL
strings cannot turn it into a Hermes client. The equivalent functionality was therefore rebuilt as
a lightweight native Android client that speaks the **Hermes OpenAI-compatible Gateway API**
(`/v1/chat/completions`) and reproduces the core GrokBot flows: chat threads, bots with system
prompts, routines, memories and settings. See `IMPLEMENTATION.md`.

## Evidence ledger

| Question | Evidence | Confidence / limits |
|---|---|---|
| Artifact identity and SDK | `ev_24ecb0b...` (full), `ev_5f87489b...` (summary) | High, static manifest |
| Class inventory | `ev_89e88e73...`, `ev_c46f573...` | High for names; no method bodies |
| Method behavior | failed (`Java heap space`) | Unknown, not claimed |
| JS route inventory | raw bundle extraction (`routes.json`) | High for string presence; reachability unknown |
| JS semantic graph | `ev_6003a759...` | Unsuccessful (invalid UTF-8); not claimed |
