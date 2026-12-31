import type { MetadataRoute } from 'next';

/** Web app manifest: makes the web app installable on phones (ADR 0032). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'pet-agent',
    short_name: 'Pet',
    description: "Don't just use AI. Live with it.",
    start_url: '/pet',
    scope: '/',
    display: 'standalone',
    background_color: '#f7f7fb',
    theme_color: '#f7f7fb',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      {
        src: '/icons/icon-maskable-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  };
}
