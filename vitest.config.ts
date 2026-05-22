import { defineConfig } from 'vitest/config';

export default defineConfig({
  esbuild: { jsx: 'automatic' },
  test: {
    include: ['packages/**/*.test.ts', 'apps/**/*.test.{ts,tsx}'],
    // renderer (.tsx) tests override this per-file with a // @vitest-environment jsdom pragma
    environment: 'node',
  },
});
