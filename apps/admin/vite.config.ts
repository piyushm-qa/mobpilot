import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/*
 * The admin panel is served by the API (apps/new_api/src/utils/adminPanel.ts) at /admin, from
 * apps/admin/dist: index.html is the panel (this PC only), public.html the public pages
 * (/reset-password and /download). In development, `npm run dev:admin` proxies /api to the API.
 */
export default defineConfig({
  base: '/admin/',
  plugins: [react(), tailwindcss()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // No inline scripts or styles: the API serves the pages with a strict Content-Security-Policy.
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
    rollupOptions: {
      input: {
        index: fileURLToPath(new URL('index.html', import.meta.url)),
        public: fileURLToPath(new URL('public.html', import.meta.url)),
      },
      // React, the shared kit and the CSS both pages use: one cached file with a plain name. The
      // Blob upload client stays in its own chunk, loaded only when an installer is uploaded.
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
    proxy: { '/api': { target: process.env.MOBPILOT_API ?? 'http://localhost:8790', changeOrigin: false } },
  },
});
