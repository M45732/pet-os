# Device protocol

Status: implemented (phase 4), protocol version 1. Decisions: [ADR 0016](adr/0016-presence-and-device-protocol.md).
Code: schemas in `packages/protocol/src/device.ts`, engine and client session in `packages/core/src/presence`, API in `apps/web/src/lib/api/device-handlers.ts`, SQL in `supabase/migrations/20261219120000_phase4_devices.sql`.

## 1. Device registration and capabilities

Every signed-in client (web tab, mobile app, desktop app) registers itself once per user as a **device**, a possible body of the pet.

`POST /api/v1/devices` (command `device.register`, idempotency key required):

```json
{
  "platform": "windows",
  "name": "Desk",
  "clientVersion": "0.1.0",
  "protocolVersions": { "min": 1, "max": 1 },
  "capabilities": ["render.pet", "render.overlay", "input.touch"],
  "secret": "<32 random bytes, base64url, 43 chars>"
}
```

- The **client generates the secret** and keeps it in its secure store (desktop: OS credential store; mobile: Keychain/Keystore via `expo-secure-store`; web: `localStorage`, same exposure as the session). The server stores only `sha256(secret)`; responses never contain it. Because the secret is part of the request, a retried registration with the same key is an exact replay.
- Server-side the device gets a random UUID. The Supabase auth session that registered it (`session_id` claim) is stored, and every heartbeat updates it to the session of the current request (a device keeps its token across sign-out and sign-in), so unpairing ends the session the device uses now.
- At most 20 devices per account (`P0429`, API `409 too_many_devices`).
- Platforms: `web`, `windows`, `macos`, `linux`, `ios`, `android`. Capabilities: the list in plan section 13 (`CAPABILITIES` in the protocol package).

What each client reports today:

| Client  | Capabilities                                                              |
| ------- | ------------------------------------------------------------------------- |
| Web     | `render.pet`, `input.touch`, `action.show_notification`                   |
| Mobile  | `render.pet`, `input.touch`, `action.show_notification`                   |
| Desktop | `render.pet`, `render.overlay`, `input.touch`, `action.show_notification` |

## 2. Permissions vs capabilities

- A **capability** is what the device can technically do (reported by the client). A **permission** is what the user allows (`device_permissions`). The server checks both separately: `isAllowed(device, c)` = capability reported **and** permission granted.
- Defaults at registration: rendering (`render.*`) and `input.touch` granted; every sensor, voice, keyboard activity and action capability **off** until the user enables it.
- A permission can only be set for a capability the device reported (`400 capability_missing`; SQL rejects it too).
- A device carries the pet only when it is enabled, online and allowed `render.pet`.

`PATCH /api/v1/devices/{id}` (command `device.update`): `name`, `priority` (0..100, default 50), `enabled`, `permissions` (partial map). Disabling the primary device or withdrawing `render.pet` moves the pet at once.

## 3. Heartbeats, presence leases, timeouts

`POST /api/v1/devices/heartbeat` with the user's session **and** `x-device-token: <deviceId>.<secret>`:

```json
{ "seq": 1766138400000, "foreground": true, "userActive": false, "protocolVersion": 1 }
```

- `foreground`: the pet can be seen on this device now (web: any tab of this browser visible; mobile: app active; desktop: not in gaming mode). All tabs of one browser share one device key, so each tab publishes its visibility and last input in `localStorage` and every heartbeat sends the combined view (`combineTabSignals`; entries older than 3 heartbeat intervals are ignored).
- `userActive`: the user interacted with the pet app within the activity window. No OS-wide activity is needed or used (iOS cannot provide it, plan section 14).
- `capabilities` (optional, phase 6, ADR 0018): what the installed app can do now. The server replaces the device's capability list; new capabilities get the default permission (`DEFAULT_GRANTED`), permissions the user already chose are never changed, and permissions of removed capabilities stay as recorded. Older clients omit the field and nothing changes.
- `activeAgoMs` (optional, with `userActive`): milliseconds since that interaction (≤ activity window). The server dates `last_activity_at` back by this much and never moves it backwards, so the window counts once from the real interaction, not again from the heartbeat.
- Several tabs of one browser start at the same time: the load-register-save step runs under a Web Lock per user, so they adopt one device identity. Answers to requests sent before a sign-out or account switch are ignored (they cannot sign out the next account).
- `seq` must be larger than the last accepted one (replay protection, `409 heartbeat_replayed`). Clients use `max(last + 1, Date.now())`, so it keeps growing across restarts without storage.
- Unknown device or wrong secret: `403 device_unknown` (same answer for both). Clients then forget their key and stop (they never re-register on their own).
- The response carries this device's view (with its role), the presence and `nextHeartbeatMs`.

Default values (`PRESENCE_TIMING`):

| Setting            | Value                    | Meaning                                                                                        |
| ------------------ | ------------------------ | ---------------------------------------------------------------------------------------------- |
| Heartbeat interval | 30 s                     | while the app runs; plus an immediate beat on visibility/activity change                       |
| Online TTL / lease | 75 s                     | a device without a heartbeat for longer is offline; the primary's lease is `lastSeenAt + 75 s` |
| Activity window    | 120 s                    | `userActive` counts this long                                                                  |
| Client backoff     | 30 s doubling, max 5 min | on network or server errors                                                                    |

## 4. Primary body selection and conflict resolution

The presence engine (`resolvePresence`) is pure and deterministic; tests run on a simulated clock.

1. **Manual choice wins** (`PUT /api/v1/presence` with `{ "deviceId": "…" }`, command `presence.select`) while that device is eligible. It is kept while the device is offline (the pet goes elsewhere and returns) and dropped when the device is disabled, loses `render.pet` or is removed. `{ "deviceId": null }` returns to automatic choice. Only an eligible device can be chosen (`409 device_unavailable`).
2. **Automatic:** engagement tier = `foreground` (1) + recent activity (1). The current body keeps the pet unless another eligible device has a **strictly higher** tier (no ping-pong between two devices in use). Without a current body the best device wins by tier, then priority, then latest activity, then latest heartbeat, then device id.
3. No eligible device: the pet is **home** (`primaryDeviceId: null`).

States per device: `primary`, `secondary` (online, shows the synchronised state), `offline`.

Writes: the API computes the new presence and commits it with optimistic concurrency on `presence_sessions.version` (`P0410` → re-read, re-resolve, at most 3 attempts). The commit locks the pet row first, so even the very first commit for a pet (no `presence_sessions` row yet) is serialised; the upsert only overwrites the expected version. Every change inserts a `device.presence.changed` event; its broadcast on `pet:<id>` carries `presenceVersion` (and `stateVersion: 0`, so pet clients do not refetch the pet). Clients answer the hint with an immediate heartbeat.

Reads (`GET /api/v1/devices`, `GET /api/v1/presence`) evaluate lazily at `now`, so a primary that timed out shows as gone at once, even before any device writes.

```mermaid
sequenceDiagram
  participant PC as Desktop (primary)
  participant API
  participant DB as Postgres
  participant Phone
  Phone->>API: heartbeat seq, foreground, userActive
  API->>DB: app_device_heartbeat (token hash, seq)
  DB-->>API: snapshot (devices, permissions, presence)
  API->>API: resolvePresence → phone more engaged
  API->>DB: app_commit_presence (expected version)
  DB-->>PC: realtime hint device.presence.changed
  DB-->>Phone: realtime hint
  API-->>Phone: role primary (arrive animation)
  PC->>API: heartbeat
  API-->>PC: role secondary (depart animation, overlay hides)
```

Travel animation (`travelOf`): the device that becomes primary plays **arrive**, the device that loses it plays **depart** (1.6 s, none with reduced motion). The desktop overlay hides while the pet is on another device (even before that device's name is loaded) and whenever the user withdrew `render.overlay` for it; the tray and panel offer "Call pet here".

A `revoked` answer (device unpaired elsewhere) is terminal for the session object: `start()` does nothing afterwards, and web, mobile and desktop end their local sign-in session, so no screen can register the device again until the user signs in anew.

## 5. Signed, single-use local action instructions

First use: PC control from the web (ADR 0031, `packages/protocol/src/pc.ts`). A command is bound to one Windows device with the capability and permission `action.execute_approved_task`, expires after 90 s and is claimed once. It is **not signed**: the PC's native part fetches it itself over TLS from a compiled-in address (`POST /devices/pc-commands/claim`), with session and device token. The claim names the session of the browser that sent the command; the PC runs it only if the user allowed that browser there once, otherwise it reports `browser_new` or `browser_refused`. Progress goes to `POST /devices/pc-commands/<id>/report` every 2 s; the answer carries `stop` and the user's answer to an open question.

For instructions that pass through other parties the plan stays: an instruction is bound to one device and one allowed action type, carries a nonce and an expiry, is signed by the server and accepted once (see ADR 0009 for the runner side). No generic remote shell.

## 6. Protocol versioning and negotiation

- Registration sends the range the client speaks; the server picks the highest common version (`negotiateProtocol`) or answers `426 unsupported_protocol`.
- Every heartbeat names its version; versions outside `MIN_DEVICE_PROTOCOL_VERSION..DEVICE_PROTOCOL_VERSION` get `426`. Clients show "please update" and stop beating.
- Bump `DEVICE_PROTOCOL_VERSION` on breaking changes; keep the old version accepted until clients have updated.

## 7. Unpairing and revocation

`DELETE /api/v1/devices/{id}` (command `device.revoke`) deletes the device (secret gone, capabilities and permissions cascade, presence references cleared) and the Supabase auth session it last sent a heartbeat with (or registered with), which revokes that session's refresh tokens. Access tokens already issued remain valid until they expire (Supabase default 1 h) but can no longer act as the device. The removed client gets `403 device_unknown` on its next heartbeat and signs out locally. Deleting `auth.sessions` rows is verified on the plain-Postgres stubs only; check it on a hosted Supabase project (see `docs/PROGRESS.md`).

## 8. Embedded devices (phase 10, ADR 0025)

Devices without a sign-in (physical pet bodies) use platform `embedded`. They pair with a one-time code the signed-in user creates (`POST /api/v1/devices/pairing-codes`, 10 minutes, single use) and redeem it at `POST /api/v1/devices/pair` with their own secret. Afterwards they authenticate with the device token only: `POST /api/v1/devices/body/heartbeat` (same body and replay rules as section 3) and `GET /api/v1/devices/body/pet` (the pet view while active and `render.pet` is granted). App devices keep the session binding of section 7; token-only calls are refused for them. Details: `docs/PHYSICAL_BODIES.md`.
