import { describe, expect, it } from 'vitest';
import { DESKTOP_ORIGINS, allowedOrigins, corsHeaders } from './cors';

describe('API CORS for the desktop app', () => {
  it('allows the Tauri origins and configured extras only', () => {
    const allowed = allowedOrigins(' http://localhost:1420 , javascript:alert(1), https://a.b/c ');
    for (const o of DESKTOP_ORIGINS) expect(allowed.has(o)).toBe(true);
    expect(allowed.has('http://localhost:1420')).toBe(true);
    expect(allowed.has('javascript:alert(1)')).toBe(false);
    expect(allowed.has('https://a.b/c')).toBe(false);
  });

  it('echoes an allowed origin without credentials', () => {
    const h = corsHeaders('http://tauri.localhost', allowedOrigins(undefined));
    expect(h?.['access-control-allow-origin']).toBe('http://tauri.localhost');
    expect(h?.['access-control-allow-headers']).toContain('idempotency-key');
    expect(h?.['access-control-allow-headers']).toContain('authorization');
    expect(h).not.toHaveProperty('access-control-allow-credentials');
    expect(h?.vary).toBe('Origin');
  });

  it('sends nothing for unknown or missing origins', () => {
    const allowed = allowedOrigins(undefined);
    expect(corsHeaders('https://evil.example', allowed)).toBeNull();
    expect(corsHeaders(null, allowed)).toBeNull();
    expect(corsHeaders('null', allowed)).toBeNull();
  });
});
