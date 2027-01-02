# Architecture Decision Records

Each decision is one file `NNNN-title.md` with: Status, Date, Context, Decision, Alternatives, Consequences.
Status values: `Proposed`, `Accepted`, `Superseded by NNNN`, `Deprecated`.
External facts carry a source and a check date; unchecked facts are marked "unverified".

| #                                                        | Title                                                                                | Status               |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------ | -------------------- |
| [0001](0001-record-architecture-decisions.md)            | Record architecture decisions                                                        | Accepted             |
| [0002](0002-workspace-manager.md)                        | Workspace manager: pnpm workspaces                                                   | Accepted             |
| [0003](0003-data-access.md)                              | Data access: Supabase SDK + SQL migrations, no ORM                                   | Accepted             |
| [0004](0004-realtime-variant.md)                         | Realtime: Broadcast from Database on private channels                                | Accepted             |
| [0005](0005-job-queue.md)                                | Job queue: own Postgres table with leases and `SKIP LOCKED`                          | Accepted             |
| [0006](0006-agent-framework.md)                          | Agent framework: Mastra core behind our own policy layer                             | Superseded by 0017   |
| [0007](0007-renderer-and-animation-format.md)            | Pet renderer and platform-neutral animation manifest                                 | Accepted             |
| [0008](0008-credential-encryption.md)                    | Credential encryption: application-level envelope encryption                         | Accepted             |
| [0009](0009-runner-protocol.md)                          | Personal Runner protocol                                                             | Accepted             |
| [0010](0010-commands-and-write-path.md)                  | Commands as the only write path                                                      | Accepted             |
| [0011](0011-i18n.md)                                     | Shared i18n package without framework dependency                                     | Accepted             |
| [0012](0012-engines-inside-core.md)                      | Engines start as modules in `packages/core`                                          | Accepted             |
| [0013](0013-database-tests-on-plain-postgres.md)         | RLS tests on plain PostgreSQL with Supabase stubs                                    | Accepted             |
| [0014](0014-life-engine-determinism.md)                  | Life engine: epoch-aligned steps with per-step seeds                                 | Accepted             |
| [0015](0015-desktop-client.md)                           | Desktop client: Tauri 2 with a hub window                                            | Accepted             |
| [0016](0016-presence-and-device-protocol.md)             | Presence engine and device protocol                                                  | Accepted             |
| [0017](0017-own-agent-loop.md)                           | Own minimal agent loop instead of Mastra                                             | Accepted             |
| [0018](0018-mobile-system-integration.md)                | Mobile system integration: expo-widgets, local module, capability sync               | Accepted             |
| [0019](0019-skill-engine-and-tool-policy.md)             | Skill engine with manifests, server-side tool policy, own tool loop and MCP client   | Accepted             |
| [0020](0020-calendar-and-mail-integrations.md)           | Google Calendar (read-only) and Outlook mail metadata as MVP integrations            | Accepted             |
| [0021](0021-evolution-inventory-adventures.md)           | Evolution, inventory, adventures and achievements                                    | Accepted             |
| [0022](0022-asset-pipeline-v2.md)                        | Asset pipeline v2: species, stage parts, slot composition                            | Accepted             |
| [0023](0023-billing-and-entitlements.md)                 | Billing: entitlements table, Stripe (web) and RevenueCat (stores), owner switch      | Accepted             |
| [0024](0024-social-engine.md)                            | Social engine: opt-in friend codes, visits, play dates, gifts, moderation            | Accepted             |
| [0025](0025-physical-bodies-and-device-sdk.md)           | Physical pet bodies: pairing codes, device-token auth, device SDK                    | Accepted             |
| [0026](0026-subscription-integrations-and-pet-pods.md)   | Subscription integrations and Managed Pet Pods stay concepts until provider approval | Accepted             |
| [0027](0027-hosted-supabase-setup-workflow.md)           | Hosted Supabase is set up by a manual GitHub workflow                                | Accepted             |
| [0028](0028-desktop-pc-control.md)                       | PC control prototype: winapp behind a native confirmation                            | Accepted (prototype) |
| [0029](0029-chatgpt-plan-on-the-desktop.md)              | ChatGPT plan on the desktop: free sentences for PC control                           | Accepted (prototype) |
| [0030](0030-sign-in-code-from-the-web-app.md)            | Sign-in code for other apps, shown in the web app                                    | Accepted             |
| [0031](0031-pc-control-from-the-web.md)                  | PC control from the web: commands from the browser, run by the Windows app           | Accepted (prototype) |
| [0032](0032-levels-of-trust-for-pc-control.md)           | Levels of trust for PC control: always, critical, full                               | Accepted (prototype) |
| [0033](0033-installable-web-app.md)                      | Installable web app first, native phone apps later                                   | Accepted             |
| [0034](0034-chat-replies-with-the-chatgpt-plan.md)       | Chat replies with the ChatGPT plan on the user's PC                                  | Accepted (prototype) |
| [0035](0035-mcp-servers-on-the-desktop.md)               | MCP servers on the desktop: found in other apps, allowed one by one                  | Accepted (prototype) |
| [0036](0036-one-input-for-chat-and-pc-tasks.md)          | One input for the chat and PC tasks, also at the pet                                 | Accepted (prototype) |
| [0037](0037-one-conversation-for-chat-and-pc-tasks.md)   | One conversation for the chat and PC tasks                                           | Accepted (prototype) |
| [0038](0038-conversations-and-assistant-ui.md)           | Conversations, and assistant-ui in all apps                                          | Accepted             |
| [0039](0039-settings-pages-shared-by-web-and-desktop.md) | Settings pages shared by web and desktop                                             | Accepted             |
| [0040](0040-reading-aloud-with-a-local-voice.md)         | Reading replies aloud: local voice on Windows, voice of the device elsewhere         | Accepted             |
| [0041](0041-pc-tasks-ask-back-and-fold.md)               | PC tasks ask back, and stand folded in the conversation                              | Accepted (prototype) |
| [0042](0042-suggested-next-message.md)                   | A suggestion for the next message, and a chat that fits the phone                    | Accepted             |
