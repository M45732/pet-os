import type { NextConfig } from 'next';

// Baseline security headers. A nonce-based script CSP follows when third-party
// scripts are introduced; until then only the directives below are enforced.
const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  {
    key: 'Content-Security-Policy',
    value: "frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'",
  },
];

const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: [
    '@pet-agent/api-client',
    '@pet-agent/chat-ui',
    '@pet-agent/core',
    '@pet-agent/database',
    '@pet-agent/pet-assets',
    '@pet-agent/i18n',
    '@pet-agent/protocol',
    '@pet-agent/settings-ui',
  ],
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
};

export default config;
