import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/*
 * The admin panel is one page, served at /admin by the Vercel project together with the website
 * (deploy/vercel/deploy.mjs copies apps/admin/dist there).
 *
 * In development, `npm run dev:admin` sends /api/* to MOBPILOT_API + /api/*: by default the
 * function that `npx supabase functions serve api` runs on this PC. When that function has
 * PROXY_SECRET set, it answers only requests that carry it: put the same value in
 * MOBPILOT_PROXY_SECRET.
 */
const api = process.env.MOBPILOT_API ?? 'http://127.0.0.1:54321/functions/v1';
const proxySecret = process.env.MOBPILOT_PROXY_SECRET;

export default defineConfig({
  base: '/admin/',
  plugins: [react(), tailwindcss()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // No inline scripts or styles: the page is served with a strict Content-Security-Policy.
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
    rollupOptions: {
      input: { index: fileURLToPath(new URL('index.html', import.meta.url)) },
      // React, the shared kit and the CSS: one cached file with a plain name. The Blob upload
      // client stays in its own chunk, loaded only when an installer is uploaded.
      output: {
        manualChunks: (id) =>
          /@vercel[\\/]|blobUpload/.test(id)
            ? undefined
            : /node_modules|packages[\\/]ui[\\/]|admin[\\/]src[\\/](lib|shell)[\\/]|index\.css/.test(id) ? 'shared' : undefined,
      },
    },
  },
  server: {
    port: 5190,
    strictPort: true,
    proxy: {
      '/api': {
        target: api,
        changeOrigin: false,
        headers: proxySecret ? { 'x-mobpilot-proxy': proxySecret } : undefined,
      },
    },
  },
});
