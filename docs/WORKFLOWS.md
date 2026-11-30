# Workflow documentation — Grok Bot → Hermes mapping

Each workflow below is a static reconstruction from route names and adjacent bundle strings,
paired with the equivalent behavior implemented in the Hermes client. No runtime traces were
captured (no ADB provider on this host), so "observed" means observed in static artifacts only.

## 1. Launch and account bootstrap

**Original (observed strings/routes):** `/index.tsx` → `/onboarding.tsx` → `/add-account.tsx`;
`/api/auth/mobile-bootstrap`, `/api/auth/logout`, `AuthManagement/StartGrokBotCursorLoginContract`.
Cloud bot state and conversations are fetched from the backend after sign-in.

**Hermes equivalent:** App opens directly into chat list (no account screen). Endpoint, key and
model are entered in Settings and stored on-device. Connection status is checked with
`GET /v1/models`.

## 2. Start a chat

**Original:** `/new-chat.tsx` → `/chat/[agentId].tsx`; composer sends to backend; streamed
assistant tokens render in `/chat/[agentId]/thread.tsx`; errors surface in `/failures.tsx`.

**Hermes equivalent:** Chat tab → new chat → pick active bot → send. The client POSTs
`/v1/chat/completions` with `{model, messages, stream:false}` and `Authorization: Bearer <key>`.
The assistant message is appended with a typewriter reveal. Errors show the Hermes error text.

## 3. Create/edit a bot (agent)

**Original:** `/new-agent.tsx`, `/bot/[agentId]/edit`, `instructions`, `edit-avatar`,
`adjust-photo`, `suggestions`; persona/instructions are stored server-side.

**Hermes equivalent:** Bots tab → create bot with name + system prompt → select as active.
The system prompt becomes `messages[0]` with `role:"system"` on every request.

## 4. Routines

**Original:** `/bot/[agentId]/routines`, `routine/[routineId]`, `routine/[routineId]/history`,
`shared-routine/[automationId]`; routines are server-side automations with run history.

**Hermes equivalent:** Routines tab → create a named prompt → "Run" sends it as a user message in
the current chat. History is represented by the chat thread itself; no background scheduler is
implemented (see Limitations).

## 5. Memories

**Original:** `/chat/[agentId]/memories`, `/bot/[agentId]/shared-memories`,
`/settings/import-memory`.

**Hermes equivalent:** Memories tab → local key/value notes stored in `localStorage`; notes can be
injected into the system prompt. No server-side memory sync.

## 6. Connectors / plugins / MCP

**Original:** `/connector/[connector]`, `/connector/[connector]/setup`, `/mcp-app`,
`/settings/plugins/*`, `/bot/[agentId]/custom-mcp/[pluginId]`, `credential/*`,
`service-account/*`, `share-account/*`.

**Hermes equivalent:** Not reproduced in v1. Hermes Gateway already exposes tools and MCP from the
agent side; the mobile client does not configure them. Users manage toolsets on the host.

## 7. Canvas / documents / composer

**Original:** `/canvas`, `/canvas-share`, `/document`, `/bot/[agentId]/canvas`, `/composer-editor`,
`/chat/[agentId]/preview`.

**Hermes equivalent:** Not reproduced in v1. Rich artifacts are rendered as plain Markdown text.

## 8. Voice call

**Original:** `/chat/[agentId]/voice-call/[callId]`, `feedback`,
`GrokBotVoiceInteractionService`, `GrokBotRecognitionService`, foreground microphone service.

**Hermes equivalent:** Not reproduced in v1 (no speech stack in the lightweight client).

## 9. In-chat cards (travel/commerce/tasks)

**Original:** `/chat/[agentId]/hotel/*`, `car-rental/*`, `places/*`, `product/*`, `cart/*`,
`approval/[entryId]`, `task/[taskId]`, `form/[entryId]`.

**Hermes equivalent:** Not reproduced in v1; Hermes tool results appear as text in the chat thread.

## 10. Team bots and sharing

**Original:** `/team-bots/*`, `/search/team-bots`, `/bot/[agentId]/members`, `invite-teammates`,
`invite-by-email`, `/profile/[agentId]/*`.

**Hermes equivalent:** Not reproduced in v1. Hermes profiles can be used on the host instead.

## 11. Settings and security

**Original:** `/settings/*` (43 routes): account, appearance, language, devices, passkeys, vault,
plugins, data sharing, subscription, usage, texting.

**Hermes equivalent:** Settings tab exposes endpoint, API key, model and a connection test;
other preferences remain on the host Hermes config. No vault/passkey UI in v1.

## 12. Subscription, billing, OTA updates

**Original:** `/subscribe`, `/top-up`, `/monthly-limit`, `/usage`, `/settings/subscription`,
OTA manifest at `api2.cursor.sh/updates/sand-mobile/api/manifest`.

**Hermes equivalent:** Omitted — Hermes is self-hosted and free to run; no billing or OTA channel.

## Limitations of the port

- No background routine scheduler, voice, commerce cards, canvas, vault, passkeys, or OTA updates.
- Chat history is local to the device (`localStorage`), not synced with Hermes sessions.
- API key is stored in browser localStorage inside the WebView; suitable for a personal device only.
- The Gateway is bound to the LAN interface and protected by a bearer token; do not expose it publicly.
