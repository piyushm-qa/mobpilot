import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

/**
 * ESLint 9: eslint-config-next 16.4's import, jsx-a11y and react plugins do not support ESLint 10
 * yet (npm reports invalid peers). Move to 10 when they do.
 */
const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      // Shadowing hid an auth bug before (frontend auth-and-flows.md:126-129).
      "no-shadow": "off",
      "@typescript-eslint/no-shadow": "error",
      // Code reads validated env, never process.env (project-structure.md:136-140).
      "no-restricted-properties": ["error", { object: "process", property: "env", message: "Read env from @/lib/server/env." }],
    },
  },
  {
    // The marketing page ships no Ant Design JavaScript (decision: antd on auth and account only).
    files: ["src/app/(marketing)/**", "src/features/marketing/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        { patterns: [{ group: ["antd", "antd/*", "@ant-design/*", "@/components/client/*"], message: "No Ant Design on the landing page." }] },
      ],
    },
  },
  {
    files: ["src/lib/server/env.ts", "src/instrumentation.ts", "next.config.ts", "playwright.config.ts", "vitest.config.mts", "e2e/**", "tests/**"],
    rules: { "no-restricted-properties": "off" },
  },
  {
    // Playwright fixtures call `use()`, which is not React's hook.
    files: ["e2e/**"],
    rules: { "react-hooks/rules-of-hooks": "off" },
  },
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts", "playwright-report/**", "test-results/**"]),
]);

export default eslintConfig;
