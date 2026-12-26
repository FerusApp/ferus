import type { NextConfig } from 'next';

const engine = process.env.ENGINE ?? 'http://127.0.0.1:8921';
const updates = process.env.UPDATES ?? 'http://127.0.0.1:8930';
const pages = ['use', 'make', 'earn', 'workers', 'tested', 'build', 'token'];

const config: NextConfig = {
  reactStrictMode: true,
  // Nothing of the tools sits on top of the pages while they are being built.
  devIndicators: false,
  // No notes written into the repo by the tools.
  agentRules: false,
  // Answers come as streams. Compressing them here would hold them back.
  compress: false,
  poweredByHeader: false,
  // The build takes three workers at most and leaves the rest of the cores alone.
  experimental: { cpus: 3 },
  async rewrites() {
    return {
      beforeFiles: [
        { source: '/', destination: '/index.html' },
        ...pages.map((p) => ({ source: `/${p}`, destination: `/${p}.html` })),
        { source: '/updates', destination: `${updates}/updates` },
        { source: '/updates/:path*', destination: `${updates}/updates/:path*` },
        { source: '/api/:path*', destination: `${engine}/api/:path*` },
        { source: '/v1/:path*', destination: `${engine}/v1/:path*` },
        { source: '/box/:path*', destination: `${engine}/box/:path*` },
        { source: '/health', destination: `${engine}/health` },
      ],
      afterFiles: [],
      fallback: [],
    };
  },
  // A short address for the channel, for places where its own link cannot be pressed.
  async redirects() {
    return [{ source: '/telegram', destination: 'https://t.me/FerusUpdates', permanent: false }];
  },
  async headers() {
    return [{ source: '/:path*', headers: [
      { key: 'referrer-policy', value: 'strict-origin-when-cross-origin' },
      { key: 'x-content-type-options', value: 'nosniff' },
      { key: 'x-frame-options', value: 'SAMEORIGIN' },
      // Set while a copy of the site is only being tried out.
      ...(process.env.NOINDEX === '1' ? [{ key: 'x-robots-tag', value: 'noindex, nofollow' }] : []),
    ] }];
  },
};
export default config;
