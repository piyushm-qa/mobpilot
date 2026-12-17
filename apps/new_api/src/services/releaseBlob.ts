import { createHash, randomBytes } from "crypto";
import { Readable } from "stream";
import { BlobNotFoundError, del, head, list } from "@vercel/blob";
import { generateClientTokenFromReadWriteToken } from "@vercel/blob/client";
import envs from "../utils/envConfig";
import { createError } from "../helpers/common";
import { magicMatches } from "./releaseStorage";

/**
 * Installer files in Vercel Blob (RELEASE_STORAGE=blob), for the cloud server.
 *
 * The admin panel uploads straight to Blob with a short-lived client token that allows exactly one
 * path, releases/<uuid>/<nonce>/<file name>, at most the signed size, for one hour. Nothing passes
 * through the function, so Vercel's 4.5 MB request limit does not apply. The server then reads
 * the file back and checks its size, first bytes and SHA-512 against the signed manifest before
 * the draft counts as uploaded; a file that fails is deleted.
 *
 * The nonce gives every attempt a fresh path, so a file that failed its check can never be served
 * from a cache in place of the right one. The file name in the path is the server's own
 * (downloadName), so a download is saved under a clean name.
 */

export interface BlobInfo {
  url: string;
  pathname: string;
  size: number;
  uploadedAt: Date;
}

/** The few Blob calls the server makes; tests put a fake in place (setBlobStoreForTests). */
export interface BlobStore {
  clientToken(input: { pathname: string; maximumSizeInBytes: number; allowedContentTypes: string[]; validUntil: number }): Promise<string>;
  head(pathname: string): Promise<BlobInfo | null>;
  open(url: string): Promise<Readable>;
  del(urls: string[]): Promise<void>;
  list(prefix: string): Promise<BlobInfo[]>;
}

const TOKEN_TTL_MS = 60 * 60 * 1000;
const READ_TIMEOUT_MS = 240_000;
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const NONCE = "[A-Za-z0-9_-]{16}";
const FILE = "[A-Za-z0-9._-]{1,200}";
/** A public file of a Vercel Blob store, under releases/. The desktop app accepts the same shape. */
export const BLOB_URL = new RegExp(`^https://[a-z0-9]+\\.public\\.blob\\.vercel-storage\\.com/releases/${UUID}/${NONCE}/${FILE}$`);

export const CONTENT_TYPES: Record<string, string> = {
  nsis: "application/vnd.microsoft.portable-executable",
  deb: "application/vnd.debian.binary-package",
};

const vercelStore = (): BlobStore => {
  const token = envs.BLOB_READ_WRITE_TOKEN;
  return {
    clientToken: (input) => generateClientTokenFromReadWriteToken({ token, ...input, addRandomSuffix: false, allowOverwrite: false }),
    head: async (pathname) => {
      try {
        const found = await head(pathname, { token });
        return { url: found.url, pathname: found.pathname, size: found.size, uploadedAt: new Date(found.uploadedAt) };
      } catch (error) {
        if (error instanceof BlobNotFoundError) return null;
        throw error;
      }
    },
    open: async (url) => {
      const response = await fetch(url, { redirect: "error", cache: "no-store", signal: AbortSignal.timeout(READ_TIMEOUT_MS) });
      if (!response.ok || !response.body) throw createError("The uploaded file could not be read back. Try again.", "RELEASE_UPLOAD_INCOMPLETE", 502);
      return Readable.fromWeb(response.body as any);
    },
    del: async (urls) => {
      if (urls.length) await del(urls, { token });
    },
    list: async (prefix) => {
      const found: BlobInfo[] = [];
      let cursor: string | undefined;
      do {
        const page = await list({ token, prefix, cursor, limit: 1000 });
        for (const b of page.blobs) found.push({ url: b.url, pathname: b.pathname, size: b.size, uploadedAt: new Date(b.uploadedAt) });
        cursor = page.hasMore ? page.cursor : undefined;
      } while (cursor);
      return found;
    },
  };
};

let store: BlobStore | null = null;
const blobs = () => (store ??= vercelStore());

/** Tests only: a fake Blob store, or null to go back to the real one. */
export const setBlobStoreForTests = (fake: BlobStore | null) => {
  store = fake;
};

export const blobMode = () => envs.RELEASE_STORAGE === "blob";

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** True when the path is one this release's upload token could have allowed. */
export const isOwnBlobPath = (uuid: string, fileName: string, pathname: string) =>
  new RegExp(`^releases/${escape(uuid)}/${NONCE}/${escape(fileName)}$`).test(pathname);

/** A one-hour token that lets the admin panel put exactly this release's file, at most its signed size. */
export const uploadTokenFor = async (release: { uuid: string; fileName: string; size: number; kind: string }) => {
  const pathname = `releases/${release.uuid}/${randomBytes(12).toString("base64url")}/${release.fileName}`;
  const contentType = CONTENT_TYPES[release.kind];
  const validUntil = Date.now() + TOKEN_TTL_MS;
  const token = await blobs().clientToken({ pathname, maximumSizeInBytes: release.size, allowedContentTypes: [contentType], validUntil });
  return { token, pathname, content_type: contentType, valid_until: new Date(validUntil).toISOString() };
};

const mismatch = (message: string) => createError(message, "RELEASE_FILE_MISMATCH", 400);

/**
 * Reads an uploaded file back and checks it against the signed manifest. Returns its public URL.
 * A file that fails a check is deleted before the error is thrown.
 */
export const verifyUploadedBlob = async (
  pathname: string,
  expected: { uuid: string; fileName: string; size: number; sha512: string; kind: string }
): Promise<string> => {
  if (!isOwnBlobPath(expected.uuid, expected.fileName, pathname)) throw createError("This upload is not for this release.", "RELEASE_UPLOAD_INVALID", 400);
  const found = await blobs().head(pathname);
  if (!found) throw createError("The upload did not arrive. Try again.", "RELEASE_UPLOAD_INCOMPLETE", 400);
  const fail = async (message: string) => {
    await blobs().del([found.url]).catch(() => undefined);
    return mismatch(message);
  };
  if (!BLOB_URL.test(found.url)) throw await fail("The file storage answered with an unexpected address.");
  if (found.size !== expected.size) throw await fail("This file's size does not match its signature file. Choose the matching pair.");

  const hash = createHash("sha512");
  const first: Buffer[] = [];
  let firstBytes = 0;
  let received = 0;
  try {
    for await (const chunk of await blobs().open(found.url)) {
      const piece = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      received += piece.length;
      if (received > expected.size) break;
      if (firstBytes < 64) {
        first.push(piece.subarray(0, 64 - firstBytes));
        firstBytes += Math.min(piece.length, 64 - firstBytes);
      }
      hash.update(piece);
    }
  } catch (error) {
    // A read that broke off says nothing about the file: keep it, so a retry can check it again.
    throw createError("The uploaded file could not be read back. Try again.", "RELEASE_UPLOAD_INCOMPLETE", 502);
  }
  if (received !== expected.size) throw await fail("The uploaded file is not the size its signature file says.");
  if (hash.digest("hex") !== expected.sha512) throw await fail("This file does not match its signature file (SHA-512 differs).");
  if (!magicMatches(expected.kind, Buffer.concat(first))) {
    throw await fail(expected.kind === "nsis" ? "This is not a Windows installer." : "This is not an Ubuntu .deb package.");
  }
  return found.url;
};

/** Deletes files by URL; only Blob release URLs are ever passed on. */
export const removeBlobs = async (urls: Array<string | null | undefined>) => {
  const own = urls.filter((u): u is string => typeof u === "string" && BLOB_URL.test(u));
  if (own.length) await blobs().del(own);
  return own.length;
};

/** Deletes every file under one release's folder, finished or not (a deleted draft). */
export const removeReleaseBlobs = async (uuid: string) => {
  const found = await blobs().list(`releases/${uuid}/`);
  return removeBlobs(found.map((b) => b.url));
};

/**
 * Deletes release files no row points at any more and older than the given age: an upload that was
 * never completed, or a delete that failed after a publish. Returns how many.
 */
export const sweepBlobs = async (liveUrls: Set<string>, olderThanMs: number, now = Date.now()) => {
  const found = await blobs().list("releases/");
  return removeBlobs(found.filter((b) => !liveUrls.has(b.url) && now - b.uploadedAt.getTime() > olderThanMs).map((b) => b.url));
};
