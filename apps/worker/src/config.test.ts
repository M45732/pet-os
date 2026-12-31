import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { loadConfig } from './config';

const base = { SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'srk' };

describe('worker config', () => {
  it('defaults to the stub in development', () => {
    const c = loadConfig(base, 'host 1');
    expect(c.managed.provider).toBe('stub');
    expect(c.workerId).toMatch(/^host-1:\d+$/);
    expect(c.keks).toEqual([]);
  });

  it('checks the queue every second unless told otherwise', () => {
    expect(loadConfig(base, 'h').pollIntervalMs).toBe(1000);
    expect(loadConfig({ ...base, WORKER_POLL_MS: '5000' }, 'h').pollIntervalMs).toBe(5000);
    expect(() => loadConfig({ ...base, WORKER_POLL_MS: '0' }, 'h')).toThrow();
  });

  it('refuses the stub in production', () => {
    expect(() => loadConfig({ ...base, DEPLOYMENT_ENV: 'production' }, 'h')).toThrow(/stub/);
  });

  it('reads managed OpenRouter, prices and both KEKs', () => {
    const c = loadConfig(
      {
        ...base,
        DEPLOYMENT_ENV: 'staging',
        AI_MANAGED_PROVIDER: 'openrouter',
        OPENROUTER_API_KEY: 'sk-or',
        AI_MANAGED_PRICE_IN_PER_MTOK: '0.15',
        AI_MANAGED_PRICE_OUT_PER_MTOK: '0.6',
        CREDENTIALS_KEK: randomBytes(32).toString('base64'),
        CREDENTIALS_KEK_ID: 'k2',
        CREDENTIALS_KEK_PREVIOUS: randomBytes(32).toString('base64'),
        CREDENTIALS_KEK_PREVIOUS_ID: 'k1',
      },
      'h',
    );
    expect(c.managed).toMatchObject({
      provider: 'openrouter',
      apiKey: 'sk-or',
      pricing: { inputPerMTok: 0.15, outputPerMTok: 0.6 },
    });
    expect(c.keks.map((k) => k.id)).toEqual(['k2', 'k1']);
  });

  it('requires prices for a model other than the default', () => {
    const managed = { ...base, AI_MANAGED_PROVIDER: 'openrouter', OPENROUTER_API_KEY: 'k' };
    expect(() => loadConfig({ ...managed, AI_MANAGED_MODEL: 'big/expensive' }, 'h')).toThrow(
      /own prices/,
    );
    expect(() => loadConfig({ ...managed, AI_MANAGED_PRICE_IN_PER_MTOK: '1' }, 'h')).toThrow(
      /both/,
    );
    const ok = loadConfig(
      {
        ...managed,
        AI_MANAGED_MODEL: 'big/expensive',
        AI_MANAGED_PRICE_IN_PER_MTOK: '3',
        AI_MANAGED_PRICE_OUT_PER_MTOK: '15',
      },
      'h',
    );
    expect(ok.managed.pricing).toEqual({ inputPerMTok: 3, outputPerMTok: 15 });
  });

  it('reads OAuth clients only together with APP_URL and a KEK', () => {
    const kek = randomBytes(32).toString('base64');
    expect(
      loadConfig({ ...base, GOOGLE_OAUTH_CLIENT_ID: 'g', GOOGLE_OAUTH_CLIENT_SECRET: 's' }, 'h')
        .integrations,
    ).toBeNull();
    const c = loadConfig(
      {
        ...base,
        APP_URL: 'https://app.example',
        CREDENTIALS_KEK: kek,
        GOOGLE_OAUTH_CLIENT_ID: 'g',
        GOOGLE_OAUTH_CLIENT_SECRET: 's',
      },
      'h',
    );
    expect(c.integrations).toEqual({
      appUrl: 'https://app.example',
      google: { clientId: 'g', clientSecret: 's' },
      microsoft: null,
    });
  });
});
