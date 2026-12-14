# 0008 Credential encryption: application-level envelope encryption

- Status: Accepted
- Date: 2026-12-14

## Context

BYOK API keys and integration OAuth tokens must be stored encrypted and never reach clients (MVP criterion 18).

## Decision

- Envelope encryption in our server code: a random data key per secret (AES-256-GCM), wrapped by a key-encryption key (KEK). The KEK comes from an environment secret in the MVP (`CREDENTIALS_KEK`, base64, 32 bytes) with a key id so that keys can rotate; later a cloud KMS can wrap the data keys.
- Ciphertext, wrapped data key, nonce, key id and associated data (`user_id`, `provider`, `purpose`) are stored in `provider_connections` / `integration_credentials`. The AAD binds a ciphertext to its owner.
- Ciphertext lives in separate server-only tables (`provider_credentials`, `integration_secrets`) with a 1:1 key to the client-visible metadata rows (`provider_connections`, `integrations`). RLS filters rows, not columns, so the secret tables get no grants for `anon`/`authenticated` at all (`revoke all`), and only server routes and the worker (service role) read and decrypt them. An RLS test asserts that `authenticated` gets `permission denied` on these tables.

## Alternatives

- Supabase Vault: encryption inside Postgres, but decrypted secrets are readable to anyone with SQL access to the view, and key rotation is managed by Supabase (to be checked).
- pgcrypto with a key passed per query: the key travels into SQL logs.

## Consequences

We own key rotation (re-wrap job) and must keep the KEK out of logs. Implemented in Phase 5.
