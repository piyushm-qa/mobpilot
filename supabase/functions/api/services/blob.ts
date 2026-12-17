import { Buffer } from "node:buffer";
import { createHash, randomBytes } from "node:crypto";
import { env } from "../lib/env.ts";
import { createError } from "../lib/http.ts";

/**
 * Installer files in Vercel Blob, where they stay after the move to Supabase.
 *
 * The admin panel uploads straight to Blob with a short-lived client token that allows exactly one
 * path, releases/<uuid>/<nonce>/<file name>, at most the signed size, for one hour. Nothing passes
 * through the function. The server then reads the file back and checks its size, first bytes and
 * SHA-512 against the signed manifest before the draft counts as uploaded; a file that fails is
 * deleted.
 *
 * The nonce gives every attempt a fresh path, so a file that failed its check can never be served
 * from a cache in place of the right one. The file name in the path is the server's own
 * (downloadName), so a download is saved under a clean name.
 *
 * Blob's REST API is called with fetch, as the @vercel/blob library does (API version 13): the
 * library itself picks Node-only internals when it thinks it runs on Node, which Deno is not.
 */

export interface BlobInfo {
  url: string;
  pathname: string;
  size: number;
  uploadedAt: Date;
}

const API_VERSION = "13";
const TOKEN_TTL_MS = 60 * 60 * 1000;
const READ_TIMEOUT_MS = 120_000;
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const NONCE = "[A-Za-z0-9_-]{16}";
const FILE = "[A-Za-z0-9._-]{1,200}";
/** A public file of a Vercel Blob store, under releases/. The desktop app accepts the same shape. */
export const BLOB_URL = new RegExp(`^https://[a-z0-9]+\\.public\\.blob\\.vercel-storage\\.com/releases/${UUID}/${NONCE}/${FILE}$`);

export const CONTENT_TYPES: Record<string, string> = {
  nsis: "application/vnd.microsoft.portable-executable",
  deb: "application/vnd.debian.binary-package",
};

export const releasesEnabled = () => Boolean(env.BLOB_READ_WRITE_TOKEN);

export const releasesOff = () => createError("Releases are off on this server (BLOB_READ_WRITE_TOKEN is empty).", "RELEASES_OFF", 503);

/** The store id is the fourth part of vercel_blob_rw_<store>_<secret>. */
const storeId = () => env.BLOB_READ_WRITE_TOKEN.split("_")[3] ?? "";

const apiUrl = (path: string) => `${env.BLOB_API_URL || "https://vercel.com/api/blob"}${path}`;

class BlobApiError extends Error {
  constructor(public status: number, public code: string) {
    super(`Blob API answered ${status} ${code}`);
  }
}

// deno-lint-ignore no-explicit-any
const requestApi = async (path: string, init: { method: string; body?: string }): Promise<any> => {
  const requestId = `${storeId()}:${Date.now()}:${Math.random().toString(16).slice(2)}`;
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(apiUrl(path), {
        method: init.method,
        body: init.body,
        headers: {
          "x-api-blob-request-id": requestId,
          "x-api-blob-request-attempt": String(attempt),
          "x-vercel-blob-store-id": storeId(),
          "x-api-version": API_VERSION,
          authorization: `Bearer ${env.BLOB_READ_WRITE_TOKEN}`,
          ...(init.body ? { "content-type": "application/json" } : {}),
        },
        signal: AbortSignal.timeout(30_000),
      });
      if (res.ok) return await res.json();
      // deno-lint-ignore no-explicit-any
      const data: any = await res.json().catch(() => ({}));
      const error = new BlobApiError(res.status, String(data?.error?.code ?? "unknown_error"));
      if (res.status < 500) throw error;
      lastError = error;
    } catch (error) {
      if (error instanceof BlobApiError && error.status < 500) throw error;
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 300 * (attempt + 1)));
  }
  throw lastError;
};

// deno-lint-ignore no-explicit-any
const toInfo = (b: any): BlobInfo => ({ url: b.url, pathname: b.pathname, size: Number(b.size), uploadedAt: new Date(b.uploadedAt) });

/** A file's details, or null when there is none at that path. */
export const headBlob = async (pathname: string): Promise<BlobInfo | null> => {
  try {
    return toInfo(await requestApi(`?${new URLSearchParams({ url: pathname })}`, { method: "GET" }));
  } catch (error) {
    if (error instanceof BlobApiError && (error.status === 404 || error.code === "not_found")) return null;
    throw error;
  }
};

export const deleteBlobUrls = async (urls: string[]) => {
  if (urls.length) await requestApi("/delete", { method: "POST", body: JSON.stringify({ urls }) });
};

export const listBlobs = async (prefix: string): Promise<BlobInfo[]> => {
  const found: BlobInfo[] = [];
  let cursor: string | undefined;
  do {
    const params = new URLSearchParams({ limit: "1000", prefix });
    if (cursor) params.set("cursor", cursor);
    const page = await requestApi(`?${params}`, { method: "GET" });
    for (const b of page.blobs ?? []) found.push(toInfo(b));
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
  return found;
};

/**
 * A client token, as @vercel/blob's generateClientTokenFromReadWriteToken makes it: the payload in
 * base64, signed with HMAC-SHA256 keyed by the read-write token.
 */
const clientToken = async (input: { pathname: string; maximumSizeInBytes: number; allowedContentTypes: string[]; validUntil: number }) => {
  const payload = Buffer.from(JSON.stringify({ ...input, addRandomSuffix: false, allowOverwrite: false })).toString("base64");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.BLOB_READ_WRITE_TOKEN), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const signature = Buffer.from(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload))).toString("hex");
  return `vercel_blob_client_${storeId()}_${Buffer.from(`${signature}.${payload}`).toString("base64")}`;
};

/**
 * Opens a file for reading. In the local test suite (VERCEL_BLOB_API_URL set) the public address is
 * served by the fake store too.
 */
const openBlob = async (url: string): Promise<ReadableStream<Uint8Array>> => {
  let target = url;
  if (env.ENVIRONMENT === "test" && env.BLOB_API_URL) {
    const u = new URL(url);
    target = `${env.BLOB_API_URL}/files${u.pathname}`;
  }
  const response = await fetch(target, { redirect: "error", cache: "no-store", signal: AbortSignal.timeout(READ_TIMEOUT_MS) });
  if (!response.ok || !response.body) throw createError("The uploaded file could not be read back. Try again.", "RELEASE_UPLOAD_INCOMPLETE", 502);
  return response.body;
};

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** True when the path is one this release's upload token could have allowed. */
export const isOwnBlobPath = (uuid: string, fileName: string, pathname: string) =>
  new RegExp(`^releases/${escape(uuid)}/${NONCE}/${escape(fileName)}$`).test(pathname);

/** A one-hour token that lets the admin panel put exactly this release's file, at most its signed size. */
export const uploadTokenFor = async (release: { uuid: string; fileName: string; size: number; kind: string }) => {
  const pathname = `releases/${release.uuid}/${randomBytes(12).toString("base64url")}/${release.fileName}`;
  const contentType = CONTENT_TYPES[release.kind];
  const validUntil = Date.now() + TOKEN_TTL_MS;
  const token = await clientToken({ pathname, maximumSizeInBytes: release.size, allowedContentTypes: [contentType], validUntil });
  return { token, pathname, content_type: contentType, valid_until: new Date(validUntil).toISOString() };
};

/** The first bytes of each installer kind: "MZ" for Windows, the ar header for a .deb. */
export const magicMatches = (kind: string, head: Uint8Array): boolean => {
  const text = (from: number, to: number) => Buffer.from(head.subarray(from, to)).toString("latin1");
  if (kind === "nsis") return head.length >= 2 && head[0] === 0x4d && head[1] === 0x5a;
  if (kind === "deb") return text(0, 8) === "!<arch>\n" && text(8, 21) === "debian-binary";
  return false;
};

const mismatch = (message: string) => createError(message, "RELEASE_FILE_MISMATCH", 400);

/**
 * Reads an uploaded file back and checks it against the signed manifest. Returns its public URL.
 * A file that fails a check is deleted before the error is thrown.
 */
export const verifyUploadedBlob = async (
  pathname: string,
  expected: { uuid: string; fileName: string; size: number; sha512: string; kind: string },
): Promise<string> => {
  if (!isOwnBlobPath(expected.uuid, expected.fileName, pathname)) throw createError("This upload is not for this release.", "RELEASE_UPLOAD_INVALID", 400);
  const found = await headBlob(pathname);
  if (!found) throw createError("The upload did not arrive. Try again.", "RELEASE_UPLOAD_INCOMPLETE", 400);
  const fail = async (message: string) => {
    await deleteBlobUrls([found.url]).catch(() => undefined);
    return mismatch(message);
  };
  if (!BLOB_URL.test(found.url)) throw await fail("The file storage answered with an unexpected address.");
  if (found.size !== expected.size) throw await fail("This file's size does not match its signature file. Choose the matching pair.");

  const hash = createHash("sha512");
  const first = new Uint8Array(64);
  let firstBytes = 0;
  let received = 0;
  try {
    const reader = (await openBlob(found.url)).getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.length;
      if (received > expected.size) {
        await reader.cancel().catch(() => undefined);
        break;
      }
      if (firstBytes < 64) {
        const take = value.subarray(0, 64 - firstBytes);
        first.set(take, firstBytes);
        firstBytes += take.length;
      }
      hash.update(value);
    }
  } catch {
    // A read that broke off says nothing about the file: keep it, so a retry can check it again.
    throw createError("The uploaded file could not be read back. Try again.", "RELEASE_UPLOAD_INCOMPLETE", 502);
  }
  if (received !== expected.size) throw await fail("The uploaded file is not the size its signature file says.");
  if (hash.digest("hex") !== expected.sha512) throw await fail("This file does not match its signature file (SHA-512 differs).");
  if (!magicMatches(expected.kind, first.subarray(0, firstBytes))) {
    throw await fail(expected.kind === "nsis" ? "This is not a Windows installer." : "This is not an Ubuntu .deb package.");
  }
  return found.url;
};

/** Deletes files by URL; only Blob release URLs are ever passed on. */
export const removeBlobs = async (urls: Array<string | null | undefined>) => {
  const own = urls.filter((u): u is string => typeof u === "string" && BLOB_URL.test(u));
  if (own.length) await deleteBlobUrls(own);
  return own.length;
};

/** Deletes every file under one release's folder, finished or not (a deleted draft). */
export const removeReleaseBlobs = async (uuid: string) => {
  const found = await listBlobs(`releases/${uuid}/`);
  return removeBlobs(found.map((b) => b.url));
};

/**
 * Deletes release files no row points at any more and older than the given age: an upload that was
 * never completed, or a delete that failed after a publish. Returns how many.
 */
export const sweepBlobs = async (liveUrls: Set<string>, olderThanMs: number, now = Date.now()) => {
  const found = await listBlobs("releases/");
  return removeBlobs(found.filter((b) => !liveUrls.has(b.url) && now - b.uploadedAt.getTime() > olderThanMs).map((b) => b.url));
};
