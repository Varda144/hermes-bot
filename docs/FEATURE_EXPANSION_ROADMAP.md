# Hermes Bot Feature Expansion Roadmap

**Working branch:** `feature/grokbot-feature-expansion`  
**Reference:** Grok Bot v1.27.0 APK static-analysis inventory  
**Target:** Existing `android-app/` client, preserving its current application ID and build pipeline.

## 1. Verified baseline

The repository currently contains a single-activity Android application with a WebView UI (plain HTML/CSS/JavaScript in Android assets) and a Kotlin JavaScript bridge.

Verified from the current source:

- Android package/application ID: `ai.hermes.bot`.
- Android UI: WebView loading `file:///android_asset/index.html`.
- Networking: Kotlin `HttpURLConnection` bridge called from JavaScript.
- Chat: `POST <baseUrl>/chat/completions`, OpenAI-compatible request body, `stream:false`.
- Bot profiles: local name + system prompt.
- Routines: local prompt records; Run sends a chat message. No scheduler.
- Memories: local key/value records; no confirmed server synchronization.
- Settings: base URL, API key and model are stored in WebView `localStorage`.
- Build: GitHub Actions assembles a debug APK.

The existing `docs/REA_ANALYSIS.md`, `docs/FEATURE_INVENTORY.md`, `docs/WORKFLOWS.md` and `routes.json` are static-analysis artifacts. Route/string presence does not prove a feature's runtime behavior. The reference APK was not executed during the recorded investigation.

## 2. Product principles

1. Preserve the existing repository and working baseline.
2. Hermes Agent is the execution/backend authority; the Android app is its client.
3. Never present a local-only record as a server-side automation, memory, agent, or tool.
4. Every feature must have a verified capability adapter, a clear unsupported state, or be marked planned.
5. Do not copy Grok Bot source, private APIs, branding, assets, credentials, or authentication flows.
6. Do not expose an unauthenticated Hermes gateway to the public internet.
7. Keep the Galaxy A07 / 4 GB RAM target in mind: bounded caches, lazy screens, small dependencies, no heavy local model.

## 3. Feature parity backlog

Status values: **Existing** = verified in this repository; **Planned** = not yet implemented; **Capability-gated** = implement only after the connected Hermes server/provider is verified.

| Priority | Feature | Current status | Acceptance criteria |
|---|---|---|---|
| P0 | Secure settings | Planned | API key removed from WebView localStorage; Android encrypted storage; never log secrets |
| P0 | Connection profiles | Planned | Add/edit/remove named endpoints; test connection; redact credentials in UI/logs |
| P0 | Real streaming chat | Planned | Render actual server stream incrementally; cancel request; recover from disconnect |
| P0 | Conversation persistence | Existing/local only | Versioned storage, migration, export/import, bounded history |
| P0 | Error and network states | Partial | Distinguish auth, endpoint, timeout, offline and server errors |
| P1 | Chat controls | Planned | Edit/resend, regenerate, stop, copy/share, retry; only where backend semantics permit |
| P1 | Markdown/code rendering | Planned | Safe rendering, code blocks, copy code, long-message performance |
| P1 | Agent profiles | Existing/local only | Clearly distinguish local prompt profiles from real server-managed agents |
| P1 | Tool activity and approvals | Capability-gated | Show actual tool events and approval requests only if gateway exposes them |
| P1 | Skills browser/manager | Capability-gated | Read actual installed skills and use verified management operations |
| P1 | Memory manager | Capability-gated | Clearly label local notes vs Hermes persistent memory; sync only via verified API |
| P1 | Routines/scheduler | Capability-gated | Server-backed schedules, enable/pause, run history; do not fake with local prompt buttons |
| P2 | Voice dictation | Planned | Android speech input with permission handling and manual fallback |
| P2 | Text-to-speech | Planned | Read assistant messages aloud; pause/stop and audio focus |
| P2 | File attachments | Capability-gated | Pick files, enforce size/type limits, upload only through verified endpoint |
| P2 | Canvas/documents | Capability-gated | Render real artifact payloads or provide explicit unsupported state |
| P2 | Browser task controls | Capability-gated | Display actual remote browser/task state; no pretend embedded browser automation |
| P2 | MCP connections | Capability-gated | Manage only through a documented Hermes management interface |
| P3 | Image/video generation | Capability-gated | Provider-backed generation, job state, output gallery; no mock generation |
| P3 | Notifications | Planned | Opt-in Android notifications for verified background events |
| P3 | Multi-gateway | Planned | Multiple named gateways, per-gateway auth and clear connection state |

## 4. Architecture target

Keep the first migration compatible with the current lightweight WebView shell unless a measured reason justifies replacing it.

### Android native layer

- `SecureSettingsStore`: encrypted API credentials and endpoint settings.
- `HermesHttpClient`: validated HTTP requests, timeouts, cancellation, response limits.
- `StreamingChatClient`: incremental stream parser and cancellation.
- `ConnectionRepository`: connection profiles and health state.
- `FilePickerBridge`: Android document picker with URI permission handling.
- `SpeechBridge`: Android speech input and TextToSpeech lifecycle.
- `NotificationBridge`: notification permission and verified event delivery.

### Web UI layer

- Chat and conversation history.
- Agent/profile selection.
- Skills, tools, memories and routines screens.
- Settings and connection management.
- Capability-aware UI states.

### Capability discovery

Do not assume that an OpenAI-compatible `/v1/chat/completions` endpoint also implements Hermes session, tool, skill, memory, cron, browser, canvas or media APIs.

At connection time:
1. Probe only documented, safe endpoints already supported by the configured server.
2. Record server identity/version when available.
3. Enable a feature only when its endpoint/protocol is confirmed.
4. Keep unknown capabilities disabled and explain how to configure them.
5. Maintain a protocol document with source/version evidence for each non-standard call.

## 5. Security requirements

- Migrate the API key out of `localStorage` into Android Keystore-backed encrypted storage.
- Expose secrets to JavaScript only for the shortest possible request lifetime; prefer native request methods that attach credentials internally.
- Validate URL scheme and host; block arbitrary schemes, file access to user paths, and unintended redirects.
- Do not silently allow cleartext traffic to arbitrary hosts. Keep local development HTTP explicit and warn that bearer tokens on HTTP are observable on the network.
- Avoid logging Authorization headers, request bodies containing private content, or full credential-bearing URLs.
- Set bounded connect/read timeouts and response-size limits.
- Ensure WebView navigation stays inside the bundled app; external links open through Android safely.
- Review JavaScript interface exposure and only expose the minimum required methods.
- Add a documented credential migration path and a way to clear credentials.

## 6. Delivery phases

### Phase 0 — Baseline and protocol verification
- Capture current build result and source inventory.
- Verify the configured Hermes server API and supported capabilities.
- Keep the APK and source baseline reproducible.

### Phase 1 — Security and networking foundation
- Encrypted credential storage.
- Connection profiles.
- URL validation, timeout/cancellation and error mapping.
- Add tests for settings migration and secret redaction.

### Phase 2 — Real chat experience
- Actual streaming (not a typewriter animation over a completed response).
- Stop/cancel, retry and reconnection handling.
- Conversation search, export/import and safe Markdown rendering.

### Phase 3 — Agent and tool experience
- Agent profiles.
- Tool events and approvals only when protocol support is proven.
- Skills and persistent memory only through verified Hermes APIs.

### Phase 4 — Automation and productivity
- Server-backed routines and history.
- File attachments, document/canvas support and browser task visibility where available.

### Phase 5 — Voice, media and notifications
- Android speech input/output.
- Provider-backed media jobs.
- Background notifications based on real events.

### Phase 6 — QA and release
- Unit tests and protocol tests.
- GitHub Actions debug APK artifact.
- Install and smoke-test on Android 10+ and specifically the Galaxy A07 class of device.
- Publish release only after user approval.

## 7. Definition of done

A feature is complete only when:
- Its UI is connected to a real implementation.
- The backend protocol is documented and verified.
- Loading, empty, error, offline and permission-denied states exist.
- Secrets and private user data are protected.
- Tests cover core success and failure paths.
- GitHub Actions builds the APK successfully.
- Documentation accurately states any server/provider requirements.

## 8. Immediate next engineering tasks

1. Add tests and baseline the existing APK build.
2. Replace the hardcoded example endpoint with an empty, user-configured connection profile.
3. Move API-key handling into native encrypted storage.
4. Implement real streaming against the configured server's verified streaming format.
5. Add a protocol/capability matrix before implementing advanced Hermes controls.
