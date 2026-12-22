# Physical pet bodies (phase 10)

ADR 0025. A body is a small device of its own (shelf display, e-ink frame, plush with a screen). It shows the pet; it does not sign in.

## Flow

1. The user opens **Devices → Pet body → Create pairing code** and gets `XXXXX-XXXXX` (10 minutes, single use).
2. The body creates 32 random bytes as its secret (base64url, 43 characters) and calls
   `POST /api/v1/devices/pair` with `{ code, name, clientVersion, protocolVersions: {min: 1, max: 1}, capabilities, secret }` → `201 { deviceId, protocolVersion }`.
3. From then on every request carries `x-device-token: <deviceId>.<secret>`:
   - `POST /api/v1/devices/body/heartbeat` every 30 s with `{ seq, foreground, userActive, protocolVersion: 1 }`. `seq` must grow (milliseconds since epoch work).
   - `GET /api/v1/devices/body/pet` → `{ pet, role, away, nextPollMs }`. `pet` is the same `PetView` the apps get, or null while the device is disabled or `render.pet` is off.
4. `403 device_unknown`: the user removed the body; pair again.

Capabilities: report what the hardware can do. `render.pet` and `input.touch` are granted by default; sensors stay off until the user turns them on in the app.

## SDK and reference body

`packages/device-sdk` (`@pet-agent/device-sdk`): `createBodyClient`, `runBody`, `faceFor`. Reference: `pnpm --filter @pet-agent/device-sdk build`, then

```sh
node packages/device-sdk/dist/pet-body-sim.js pair https://<app> ABCDE-FGHJK "Shelf"
node packages/device-sdk/dist/pet-body-sim.js run https://<app>
```

## Microcontrollers (guidance, not tested on hardware)

- HTTPS only, with certificate validation (ESP32: `esp_crt_bundle`). No plain HTTP fallback.
- Keep the secret in encrypted flash or a secure element; never print it.
- Use a real-time clock or NTP for `seq`, or persist the last value and add one.
- Back off on errors (double the wait up to 2 minutes).
- No actuators in protocol v1: motors, cameras and microphones need a new capability and a safety review.

## Not done

No run on real hardware (no device here); the SDK and the terminal body are tested against the API handlers and the real SQL functions.
