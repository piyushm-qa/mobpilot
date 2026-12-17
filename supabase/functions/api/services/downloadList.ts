import { RELEASE_ARCHES, RELEASE_PLATFORMS } from "../lib/constants.ts";
import { isNewer, parseVersion } from "../lib/versions.ts";

/**
 * Installers listed outside this server, for the public download page (/download).
 *
 * DOWNLOAD_LIST_URL points at the website's list (https://<site>/assets/downloads.json), whose files
 * are in MobPilot's Vercel Blob store. For each platform and processor the page offers the newer of
 * the API's own published release and the listed one; on a tie this server's wins, because the
 * app can also update from it. So one list feeds the website's and this server's download pages.
 *
 * The list is fetched at most every 5 minutes. When it can't be fetched, the last good list stays
 * (an empty one at first) and it is tried again after a minute; the page never waits more than 5 s.
 * Each entry is checked field by field, and a download link must be a file under /downloads/ in a
 * Vercel Blob store, so a changed list can't send people to another site.
 */

export interface DownloadItem {
  platform: string;
  arch: string;
  version: string;
  file_name: string;
  size_bytes: number;
  sha512: string;
  download_path: string;
  published_at: string | null;
  /** False for installers older than 4.1: no sign-in and no in-app updates, so the page leaves those steps out. */
  sign_in: boolean;
}

const BLOB_FILE = /^https:\/\/[a-z0-9]+\.public\.blob\.vercel-storage\.com\/downloads\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+(\?download=1)?$/;
const FILE_NAME = /^[A-Za-z0-9._+-]{1,200}$/;
const SHA512 = /^[a-f0-9]{128}$/;
const MAX_ENTRIES = 20;
const MAX_BYTES = 64 * 1024;
const TIMEOUT_MS = 5000;
const FRESH_MS = 5 * 60_000;
const RETRY_MS = 60_000;

// deno-lint-ignore no-explicit-any
type Any = any;

const isOneOf = <T extends string>(list: readonly T[], value: unknown): value is T => list.includes(value as T);

/** The valid entries of a downloads.json body ({ sign_in?, downloads: [...] }); anything else is dropped. */
export const parseDownloadList = (body: unknown): DownloadItem[] => {
  if (!body || typeof body !== "object" || !Array.isArray((body as Any).downloads)) return [];
  const signIn = (body as Any).sign_in !== false;
  const items: DownloadItem[] = [];
  for (const d of (body as Any).downloads.slice(0, MAX_ENTRIES)) {
    if (!d || typeof d !== "object") continue;
    if (!isOneOf(RELEASE_PLATFORMS, d.platform) || !isOneOf(RELEASE_ARCHES, d.arch)) continue;
    if (!parseVersion(d.version)) continue;
    if (typeof d.file_name !== "string" || !FILE_NAME.test(d.file_name)) continue;
    if (!Number.isSafeInteger(d.size_bytes) || d.size_bytes <= 0) continue;
    if (typeof d.sha512 !== "string" || !SHA512.test(d.sha512)) continue;
    if (typeof d.download_path !== "string" || !BLOB_FILE.test(d.download_path)) continue;
    const published = typeof d.published_at === "string" && !Number.isNaN(Date.parse(d.published_at))
      ? new Date(d.published_at).toISOString()
      : null;
    items.push({
      platform: d.platform,
      arch: d.arch,
      version: d.version,
      file_name: d.file_name,
      size_bytes: d.size_bytes,
      sha512: d.sha512,
      download_path: d.download_path,
      published_at: published,
      sign_in: signIn,
    });
  }
  return items;
};

/** Per platform and processor, the newer of this server's release and the listed one (a tie keeps this server's). */
export const mergeDownloads = (own: DownloadItem[], listed: DownloadItem[]): DownloadItem[] => {
  const key = (d: DownloadItem) => `${d.platform}:${d.arch}`;
  const best = new Map<string, DownloadItem>();
  for (const d of own) best.set(key(d), d);
  for (const d of listed) {
    const have = best.get(key(d));
    if (!have || isNewer(d.version, have.version)) best.set(key(d), d);
  }
  return [...best.values()].sort((a, b) => a.platform.localeCompare(b.platform) || a.arch.localeCompare(b.arch));
};

let cache: { at: number; ttl: number; items: DownloadItem[] } | null = null;
let pending: Promise<DownloadItem[]> | null = null;

const fetchList = async (url: string): Promise<DownloadItem[]> => {
  const res = await fetch(url, { headers: { Accept: "application/json" }, redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`status ${res.status}`);
  if (Number(res.headers.get("content-length") ?? 0) > MAX_BYTES) throw new Error("list too large");
  const text = await res.text();
  if (text.length > MAX_BYTES) throw new Error("list too large");
  return parseDownloadList(JSON.parse(text));
};

/** The listed installers, or [] when DOWNLOAD_LIST_URL is empty. Never throws. */
export const listedDownloads = async (url: string): Promise<DownloadItem[]> => {
  if (!url) return [];
  if (cache && Date.now() - cache.at < cache.ttl) return cache.items;
  pending ??= fetchList(url)
    .then(
      (items) => {
        cache = { at: Date.now(), ttl: FRESH_MS, items };
        return items;
      },
      (error: unknown) => {
        console.warn(`Download list ${url} could not be read: ${error instanceof Error ? error.message : String(error)}`);
        const items = cache?.items ?? [];
        cache = { at: Date.now(), ttl: RETRY_MS, items };
        return items;
      },
    )
    .finally(() => {
      pending = null;
    });
  return pending;
};

/** For tests. */
export const resetDownloadListCache = () => {
  cache = null;
  pending = null;
};
