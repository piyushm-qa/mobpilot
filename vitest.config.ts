import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  esbuild: { jsx: 'automatic' },
  test: {
    include: ['packages/**/*.test.{ts,tsx}', 'apps/**/*.test.{ts,tsx}'],
    // apps/new_api is a standalone Express API with its own Jest suite (npm test inside that folder).
    exclude: [...configDefaults.exclude, 'apps/new_api/**', 'apps/new-website/**'],
    // renderer (.tsx) tests override this per-file with a // @vitest-environment jsdom pragma
    environment: 'node',
  },
});
