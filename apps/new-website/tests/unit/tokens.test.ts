// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { colors } from "@/theme/tokens";

/**
 * The colours exist twice: in theme/tokens.ts (for Ant Design, which needs literal values) and in
 * the Tailwind @theme block of styles/globals.css. They must not drift apart.
 */
describe("design tokens", () => {
  const css = readFileSync(join(__dirname, "..", "..", "src", "styles", "globals.css"), "utf8");
  const themed = Object.fromEntries([...css.matchAll(/--color-([a-z0-9-]+):\s*(#[0-9a-fA-F]{3,8});/g)].map((m) => [m[1], m[2].toLowerCase()]));

  it("every token in tokens.ts has the same value in the Tailwind theme", () => {
    for (const [name, value] of Object.entries(colors)) {
      expect(themed[name], `--color-${name}`).toBe(value.toLowerCase());
    }
  });

  it("the Tailwind theme has no colour that tokens.ts lacks", () => {
    expect(Object.keys(themed).sort()).toEqual(Object.keys(colors).sort());
  });
});
