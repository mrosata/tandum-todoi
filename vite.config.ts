/// <reference types="vitest/config" />
import { existsSync, readFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { environmentFor, GOOGLE_CLIENT_ID } from './config/environments.ts';

// Amplify's build sets AWS_BRANCH; settings for that environment come from config/environments.ts.
const env = environmentFor(process.env.AWS_BRANCH);

export default defineConfig({
  define: {
    __TANDEM_ENV__: JSON.stringify({
      canonicalOrigin: env.domain && env.redirectToDomain ? `https://${env.domain}` : '',
      googleClientId: GOOGLE_CLIENT_ID || process.env.VITE_GOOGLE_CLIENT_ID || '',
    }),
  },
  plugins: [
    react(),
    {
      // Public sign-in and API addresses for the Android app, so it needs no rebuild when they change.
      name: 'app-config',
      generateBundle() {
        const file = 'amplify_outputs.json';
        const android = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).custom?.android : undefined;
        if (android) this.emitFile({ type: 'asset', fileName: 'app-config.json', source: JSON.stringify(android) });
      },
    },
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'Tandem',
        short_name: 'Tandem',
        description: 'Shared to-do list with optional AI help',
        theme_color: '#2f6f5e',
        background_color: '#f7f7f8',
        display: 'standalone',
        start_url: '/',
        icons: [
          { src: 'pwa-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        // Push + notification-click handling lives in public/push-sw.js.
        importScripts: ['push-sw.js'],
        navigateFallback: '/index.html',
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
      },
    }),
  ],
  test: { include: ['src/**/*.test.ts'] },
});
