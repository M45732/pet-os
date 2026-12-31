import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { allowedOrigins, corsHeaders } from './lib/api/cors';

/**
 * Next.js 16 `proxy`:
 * - `/api/*`: CORS for the desktop app (Bearer token only, ADR 0015);
 * - pages: refreshes the Supabase session cookie on navigation.
 */
export async function proxy(request: NextRequest) {
  if (request.nextUrl.pathname.startsWith('/api/')) return apiCors(request);

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  let response = NextResponse.next({ request });
  if (!url || !key) return response;

  const supabase = createServerClient(url, key, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (toSet) => {
        for (const { name, value } of toSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of toSet) response.cookies.set(name, value, options);
      },
    },
  });
  await supabase.auth.getUser();
  return response;
}

export function apiCors(request: NextRequest): NextResponse {
  const headers = corsHeaders(
    request.headers.get('origin'),
    allowedOrigins(process.env.API_CORS_ORIGINS),
  );
  if (request.method === 'OPTIONS') {
    // Preflight: answer here; a disallowed origin gets no CORS headers and is blocked by the browser.
    return new NextResponse(null, { status: 204, headers: headers ?? {} });
  }
  const response = NextResponse.next({ request });
  if (headers) for (const [k, v] of Object.entries(headers)) response.headers.set(k, v);
  return response;
}

export const config = {
  // Static files of the installable app need no session.
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|manifest.webmanifest|sw.js|offline.html|icons/|icon.png|apple-icon.png).*)',
  ],
};
