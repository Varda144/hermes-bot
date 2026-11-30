# Hermes Bot (Android)

A lightweight, installable Android chat client for a local **Hermes** agent. It is a
from-scratch Kotlin + WebView app (package `ai.hermes.bot`) — the original Grok Bot
APK is **not** patched or bundled. The UI is plain HTML/CSS/JS in `app/src/main/assets/`,
so there are no npm dependencies and no build-time secrets.

## Current implementation

- **Chat** — multiple local sessions, message bubbles, typewriter-style rendering of
  the agent reply, clear chat, send button.
- **Bots** — create/edit/delete local profiles with a name and system prompt.
- **Routines** — local saved prompts; Run sends the prompt as a chat message. This is
  not a background scheduler.
- **Memories** — local key/value notes, not synchronized with Hermes persistent memory.
- **Settings** — Base URL, API key, model name, and a connection test.
- Dark, responsive Grok-inspired theme with a five-tab bottom bar.

**Known limitations:** Chat currently uses `stream:false`; the typewriter effect is a
client-side animation, not actual token streaming. Settings and API credentials currently
use WebView `localStorage`. Voice, server-backed routines, server memory sync, tool
approvals, MCP management, browser controls, Canvas and media generation are not yet
implemented. See the [feature expansion roadmap](../docs/FEATURE_EXPANSION_ROADMAP.md)
for the staged plan and acceptance criteria.

All app data (sessions, bots, routines, memories, settings) is currently stored in the
WebView's `localStorage` on the phone. **No API key is stored in this repository.**

## 1. Enable the Hermes API server

On the machine running Hermes, start its OpenAI-compatible API server and note:

- its reachable LAN IP or hostname
- its port (example: `8642`)
- `API_SERVER_KEY`

The client calls:

```
POST http://<host>:<port>/v1/chat/completions
Authorization: Bearer <API_SERVER_KEY>
Content-Type: application/json

{"model":"hermes-agent","messages":[{"role":"user","content":"..."}],"stream":false}
```

The phone and the host must be on the same Wi-Fi/LAN, and the server must bind to a
LAN address (not only `127.0.0.1`). Allow the port through the host firewall.

## 2. Build the APK with GitHub Actions

1. Open **Actions → Build Hermes Bot APK → Run workflow** (the workflow also runs on
   every push).
2. The job checks out the code, installs JDK 17 (Temurin) and Gradle 8.7, uses the
   preinstalled Android SDK, and runs `gradle assembleDebug --no-daemon`.
3. Download the `hermes-bot-debug` artifact and unzip it to get `app-debug.apk`.

No signing keys or secrets are required; the output is a debug-signed APK.

## 3. Install and configure

1. Copy `app-debug.apk` to the phone and open it (enable *Install unknown apps* for the
   file manager/browser you use).
2. Open **Hermes Bot → Settings** and set:
   - **Base URL**: `http://<your-hermes-host>:8642/v1` (adjust host/port to your setup)
   - **API key**: your `API_SERVER_KEY` (sent as `Authorization: Bearer …`)
   - **Model**: `hermes-agent` (or whatever model id Hermes expects)
3. Tap **Test connection**. On success it shows the round-trip time; on failure it shows
   a readable error with a hint (wrong key, wrong URL, network unreachable, etc.).
4. Go to **Chat**, tap **New chat**, and start typing.

The app currently permits cleartext HTTP according to its network security configuration.
For production, use HTTPS or a trusted private network. Bearer credentials sent over
unencrypted HTTP can be observed by other devices on the network.

## Project layout

```
android-app/
├── .github/workflows/build.yml   # CI build + artifact upload
├── build.gradle                  # root Gradle config
├── settings.gradle
├── gradle.properties
└── app/
    ├── build.gradle              # applicationId ai.hermes.bot, minSdk 24, targetSdk 35
    ├── proguard-rules.pro
    └── src/main/
        ├── AndroidManifest.xml
        ├── java/ai/hermes/bot/MainActivity.kt  # WebView + HermesBridge
        ├── res/
        └── assets/
            ├── index.html
            ├── app.css
            └── app.js
```

## Implementation notes

- `HermesBridge.request(method, url, headersJson, body, callbackId)` uses
  `HttpURLConnection` on a background executor and calls back
  `window.HermesCallback(callbackId, ok, responseText, statusCode)` on the UI thread.
- The current API request is non-streaming (`stream:false`).
- Errors are surfaced in the chat as clearly-labelled error bubbles.
- Android hardware Back is forwarded to the in-app navigation stack; modals close first.

## Development roadmap

See [docs/FEATURE_EXPANSION_ROADMAP.md](../docs/FEATURE_EXPANSION_ROADMAP.md).
