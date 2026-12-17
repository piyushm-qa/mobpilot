import { defineConfig } from "vitest/config";

/**
 * End-to-end tests of the `api` Supabase Edge Function, against the local stack:
 *
 *   node supabase/tests/api/setup/make-env.mjs
 *   npx supabase functions serve api --env-file supabase/tests/api/.env.test --no-verify-jwt
 *   npm run test:api
 *
 * One file at a time, one worker: the PC stays usable and the shared database stays predictable.
 */
export default defineConfig({
  test: {
    root: "supabase/tests/api",
    include: ["**/*.test.ts"],
    globalSetup: ["./setup/global.ts"],
    environment: "node",
    pool: "forks",
    poolOptions: { forks: { singleFork: true } },
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
