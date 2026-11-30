# Feature inventory — Grok Bot 1.27.0

Source: 199 exact route-file strings extracted from `assets/index.android.bundle` (`routes.json`).
These are statically observed route identifiers. Presence of a string does not prove reachability,
and the app's route table may contain more dynamically constructed routes.

## Summary by area

| Area | Routes | What it covers |
|---|---:|---|
| Settings | 43 | Account, appearance, language, devices, passkeys, vault, plugins, notifications, usage, subscription, data sharing, texting |
| Bot profile | 40 | Per-agent editing, skills, routines, members, credentials, canvas, memories, analytics, sharing |
| Bot workspace | 36 | Per-agent chat-adjacent tools, skill/credential/routine editors, Slack, library, team management |
| Cross-cutting | 33 | Voice calls, canvas/documents, connectors/MCP, vault, subscription, onboarding, search helpers |
| Chat & in-chat cards | 31 | Thread view plus rich result cards (places, hotels, products, tasks, approvals, voice calls) |
| Core navigation | 11 | Home, new chat/agent/task, onboarding, share target, image viewer, failures |
| Search / team bots | 5 | Search hub, team bot directory |

## Core navigation (11)

`/index.tsx`, `/home.tsx`, `/onboarding.tsx`, `/new-chat.tsx`, `/new-agent.tsx`,
`/new-task.tsx`, `/choose-main-agent.tsx`, `/add-account.tsx`, `/agent-invite.tsx`,
`/share-target.tsx`, `/image-viewer.tsx`, `/app-review.tsx`, `/failures.tsx`,
`/tray-error.tsx`, `/manage-on-web.tsx`, `/privacy-webview.tsx`, `/commerce-webview.tsx`,
`/top-up.tsx`, `/subscribe.tsx`, `/monthly-limit.tsx`, `/usage-reset.tsx`,
`/unify-free-reset.tsx`, `/training-opt-in-upsell.tsx`, `/pick-task-bot.tsx`, `/tasks.tsx`.

Workflow: launch → onboarding/account gate → home with agent list → new chat or new agent →
chat thread; secondary entry points are share sheet, app-review, web management, and subscription flows.

## Chat & in-chat cards (31)

Base: `/chat/[agentId].tsx`, `/chat/[agentId]/thread.tsx`, `/chat/[agentId]/message.tsx`,
`/chat/[agentId]/preview.tsx`, `/chat/[agentId]/memories.tsx`, `/chat/[agentId]/memo.tsx`.

Rich cards / sub-flows: `approval/[entryId]`, `task/[taskId]`, `form/[entryId]`,
`cloud-agent/[bcId]`, `voice-call/[callId]` (+ `feedback`), `places/[entryId]`,
`place/[entryId]`, `place-directions/[entryId]`, `hotels/[entryId]`, `hotel/[entryId]`,
`car-rental/[entryId]`, `car-rental-location/[entryId]`, `products/[entryId]`,
`product/[entryId]`, `similar/[entryId]`, `try-on/[entryId]`, `cart/*`,
`report.tsx`, `new-card.tsx`, `new-contact.tsx`, `image-stack.tsx`.

Workflow: user types in composer → message posted to backend → assistant stream rendered in
thread → optional tool/approval card → user approves or edits → result card (place, product,
task, document) → follow-up in same thread. Voice call is a parallel real-time path with feedback.

## Bot workspace — `/bot/[agentId]` (36)

Chat-adjacent configuration: `index`, `edit`, `instructions`, `suggestions`, `edit-avatar`,
`adjust-photo`, `share`, `library`, `document`, `canvas`, `coding`, `analytics`, `learnings`,
`skills`, `new-skill`, `skill/[skillName]`, `add-skill`, `routines`,
`routine/[routineId]`, `routine/[routineId]/history`, `shared-routine/[automationId]`,
`service-accounts`, `service-account/[pluginId]`, `custom-mcp/[pluginId]`,
`credential/[pluginId]`, `add-credential`, `choose-credential/[pluginId]`,
`share-account/[pluginId]`, `slack`, `members`, `add-member`, `invite-teammates`,
`invite-by-email`, `meetings`.

Workflow: open bot → edit identity/instructions → add skills and connectors → configure routines →
invite members → use bot in chat; analytics/learnings provide feedback loops.

## Bot profile — `/profile/[agentId]` (40)

Mirrors most bot-workspace screens plus `choose-main-agent`, `bot-template-details/[shareId]`,
`canvas-share`, `shared-memories`, `shared-routine`, `passkeys`, `service-accounts`, and
`routine` history. Workflow: profile hub → edit persona/capabilities → share template or invite →
review shared memories/routines.

## Settings (43)

Account & identity: `account`, `data-sharing`, `timezone`, `language`, `appearance`, `haptics`,
`notification-sound`, `permissions`, `selfie`, `feedback`.

Security: `passkeys/*`, `vault`, `vault/*`, `vault/new/*`, `vault-cards`, `link-phone`.

Devices & agents: `devices/*`, `agent-computer`, `link-phone`, `manage-webview`.

Automation & integrations: `plugins/*`, `auto-review`, `auto-review-rule`, `import-memory`,
`texting`, `slack-account`, `email`, `messages`, `onepassword`, `yours`, `shelf/[shelf]`.

Monetization: `subscription`, `usage`, `invite-teammates`.

Workflow: settings hub → select category → change value → backend persists → UI updates; vault and
passkey flows add biometric confirmation.

## Cross-cutting (33)

`/connector/[connector]`, `/connector/[connector]/setup`, `/mcp-app`, `/device-tool/[key]`,
`/canvas`, `/canvas-share`, `/document`, `/composer-editor`, `/skill/[workflowId]`,
`/bonfire.tsx`, `/settings/agent-computer.tsx`, `/voice-call/*`, `/search/*`,
`/team-bots/*`, `/settings/plugins/*`, `/settings/vault/*`.

## Search and team bots (5)

`/search/_layout`, `/search/index`, `/search/team-bots`, `/team-bots/_layout`, `/team-bots/index`.
Workflow: search → filter people/bots/team bots → open bot profile or chat.

## Coverage notes

- Route strings were identified by exact match of `*.tsx` path literals in the raw bundle.
- Feature behavior beyond route names was inferred from adjacent UI strings where noted; no runtime
  observation was performed, and no device/emulator was available (no `adb` on this host).
