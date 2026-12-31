import { offlinePage } from '@/lib/pwa/offline-page';

export const dynamic = 'force-static';

/** Stored by the service worker (`public/sw.js`) for times without a connection. */
export function GET() {
  return new Response(offlinePage(), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}
