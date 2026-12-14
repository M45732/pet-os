declare const brand: unique symbol;

/** Nominal typing for ids so a PetId cannot be passed where a UserId is expected. */
export type Brand<T, B extends string> = T & { readonly [brand]: B };

export type UserId = Brand<string, 'UserId'>;
export type PetId = Brand<string, 'PetId'>;
export type DeviceId = Brand<string, 'DeviceId'>;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}

export function asUserId(value: string): UserId {
  if (!isUuid(value)) throw new TypeError('invalid user id');
  return value as UserId;
}
