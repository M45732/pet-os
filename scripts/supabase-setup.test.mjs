import { describe, expect, it } from 'vitest';
import { authSettings, pickKeys, projectProblem, smtpSettings } from './supabase-setup.mjs';

const project = { name: 'PetOS', region: 'eu-central-1', status: 'ACTIVE_HEALTHY' };

describe('supabase setup', () => {
  it('only accepts a ready PetOS project in the EU', () => {
    expect(projectProblem(project)).toBeNull();
    expect(projectProblem({ ...project, name: 'Other app' })).toMatch(/must contain "pet"/);
    for (const region of ['us-east-1', 'eu-west-2', 'eu-central-2']) {
      expect(projectProblem({ ...project, region })).toMatch(/EU region/);
    }
    expect(projectProblem({ ...project, status: 'COMING_UP' })).toMatch(/not ready/);
  });

  it('adds redirect URLs and keeps existing ones', () => {
    const s = authSettings(
      { site_url: LOCAL, uri_allow_list: 'https://x.example/cb' },
      'https://pet.example/',
    );
    expect(s.site_url).toBe('https://pet.example');
    expect(s.uri_allow_list.split(',')).toEqual([
      'https://x.example/cb',
      'https://pet.example/auth/callback',
      'http://localhost:3000/auth/callback',
      'petagent://auth/callback',
    ]);
    expect(s.mailer_otp_length).toBe(6);
  });

  it('keeps the configured site URL when none is given and refuses wildcards', () => {
    expect(authSettings({ site_url: 'https://pet.example' }, '').site_url).toBe(
      'https://pet.example',
    );
    expect(() => authSettings({}, 'https://*.example')).toThrow(/invalid site URL/);
  });

  it('refuses a partial SMTP configuration', () => {
    expect(smtpSettings({ SMTP_HOST: '' })).toBeNull();
    expect(() => smtpSettings({ SMTP_HOST: 'smtp.example' })).toThrow(/SMTP_PASS/);
  });

  it('prefers the new API keys over the legacy ones', () => {
    const legacy = [
      { name: 'anon', type: 'legacy', api_key: 'l1' },
      { name: 'service_role', type: 'legacy', api_key: 'l2' },
    ];
    expect(pickKeys(legacy)).toEqual({ publishableKey: 'l1', secretKey: 'l2' });
    const modern = [
      { name: 'default', type: 'publishable', api_key: 'n1' },
      { name: 'default', type: 'secret', api_key: 'n2' },
    ];
    expect(pickKeys([...legacy, ...modern])).toEqual({ publishableKey: 'n1', secretKey: 'n2' });
    expect(() => pickKeys([])).toThrow(/API key secrets/);
  });
});

const LOCAL = 'http://localhost:3000';
