/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

interface ImportMetaEnv {
  readonly VITE_GOOGLE_CLIENT_ID?: string;
}

/** Per-environment settings baked in at build time from config/environments.ts (see vite.config.ts). */
declare const __TANDEM_ENV__: { canonicalOrigin: string; googleClientId: string };
