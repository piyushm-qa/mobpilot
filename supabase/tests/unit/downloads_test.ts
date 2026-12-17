/**
 * The download page's outside list (services/downloadList.ts) and version comparison
 * (lib/versions.ts): pure parsing and merging, and the cached fetch with fetch() and Date.now()
 * stubbed. No database and no network.
 */
import { assertEquals, assertStringIncludes } from "@std/assert";
import {
  type DownloadItem,
  listedDownloads,
  mergeDownloads,
  parseDownloadList,
  resetDownloadListCache,
} from "../../functions/api/services/downloadList.ts";
import { compareVersions, isNewer, parseVersion } from "../../functions/api/lib/versions.ts";

const BLOB = "https://jqkzmfyqa4glscx4.public.blob.vercel-storage.com/downloads/4.0.0/";
const SHA = "a".repeat(128);
const LIST_URL = "https://mobpilot-website.vercel.app/assets/downloads.json";

const entry = (over: Record<string, unknown> = {}) => ({
  platform: "win32",
  arch: "x64",
  version: "4.0.0",
  file_name: "Mobpilot_v4-Setup-x64.exe",
  size_bytes: 332342765,
  sha512: SHA,
  download_path: `${BLOB}Mobpilot_v4-Setup-x64.exe?download=1`,
  published_at: "2026-12-16T12:00:00Z",
  ...over,
});

const own = (over: Partial<DownloadItem> = {}): DownloadItem => ({
  platform: "win32",
  arch: "x64",
  version: "4.2.0",
  file_name: "MobPilot-4.2.0-Setup-x64.exe",
  size_bytes: 1000,
  sha512: SHA,
  download_path: "/api/app/releases/c1bc2e54-5133-4448-a09d-212905e42e41/file",
  published_at: null,
  sign_in: true,
  ...over,
});

// ------------------------------------------------------------------ versions

Deno.test("versions compare numerically, segment by segment", () => {
  assertEquals(compareVersions(parseVersion("2.0.10")!, parseVersion("2.0.9")!), 1);
  assertEquals(compareVersions(parseVersion("4.1")!, parseVersion("4.1.0")!), 0);
  assertEquals(compareVersions(parseVersion("3.9.9")!, parseVersion("4.0.0")!), -1);
  assertEquals(isNewer("4.3.0", "4.2.9"), true);
  assertEquals(isNewer("4.2.0", "4.2.0"), false);
});

Deno.test("a version that fails the pattern is unknown, never 0.0.0", () => {
  for (const bad of ["", "v1.2.0", "1.0.0-beta", "1..0", "1.2.3.4.5", "1234567890.0", " 1.0", 4, null, undefined]) {
    assertEquals(parseVersion(bad), null, String(bad));
    assertEquals(isNewer(bad, "0.0.0"), false);
    assertEquals(isNewer("9.9.9", bad), false);
  }
});

// ------------------------------------------------------------------ parseDownloadList

Deno.test("parseDownloadList keeps a valid entry with the list's sign_in flag", () => {
  assertEquals(parseDownloadList({ sign_in: false, downloads: [entry()] }), [
    { ...entry(), published_at: "2026-12-16T12:00:00.000Z", sign_in: false },
  ]);
  assertEquals(parseDownloadList({ downloads: [entry()] })[0].sign_in, true);
});

const DROPPED: Array<[string, Record<string, unknown>]> = [
  ["an unknown platform", { platform: "darwin" }],
  ["an unknown processor", { arch: "ia32" }],
  ["a version that is not numbers", { version: "v4.0.0" }],
  ["a file name with a path", { file_name: "../Mobpilot.exe" }],
  ["a size that is not a whole number", { size_bytes: "332342765" }],
  ["a size of 0", { size_bytes: 0 }],
  ["an uppercase checksum", { sha512: SHA.toUpperCase() }],
  ["a short checksum", { sha512: "a".repeat(64) }],
  ["a link to another site", { download_path: "https://evil.example/downloads/4.0.0/Mobpilot.exe" }],
  ["a Blob-looking host on another domain", { download_path: "https://x.public.blob.vercel-storage.com.evil.example/downloads/4.0.0/a.exe" }],
  ["a plain-http Blob link", { download_path: `${BLOB.replace("https", "http")}a.exe` }],
  ["a Blob link outside /downloads/", { download_path: "https://jqkzmfyqa4glscx4.public.blob.vercel-storage.com/other/a.exe" }],
  ["a javascript: link", { download_path: "javascript:alert(1)" }],
  ["a link with another query", { download_path: `${BLOB}a.exe?x=1` }],
];
for (const [name, over] of DROPPED) {
  Deno.test(`parseDownloadList drops an entry with ${name}`, () => {
    assertEquals(parseDownloadList({ downloads: [entry(over)] }), []);
  });
}

Deno.test("parseDownloadList gives no date for one it can't read, nothing for a wrong body, at most 20 entries", () => {
  assertEquals(parseDownloadList({ downloads: [entry({ published_at: "soon" })] })[0].published_at, null);
  for (const body of [null, "text", {}, { downloads: "x" }, [entry()]]) assertEquals(parseDownloadList(body), []);
  const many = Array.from({ length: 25 }, (_, n) => entry({ version: `4.0.${n}` }));
  assertEquals(parseDownloadList({ downloads: many }).length, 20);
});

// ------------------------------------------------------------------ mergeDownloads

Deno.test("mergeDownloads offers the newer installer per platform and processor; a tie keeps this server's", () => {
  const listedWin = parseDownloadList({ sign_in: false, downloads: [entry()] })[0];
  const listedDeb = parseDownloadList({
    sign_in: false,
    downloads: [entry({ platform: "linux", file_name: "Mobpilot_v4-amd64.deb", download_path: `${BLOB}Mobpilot_v4-amd64.deb?download=1` })],
  })[0];
  assertEquals(mergeDownloads([own()], [listedDeb]), [listedDeb, own()]);
  assertEquals(mergeDownloads([own({ version: "4.1.1" })], [listedWin]), [own({ version: "4.1.1" })]);
  assertEquals(mergeDownloads([own({ version: "4.0.0" })], [listedWin]), [own({ version: "4.0.0" })]);
  assertEquals(mergeDownloads([own({ version: "3.9.9" })], [listedWin]), [listedWin]);
  const arm = own({ arch: "arm64", version: "3.0.0" });
  assertEquals(mergeDownloads([arm], [listedWin]), [arm, listedWin]);
  assertEquals(mergeDownloads([own()], []), [own()]);
});

// ------------------------------------------------------------------ listedDownloads

type FetchCall = { url: string; init?: RequestInit };

/** Stubs fetch, Date.now and console.warn for one test, and puts them back after. */
const withStubs = async (fn: (s: { calls: FetchCall[]; answer: (r: () => Promise<Response>) => void; advance: (ms: number) => void; warnings: string[] }) => Promise<void>) => {
  const realFetch = globalThis.fetch;
  const realNow = Date.now;
  const realWarn = console.warn;
  let time = Date.parse("2026-12-16T12:00:00Z");
  let next: () => Promise<Response> = () => Promise.reject(new Error("no answer set"));
  const calls: FetchCall[] = [];
  const warnings: string[] = [];
  resetDownloadListCache();
  globalThis.fetch = ((url: string, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return next();
  }) as typeof fetch;
  Date.now = () => time;
  console.warn = (...args: unknown[]) => void warnings.push(args.map(String).join(" "));
  try {
    await fn({ calls, answer: (r) => (next = r), advance: (ms) => (time += ms), warnings });
  } finally {
    globalThis.fetch = realFetch;
    Date.now = realNow;
    console.warn = realWarn;
    resetDownloadListCache();
  }
};
const json = (body: unknown, status = 200) => () => Promise.resolve(new Response(typeof body === "string" ? body : JSON.stringify(body), { status }));

Deno.test("listedDownloads fetches nothing when no list is set", () =>
  withStubs(async ({ calls }) => {
    assertEquals(await listedDownloads(""), []);
    assertEquals(calls.length, 0);
  }));

Deno.test("listedDownloads asks once without following redirects, and reuses the answer for 5 minutes", () =>
  withStubs(async ({ calls, answer, advance }) => {
    answer(json({ downloads: [entry()] }));
    assertEquals((await listedDownloads(LIST_URL)).length, 1);
    advance(4 * 60_000);
    assertEquals((await listedDownloads(LIST_URL)).length, 1);
    assertEquals(calls.length, 1);
    assertEquals(calls[0].url, LIST_URL);
    assertEquals(calls[0].init?.redirect, "error");

    advance(2 * 60_000);
    answer(json({ downloads: [] }));
    assertEquals(await listedDownloads(LIST_URL), []);
    assertEquals(calls.length, 2);
  }));

Deno.test("listedDownloads shares one request between pages opened at the same time", () =>
  withStubs(async ({ calls, answer }) => {
    answer(json({ downloads: [entry()] }));
    const [a, b] = await Promise.all([listedDownloads(LIST_URL), listedDownloads(LIST_URL)]);
    assertEquals(a, b);
    assertEquals(calls.length, 1);
  }));

Deno.test("listedDownloads keeps the last good list when a request fails, and tries again after a minute", () =>
  withStubs(async ({ calls, answer, advance, warnings }) => {
    answer(json({ downloads: [entry()] }));
    assertEquals((await listedDownloads(LIST_URL)).length, 1);

    advance(6 * 60_000);
    answer(json("down", 503));
    assertEquals((await listedDownloads(LIST_URL)).length, 1);
    assertStringIncludes(warnings.join("\n"), "status 503");

    advance(30_000);
    assertEquals((await listedDownloads(LIST_URL)).length, 1);
    assertEquals(calls.length, 2);

    advance(31_000);
    answer(json({ downloads: [] }));
    assertEquals(await listedDownloads(LIST_URL), []);
    assertEquals(calls.length, 3);
  }));

Deno.test("listedDownloads gives an empty list when the first request fails, the list is over 64 KB, or not JSON", () =>
  withStubs(async ({ answer, warnings }) => {
    answer(() => Promise.reject(new TypeError("fetch failed")));
    assertEquals(await listedDownloads(LIST_URL), []);
    assertStringIncludes(warnings.join("\n"), "fetch failed");

    resetDownloadListCache();
    answer(json(JSON.stringify({ downloads: [entry()], pad: "x".repeat(70_000) })));
    assertEquals(await listedDownloads(LIST_URL), []);
    assertStringIncludes(warnings.join("\n"), "too large");

    resetDownloadListCache();
    answer(json("<html>"));
    assertEquals(await listedDownloads(LIST_URL), []);
    assertEquals(warnings.length, 3);
  }));
