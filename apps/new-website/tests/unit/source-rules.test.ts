// @vitest-environment node
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Source scans for rules a type checker cannot see (.claude/nextjs-development-process docs).
 */
const SRC = join(__dirname, "..", "..", "src");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

const all = files(SRC).filter((f) => /\.(ts|tsx)$/.test(f));
const rel = (f: string) => relative(SRC, f).split(sep).join("/");
const read = (f: string) => readFileSync(f, "utf8");
const isClient = (f: string) => /^\s*["']use client["']/.test(read(f));

describe("source rules", () => {
  it("no layout or page is a Client Component (server-client-boundary.md: never 'use client' a layout or page)", () => {
    const offenders = all.filter((f) => /\/(layout|page)\.tsx$/.test(rel(f))).filter(isClient).map(rel);
    expect(offenders).toEqual([]);
  });

  it("every server-only module says so on its first line", () => {
    const serverFiles = all.filter((f) => /^(lib\/server\/|features\/[^/]+\/server\/)/.test(rel(f)));
    const offenders = serverFiles.filter((f) => !/^(import "server-only";|"use server";)/.test(read(f).trimStart())).map(rel);
    expect(serverFiles.length).toBeGreaterThan(5);
    expect(offenders).toEqual([]);
  });

  it("no Client Component imports server-only code (only Server Actions may cross)", () => {
    const offenders = all.filter(isClient).flatMap((f) =>
      [...read(f).matchAll(/from\s+["']([^"']+)["']/g)]
        .map((m) => m[1])
        .filter((spec) => /lib\/server\//.test(spec) || (/\/server\//.test(spec) && !/\/server\/actions$/.test(spec)))
        .map((spec) => `${rel(f)} -> ${spec}`)
    );
    expect(offenders).toEqual([]);
  });

  it("reads configuration only through lib/server/env.ts", () => {
    const allowed = new Set(["lib/server/env.ts", "instrumentation.ts"]);
    const offenders = all.filter((f) => !allowed.has(rel(f)) && /process\.env\b/.test(read(f))).map(rel);
    expect(offenders).toEqual([]);
  });

  it("never names the API's address in code (the browser must not learn it)", () => {
    const offenders = all.filter((f) => /:878[78]\b|api\.mobpilot/i.test(read(f))).map(rel);
    expect(offenders).toEqual([]);
  });

  it("no form passes its own required-marker setting (forms-and-copy.md: drawn in one place)", () => {
    const offenders = all.filter((f) => /requiredMark(\s*[}>]|=\{true\})/.test(read(f))).map(rel);
    expect(offenders).toEqual([]);
  });

  it("no antd static message/modal/notification calls (they render outside the theme)", () => {
    const offenders = all.filter((f) => /\b(message|notification|Modal)\.(success|error|info|warning|open|confirm)\(/.test(read(f))).map(rel);
    expect(offenders).toEqual([]);
  });

  it("the landing page imports no Ant Design", () => {
    const marketing = all.filter((f) => /^(app\/\(marketing\)\/|features\/marketing\/)/.test(rel(f)));
    const offenders = marketing.filter((f) => /from\s+["'](antd|@ant-design\/|@\/components\/client\/)/.test(read(f))).map(rel);
    expect(marketing.length).toBeGreaterThan(3);
    expect(offenders).toEqual([]);
  });
});
