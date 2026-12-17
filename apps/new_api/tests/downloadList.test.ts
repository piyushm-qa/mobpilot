// The download page's outside list (src/services/downloadList.ts): pure parsing and merging, and the
// cached fetch with fetch() stubbed. No database is touched.
import { DownloadItem, listedDownloads, mergeDownloads, parseDownloadList, resetDownloadListCache } from "../src/services/downloadList";

const BLOB = "https://jqkzmfyqa4glscx4.public.blob.vercel-storage.com/downloads/4.0.0/";
const SHA = "a".repeat(128);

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

const response = (body: unknown, init: { status?: number; headers?: Record<string, string> } = {}) =>
  new Response(typeof body === "string" ? body : JSON.stringify(body), { status: init.status ?? 200, headers: init.headers });

describe("parseDownloadList", () => {
  it("should keep a valid entry with its fields and the list's sign_in flag", () => {
    const items = parseDownloadList({ sign_in: false, downloads: [entry()] });
    expect(items).toEqual([{ ...entry(), published_at: "2026-12-16T12:00:00.000Z", sign_in: false }]);
  });

  it("should treat a list without sign_in as installers with sign-in", () => {
    expect(parseDownloadList({ downloads: [entry()] })[0].sign_in).toBe(true);
  });

  it.each([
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
  ])("should drop an entry with %s", (_name, over) => {
    expect(parseDownloadList({ downloads: [entry(over)] })).toEqual([]);
  });

  it("should give no date for a date it can't read", () => {
    expect(parseDownloadList({ downloads: [entry({ published_at: "soon" })] })[0].published_at).toBeNull();
  });

  it.each([[null], ["text"], [{}], [{ downloads: "x" }], [[entry()]]])("should give an empty list for a body like %p", (body) => {
    expect(parseDownloadList(body)).toEqual([]);
  });

  it("should read at most 20 entries", () => {
    const many = Array.from({ length: 25 }, (_, n) => entry({ version: `4.0.${n}` }));
    expect(parseDownloadList({ downloads: many })).toHaveLength(20);
  });
});

describe("mergeDownloads", () => {
  const listedWin = parseDownloadList({ sign_in: false, downloads: [entry()] })[0];
  const listedDeb = parseDownloadList({
    sign_in: false,
    downloads: [entry({ platform: "linux", file_name: "Mobpilot_v4-amd64.deb", download_path: `${BLOB}Mobpilot_v4-amd64.deb?download=1` })],
  })[0];

  it("should add a listed installer for a platform this server has none for", () => {
    expect(mergeDownloads([own()], [listedDeb])).toEqual([listedDeb, own()]);
  });

  it("should keep this server's release when it is newer", () => {
    expect(mergeDownloads([own({ version: "4.1.1" })], [listedWin])).toEqual([own({ version: "4.1.1" })]);
  });

  it("should keep this server's release on the same version", () => {
    expect(mergeDownloads([own({ version: "4.0.0" })], [listedWin])).toEqual([own({ version: "4.0.0" })]);
  });

  it("should offer the listed installer when it is newer", () => {
    expect(mergeDownloads([own({ version: "3.9.9" })], [listedWin])).toEqual([listedWin]);
  });

  it("should keep each processor apart", () => {
    const arm = own({ arch: "arm64", version: "3.0.0" });
    expect(mergeDownloads([arm], [listedWin])).toEqual([arm, listedWin]);
  });

  it("should return this server's list as it is when nothing is listed", () => {
    expect(mergeDownloads([own()], [])).toEqual([own()]);
  });
});

describe("listedDownloads", () => {
  const URL = "https://mobpilot-website.vercel.app/assets/downloads.json";
  let fetchSpy: jest.SpyInstance;
  let warn: jest.SpyInstance;
  let now: jest.SpyInstance;
  let time: number;

  beforeEach(() => {
    resetDownloadListCache();
    time = Date.parse("2026-12-16T12:00:00Z");
    now = jest.spyOn(Date, "now").mockImplementation(() => time);
    fetchSpy = jest.spyOn(global, "fetch");
    warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);
  });

  afterEach(() => {
    fetchSpy.mockRestore();
    warn.mockRestore();
    now.mockRestore();
  });

  it("should not fetch anything when no list is set", async () => {
    expect(await listedDownloads("")).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("should ask once without following redirects, and reuse the answer for 5 minutes", async () => {
    fetchSpy.mockResolvedValue(response({ downloads: [entry()] }));
    expect(await listedDownloads(URL)).toHaveLength(1);
    time += 4 * 60_000;
    expect(await listedDownloads(URL)).toHaveLength(1);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls[0][0]).toBe(URL);
    expect(fetchSpy.mock.calls[0][1]).toMatchObject({ redirect: "error" });

    time += 2 * 60_000;
    fetchSpy.mockResolvedValue(response({ downloads: [] }));
    expect(await listedDownloads(URL)).toEqual([]);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("should share one request between pages opened at the same time", async () => {
    fetchSpy.mockResolvedValue(response({ downloads: [entry()] }));
    const [a, b] = await Promise.all([listedDownloads(URL), listedDownloads(URL)]);
    expect(a).toEqual(b);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("should keep the last good list when the next request fails, and try again after a minute", async () => {
    fetchSpy.mockResolvedValueOnce(response({ downloads: [entry()] }));
    expect(await listedDownloads(URL)).toHaveLength(1);

    time += 6 * 60_000;
    fetchSpy.mockResolvedValueOnce(response("down", { status: 503 }));
    expect(await listedDownloads(URL)).toHaveLength(1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("status 503"));

    time += 30_000;
    expect(await listedDownloads(URL)).toHaveLength(1);
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    time += 31_000;
    fetchSpy.mockResolvedValueOnce(response({ downloads: [] }));
    expect(await listedDownloads(URL)).toEqual([]);
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });

  it("should give an empty list when the first request fails", async () => {
    fetchSpy.mockRejectedValueOnce(new TypeError("fetch failed"));
    expect(await listedDownloads(URL)).toEqual([]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("fetch failed"));
  });

  it("should refuse a list larger than 64 KB", async () => {
    fetchSpy.mockResolvedValueOnce(response(JSON.stringify({ downloads: [entry()], pad: "x".repeat(70_000) })));
    expect(await listedDownloads(URL)).toEqual([]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("too large"));
  });

  it("should refuse an answer that is not JSON", async () => {
    fetchSpy.mockResolvedValueOnce(response("<html>"));
    expect(await listedDownloads(URL)).toEqual([]);
    expect(warn).toHaveBeenCalled();
  });
});
