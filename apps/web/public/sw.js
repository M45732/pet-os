/* global self, caches */
// Offline page for the installed web app (ADR 0032). It caches nothing but that
// page: no API answers and no signed-in pages are ever stored on the phone.
const CACHE = 'pet-offline-v1';
const OFFLINE_URL = '/offline';

const store = () =>
  caches.open(CACHE).then((cache) => cache.add(new Request(OFFLINE_URL, { cache: 'no-cache' })));

self.addEventListener('install', (event) => {
  event.waitUntil(store().then(() => self.skipWaiting()));
});

// Sent once per app start, so new texts reach phones that already have the page.
self.addEventListener('message', (event) => {
  if (event.data === 'refresh-offline-page') event.waitUntil(store().catch(() => undefined));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.mode !== 'navigate' || event.request.method !== 'GET') return;
  event.respondWith(
    fetch(event.request).catch(async () => (await caches.match(OFFLINE_URL)) ?? Response.error()),
  );
});
