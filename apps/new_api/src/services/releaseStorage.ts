import { createHash } from "crypto";
import fs from "fs";
import path from "path";
import { Transform } from "stream";
import { pipeline } from "stream/promises";
import { Request } from "express";
import envs from "../utils/envConfig";
import { createError } from "../helpers/common";

/**
 * Installer files on this PC's disk (RELEASES_DIR, outside the repository).
 *
 * An upload streams to "<uuid>.part" while it is counted and hashed, so it is never held in
 * memory; it becomes "<uuid>.bin" only after its size, SHA-512 and first bytes match the signed
 * manifest. File names on disk come from the release uuid, never from the uploader.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const FREE_SPACE_MARGIN_BYTES = 2 * 1024 ** 3;

/** Disk mode needs RELEASES_DIR; Blob mode (services/releaseBlob.ts) needs BLOB_READ_WRITE_TOKEN. */
export const releasesEnabled = () =>
  envs.RELEASE_STORAGE === "blob" ? Boolean(envs.BLOB_READ_WRITE_TOKEN) : Boolean(envs.RELEASES_DIR.trim());

export const releasesOff = () =>
  createError(
    envs.RELEASE_STORAGE === "blob"
      ? "Releases are off on this server (BLOB_READ_WRITE_TOKEN is empty)."
      : "Releases are off on this server (RELEASES_DIR is empty).",
    "RELEASES_OFF",
    503
  );

const root = () => {
  if (!envs.RELEASES_DIR.trim()) throw releasesOff();
  return path.resolve(envs.RELEASES_DIR.trim());
};

const fileFor = (uuid: string, ext: "bin" | "part") => {
  if (!UUID.test(uuid)) throw createError("Unknown release.", "RELEASE_NOT_FOUND", 404);
  return path.join(root(), `${uuid}.${ext}`);
};

export const releaseFilePath = (uuid: string) => fileFor(uuid, "bin");

export const ensureReleasesDir = async () => {
  await fs.promises.mkdir(root(), { recursive: true });
};

/** Free bytes on the releases disk, or null when the platform cannot tell. */
export const freeBytes = async (): Promise<number | null> => {
  try {
    await ensureReleasesDir();
    const stats = await fs.promises.statfs(root());
    return Number(stats.bavail) * Number(stats.bsize);
  } catch {
    return null;
  }
};

/** The first bytes of each installer kind: a Windows executable, a Debian package. */
export const magicMatches = (kind: string, head: Buffer): boolean => {
  if (kind === "nsis") return head.length >= 2 && head[0] === 0x4d && head[1] === 0x5a; // "MZ"
  if (kind === "deb") return head.subarray(0, 8).toString("latin1") === "!<arch>\n" && head.subarray(8, 21).toString("latin1") === "debian-binary";
  return false;
};

const readHead = async (file: string, bytes = 64): Promise<Buffer> => {
  const handle = await fs.promises.open(file, "r");
  try {
    const buffer = Buffer.alloc(bytes);
    const { bytesRead } = await handle.read(buffer, 0, bytes, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
};

const removeQuietly = (file: string) => fs.promises.rm(file, { force: true }).catch(() => undefined);

/**
 * Receives one raw upload (PUT, application/octet-stream) for a draft. Throws a 400 with a plain
 * reason when the file is not the one the manifest describes; nothing is kept in that case.
 */
export const receiveUpload = async (req: Request, uuid: string, expected: { size: number; sha512: string; kind: string }) => {
  const declared = req.headers["content-length"];
  if (declared !== undefined && Number(declared) !== expected.size) {
    throw createError("This file's size does not match its signature file. Choose the matching pair.", "RELEASE_FILE_MISMATCH", 400);
  }
  await ensureReleasesDir();
  const part = fileFor(uuid, "part");
  const final = fileFor(uuid, "bin");
  await removeQuietly(part);

  const hash = createHash("sha512");
  let received = 0;
  const meter = new Transform({
    transform(chunk: Buffer, _enc, callback) {
      received += chunk.length;
      if (received > expected.size) {
        return callback(createError("This file is larger than its signature file says.", "RELEASE_FILE_MISMATCH", 400));
      }
      hash.update(chunk);
      return callback(null, chunk);
    },
  });
  try {
    await pipeline(req, meter, fs.createWriteStream(part, { flags: "wx", mode: 0o600 }));
    if (received !== expected.size) {
      throw createError("The upload stopped before the whole file arrived. Try again.", "RELEASE_UPLOAD_INCOMPLETE", 400);
    }
    if (hash.digest("hex") !== expected.sha512) {
      throw createError("This file does not match its signature file (SHA-512 differs).", "RELEASE_FILE_MISMATCH", 400);
    }
    if (!magicMatches(expected.kind, await readHead(part))) {
      throw createError(
        expected.kind === "nsis" ? "This is not a Windows installer." : "This is not an Ubuntu .deb package.",
        "RELEASE_FILE_MISMATCH",
        400
      );
    }
    await fs.promises.rename(part, final);
  } catch (error) {
    await removeQuietly(part);
    throw error;
  }
};

export const removeReleaseFile = async (uuid: string) => {
  await removeQuietly(fileFor(uuid, "bin"));
  await removeQuietly(fileFor(uuid, "part"));
};

export const releaseFileExists = async (uuid: string) => {
  try {
    return (await fs.promises.stat(fileFor(uuid, "bin"))).isFile();
  } catch {
    return false;
  }
};

/** Removes unfinished uploads older than the given age. Returns how many. */
export const removeStaleParts = async (olderThanMs: number): Promise<number> => {
  if (!envs.RELEASES_DIR.trim()) return 0;
  let removed = 0;
  const dir = root();
  const entries = await fs.promises.readdir(dir).catch(() => [] as string[]);
  for (const name of entries) {
    if (!name.endsWith(".part")) continue;
    const stat = await fs.promises.stat(path.join(dir, name)).catch(() => null);
    if (stat && Date.now() - stat.mtimeMs > olderThanMs) {
      await removeQuietly(path.join(dir, name));
      removed++;
    }
  }
  return removed;
};
