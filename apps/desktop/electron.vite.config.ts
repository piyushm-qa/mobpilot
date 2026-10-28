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
  '@mobpilot/shared',
  '@mobpilot/store',
  '@mobpilot/web-runner',
  '@mobpilot/webhooks',
];

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin({ exclude: WORKSPACE })],
    build: { rollupOptions: { input: resolve(__dirname, 'src/main/index.ts') } },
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
