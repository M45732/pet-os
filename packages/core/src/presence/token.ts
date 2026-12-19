import { DeviceSecretSchema, UuidSchema } from '@pet-agent/protocol';

/** Device token sent in the `x-device-token` header: `<deviceId>.<secret>`. */
export function formatDeviceToken(deviceId: string, secret: string): string {
  return `${deviceId}.${secret}`;
}

export function parseDeviceToken(
  header: string | null | undefined,
): { deviceId: string; secret: string } | null {
  if (!header || header.length > 100) return null;
  const dot = header.indexOf('.');
  if (dot < 0) return null;
  const id = UuidSchema.safeParse(header.slice(0, dot));
  const secret = DeviceSecretSchema.safeParse(header.slice(dot + 1));
  return id.success && secret.success ? { deviceId: id.data, secret: secret.data } : null;
}

/** base64url without padding of 32 random bytes (pass crypto.getRandomValues or similar). */
export function encodeDeviceSecret(bytes: Uint8Array): string {
  if (bytes.length !== 32) throw new Error('device secret needs 32 random bytes');
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let out = '';
  let buffer = 0;
  let bits = 0;
  for (const b of bytes) {
    buffer = (buffer << 8) | b;
    bits += 8;
    while (bits >= 6) {
      bits -= 6;
      out += alphabet[(buffer >> bits) & 63];
    }
    buffer &= (1 << bits) - 1;
  }
  if (bits > 0) out += alphabet[(buffer << (6 - bits)) & 63];
  return out;
}
