# Open-source evaluation

Method on 2026-12-14: repository metadata via the GitHub search API (licence as detected by GitHub, last push, stars, archived flag). **Source code, licence files at a pinned commit and security history were not reviewed yet**; those columns say "not reviewed". A deep review is issue `P0-07`.

| Repository | Exists | Licence (GitHub) | Last push | Stars | Relevance | Decision |
|---|---|---|---|---|---|---|
| moeru-ai/airi | yes | MIT | 2026-12-14 | ~52k | self-hosted AI companion (web, desktop), realtime voice, game playing | study architecture of desktop pet + character runtime; no code reuse planned; check bundled models/assets licences separately (Live2D/VRM) |
| kiyotakali/Miru | yes | Apache-2.0 | 2026-10-13 | ~0.2k | AI companion with desktop pet, long-term memory, multi-device sync | study memory and sync design; small project, maintenance risk |
| SeakMengs/WindowPet | yes | MIT | 2025-04-11 | ~0.7k | Tauri + React overlay pet app | strongest reference for phase 3 (transparent window, click-through); last push > 1 year → low maintenance; check bundled sprite licences |
| realstreetsmartnyc/smart-pet-agent | **not found** (search API: does not exist or not visible) | – | – | – | – | removed from evaluation |
| mastra-ai/mastra | yes | NOASSERTION (mixed: Apache-2.0 core, Enterprise License in `ee/` per plan) | 2026-12-14 | ~30k | agent framework | preferred (ADR 0006), `ee/` excluded, verify licence files at pinned commit |
| openclaw/openclaw | yes | MIT | 2026-12-14 | ~396k | personal AI agent ("any OS, any platform") | research only (O-8); skill-marketplace security incidents to be reviewed for threat model |
| letta-ai/letta | yes | Apache-2.0 | 2026-10-18 | ~26k | stateful agents with memory | reference for memory engine design; not integrated (separate server, Python) |

## Rules applied
- Permissive licences preferred; AGPL/SSPL/use-restricted licences only with owner approval.
- Assets, models, voices and sounds checked separately.
- Adopted components go to `THIRD_PARTY_NOTICES.md`. None adopted so far.
- No full fork without ADR.
