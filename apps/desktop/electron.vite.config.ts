import { resolve } from 'node:path';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// The @mobpilot/* workspace packages ship TypeScript source, so they must be
// bundled into the main/preload output rather than externalized as require()s.
const WORKSPACE = [
  '@mobpilot/ai-orchestrator',
  '@mobpilot/appium-runner',
  '@mobpilot/build-audit',
  '@mobpilot/core-engine',
  '@mobpilot/doctor',
  '@mobpilot/http-api',
  '@mobpilot/integrations',
  '@mobpilot/memory',
  '@mobpilot/shared',
  '@mobpilot/store',
  '@mobpilot/web-runner',
  '@mobpilot/webhooks',
];

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin({ exclude: WORKSPACE })],
    build: { rollupOptions: { input: resolve(__dirname, 'src/main/index.ts') } },
    // The MobPilot server's address and the permit's public keys, built in. Packaging refuses a build without them
    // (scripts/check-sign-in.mjs); development signs in only with MOBPILOT_SIGN_IN=1.
    define: {
      __MOBPILOT_SERVER_URL__: JSON.stringify(process.env['MOBPILOT_SERVER_URL'] ?? ''),
      __MOBPILOT_PERMIT_KEYS__: JSON.stringify(process.env['MOBPILOT_PERMIT_KEYS'] ?? ''),
      __MOBPILOT_RELEASE_KEYS__: JSON.stringify(process.env['MOBPILOT_RELEASE_KEYS'] ?? ''),
    },
  },
  preload: {
    plugins: [externalizeDepsPlugin({ exclude: WORKSPACE })],
    build: { rollupOptions: { input: resolve(__dirname, 'src/preload/index.ts') } },
  },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    build: { rollupOptions: { input: resolve(__dirname, 'src/renderer/index.html') } },
    plugins: [react(), tailwindcss()],
    worker: { format: 'es' },
  },
});
