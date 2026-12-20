# ADR 0025: Physical pet bodies and the device SDK

Status: Accepted (phase 10)

Date: 2026-12-20

## Context

Plan 30 (phase 10) lists a developer SDK, more devices and physical pet bodies. The device protocol (ADR 0016) assumes a signed-in app: registration and heartbeats carry the user's session plus the device token. A shelf display or plush has no browser to sign in, and should never hold the user's account session.

## Decision

1. **New platform `embedded`.** Embedded devices are bodies like any other: capabilities, permissions (sensors off by default), presence roles, disable and unpair from the devices page.
2. **Pairing by one-time code.** The signed-in user creates a code (10 characters, 50 random bits, valid 10 minutes, single use, at most 5 open; only the hash is stored in `device_pairing_codes`). The device sends the code with its own 32-byte secret to `POST /api/v1/devices/pair`; `app_device_pair` registers it for the code's owner in one transaction. Same answer for unknown, used and expired codes.
3. **Token-only authentication for embedded devices.** `POST /devices/body/heartbeat` and `GET /devices/body/pet` accept the device token (`x-device-token`) without a session; `app_device_owner` returns the owner only for `embedded` devices, so app devices keep their session binding. The body gets the owner's pet view only while the device is active and `render.pet` is granted.
4. **SDK `@pet-agent/device-sdk`** (framework-free TypeScript, `fetch` + Web Crypto): `pair`, `heartbeat`, `state`, a `runBody` loop that keeps sequence numbers growing and stops when revoked, `faceFor` (ASCII faces for character displays), and `pet-body-sim`, a terminal body as reference. Microcontrollers implement the same three HTTP calls (docs/PHYSICAL_BODIES.md).
5. **No actuators in protocol v1.** Bodies render and may report touch. Motors, speakers with AI voice or cameras need their own capabilities, permissions and a safety review first.

## Alternatives

- Device code flow with the user's session on the device (OAuth device grant): gives the device an account session, which can do far more than show the pet.
- Local-network pairing through the phone (BLE/mDNS): needs native code on every platform; can come later on top of the same code exchange.

## Consequences

- Unpairing an embedded device is immediate (its token stops working); there is no session to end.
- Third-party skill marketplace, signed skill manifests and sandboxing are a separate decision (not part of this SDK).
