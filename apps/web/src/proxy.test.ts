import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { apiCors } from './proxy';

const req = (method: string, origin?: string) =>
  new NextRequest('http://localhost:3000/api/v1/pet', {
    method,
    headers: origin ? { origin } : {},
  });

describe('proxy: API CORS', () => {
  it('answers a desktop preflight with 204 and CORS headers', () => {
    const res = apiCors(req('OPTIONS', 'http://tauri.localhost'));
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-origin')).toBe('http://tauri.localhost');
  });

  it('gives a foreign preflight no CORS headers', () => {
    const res = apiCors(req('OPTIONS', 'https://evil.example'));
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('adds CORS headers to desktop requests and passes them on', () => {
    const res = apiCors(req('GET', 'tauri://localhost'));
    expect(res.headers.get('x-middleware-next')).toBe('1');
    expect(res.headers.get('access-control-allow-origin')).toBe('tauri://localhost');
    expect(apiCors(req('GET')).headers.get('access-control-allow-origin')).toBeNull();
  });
});
