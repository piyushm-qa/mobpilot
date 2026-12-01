// Integration tests run against a real Postgres database (TEST_DATABASE_URL, see .env.example),
// which tests/globalSetup.ts resets, migrates and seeds once per run. One worker, because the
// suites share that database (.claude/docs/runtime-and-dependencies.md:161).
const aliases = ["controllers", "helpers", "middlewares", "models", "repositories", "routes", "seeders", "services", "socketIO", "swagger", "types", "utils"];

module.exports = {
  testEnvironment: "node",
  roots: ["<rootDir>/tests"],
  testMatch: ["**/?(*.)+(spec|test).ts"],
  transform: { "^.+\\.ts$": ["ts-jest", { diagnostics: false }] },
  moduleNameMapper: {
    "^@/(.*)$": "<rootDir>/src/$1",
    ...Object.fromEntries(aliases.map((a) => [`^@${a}/(.*)$`, `<rootDir>/src/${a}/$1`])),
  },
  globalSetup: "<rootDir>/tests/globalSetup.ts",
  setupFiles: ["<rootDir>/tests/env.ts"],
  setupFilesAfterEnv: ["<rootDir>/tests/setup.ts"],
  maxWorkers: 1,
  testTimeout: 60000,
  collectCoverageFrom: ["src/**/*.ts", "!src/**/*.d.ts", "!src/server.ts", "!src/workers/**", "!src/scripts/**"],
  coverageDirectory: "coverage",
  coverageReporters: ["text", "lcov", "html"],
};
