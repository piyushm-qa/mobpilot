import { defineConfig } from 'vitest/config';

// Used by `npm -w @mobpilot/cloud-api test`. Database tests are required to run here
// (CLOUD_TEST_REQUIRE_DB=1): if Postgres is not reachable the suite fails instead of skipping.
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    env: { CLOUD_TEST_REQUIRE_DB: '1' },
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
