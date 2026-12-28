/// <reference types="vitest/config" />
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
        // Press and hold the app icon (Android and desktop).
        shortcuts: [{ name: 'Add a task', url: '/?add=1', icons: [{ src: 'pwa-192.png', sizes: '192x192', type: 'image/png' }] }],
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
