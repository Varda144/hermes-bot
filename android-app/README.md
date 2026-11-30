# Hermes Bot (Android)

A lightweight, installable Android chat client for a local **Hermes** agent. It is a
from-scratch Kotlin + WebView app (package `ai.hermes.bot`) — the original Grok Bot
APK is **not** patched or bundled. The UI is plain HTML/CSS/JS in `app/src/main/assets/`,
so there are no npm dependencies and no build-time secrets.

## What it does

- **Chat** — multiple local sessions, message bubbles, typewriter-style rendering of
  the agent reply, clear chat, send button.
- **Bots** — create/edit/delete bots with a name and system prompt, choose an active bot.
- **Routines** — local CRUD list with a **Run** button that sends the routine prompt as a
  chat message.
- **Memories** — local key/value notes CRUD.
- **Settings** — Base URL, API key, model name, and a **Test connection** button.
- Dark, responsive, Grok-like theme with a five-tab bottom bar.

All app data (sessions, bots, routines, memories, settings) is stored in the WebView's
`localStorage` on the phone. **No API key is stored in this repository.**

## 1. Enable the Hermes API server

On the machine running Hermes, start its OpenAI-compatible API server and note:

- its LAN IP (example: `10.103.186.248`)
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

1. Push this directory to a GitHub repository.
2. Go to **Actions → Build Hermes Bot APK → Run workflow** (the workflow also runs on
   every push).
3. The job checks out the code, installs JDK 17 (Temurin) and Gradle 8.7, uses the
   preinstalled Android SDK, and runs `gradle assembleDebug --no-daemon`.
4. Download the `hermes-bot-debug` artifact and unzip it to get `app-debug.apk`.

No signing keys or secrets are required; the output is a debug-signed APK.

## 3. Install and configure

1. Copy `app-debug.apk` to the phone and open it (enable *Install unknown apps* for the
   file manager/browser you use).
2. Open **Hermes Bot → Settings** and set:
   - **Base URL**: `http://10.103.186.248:8642/v1` (adjust host/port to your setup)
   - **API key**: your `API_SERVER_KEY` (sent as `Authorization: Bearer …`)
   - **Model**: `hermes-agent` (or whatever model id Hermes expects)
3. Tap **Test connection**. On success it shows the round-trip time; on failure it shows
   a readable error with a hint (wrong key, wrong URL, network unreachable, etc.).
4. Go to **Chat**, tap **New chat**, and start typing.

The app permits cleartext HTTP to LAN ranges (`10.0.0.0/8`, `192.168.0.0/16`,
`172.16.0.0/12`, `127.0.0.1`). For production, put Hermes behind HTTPS and point the
Base URL at the secure endpoint; cleartext credentials travel unencrypted over Wi-Fi.

## Project layout

```
android-app/
├── .github/workflows/build.yml   # CI build + artifact upload
├── build.gradle                  # root Gradle config (AGP 8.6.1)
├── settings.gradle
├── gradle.properties
└── app/
    ├── build.gradle              # applicationId ai.hermes.bot, minSdk 24, targetSdk 35
    ├── proguard-rules.pro
    └── src/main/
        ├── AndroidManifest.xml   # INTERNET, cleartext, network security config
        ├── java/ai/hermes/bot/MainActivity.kt  # WebView + HermesBridge
        ├── res/                  # theme, network security config, launcher icon
        └── assets/
            ├── index.html
            ├── app.css
            └── app.js
```

## Implementation notes

- `HermesBridge.request(method, url, headersJson, body, callbackId)` uses
  `HttpURLConnection` **synchronously on a background thread** and calls back
  `window.HermesCallback(callbackId, ok, responseText, statusCode)` on the UI thread.
- The API is non-streaming (`stream:false`); the UI animates the returned text with a
  typewriter effect to feel like streaming.
- Errors are surfaced in the chat as clearly-labelled error bubbles (no silent failures).
- Android hardware Back is forwarded to the in-app navigation stack; modals close first.
