# Hermes Bot — Android client for Hermes Agent

A lightweight, dependency-free Android app that connects to a Hermes Gateway running in Termux
Ubuntu. The UI is HTML/CSS/JS in `app/src/main/assets/`, hosted by a native Kotlin `Activity` that
provides networking, streaming, secure storage, speech and file access.

## Current feature set (v2)

- **Chat**: real SSE streaming from `POST /v1/chat/completions` (with non-streaming fallback),
  Markdown + fenced code with lightweight syntax highlighting, message edit/regenerate/stop/branch,
  reactions, copy/share, conversation search, attachments and a send queue.
- **Agents**: multiple profiles with system prompts, clone/switch/activate, status and local
  activity view; local group conversations using one configured model (clearly labelled).
- **Voice**: Android speech recognition (STT), text-to-speech (TTS), hands-free toggle, voice
  session history. Requires microphone permission; degrades gracefully if unavailable.
- **Skills / tools**: real `GET /v1/skills` and `GET /v1/toolsets`; local enable/disable; tool
  history; approval UI only for real run ids from `POST /v1/runs`.
- **Memory**: local key/value notes with search, edit, delete and change history; explicit
  "export to a Hermes session" via `POST /api/sessions` (not a true memory sync).
- **Automation**: `GET/POST /api/jobs` where available; local routines that run only while the
  app is open; execution status, enable/disable and failure history.
- **Browser / workspace / terminal**: real run/event views from `GET /v1/runs` and
  `/v1/runs/{id}/events`; file picking and preview; stop via `POST /v1/runs/{id}/stop`. No arbitrary
  shell execution from the phone.
- **Canvas / media**: local text workspace with export/share; media history only from real
  provider URLs. No fake generation.
- **Settings**: gateway URL, model, streaming toggle, theme (dark/light), notifications, privacy,
  JSON config export/import, connection test; API key stored with Android Keystore.

## Hermes Gateway setup (host / Termux Ubuntu)

1. Enable the OpenAI-compatible API server in `~/.hermes/.env`:

   ```dotenv
   API_SERVER_ENABLED=true
   API_SERVER_KEY=<generate with: openssl rand -hex 32>
   API_SERVER_HOST=0.0.0.0
   API_SERVER_PORT=8642
   ```

2. Restart and verify:

   ```sh
   hermes gateway restart
   curl -s http://127.0.0.1:8642/health
   ```

3. Bind only to a trusted LAN interface or firewall port 8642. The API grants host-user tool access.

## Build

GitHub Actions (`.github/workflows/build.yml`) builds a debug APK on push/manual dispatch:

- JDK 17 (Temurin), Gradle 8.7, Android SDK preinstalled on `ubuntu-latest`
- `gradle assembleDebug --no-daemon`
- artifact: `hermes-bot-debug` containing `app-debug.apk`

Download with:

```sh
gh run list
gh run download <RUN_ID> -n hermes-bot-debug
```

Install the debug APK on the phone (allow "unknown sources"). In the app, open **Settings**, set
Base URL to `http://<host-ip>:8642/v1`, paste the API key, choose the model, and run **Test connection**.

## Security notes

- No credentials are compiled into the app or committed to the repository.
- `android:allowBackup="false"` prevents the key from leaving the device via backup.
- Cleartext HTTP is restricted to private LAN ranges; use HTTPS for remote gateways.
- The API key is encrypted with an Android Keystore RSA key where available.

## Limitations

- No Compose / AndroidX dependencies: the WebView architecture was preserved for a 4 GB device and
  fast CI builds.
- Runs and jobs require the Gateway API server to expose those routes; unsupported capabilities show
  explicit empty/error states rather than simulated data.
- Local group conversations use a single Hermes model, not multiple backend agents.
- "Automation" schedules run only while the app process is alive.
- Media generation is only shown when a connected provider is configured on the host.
