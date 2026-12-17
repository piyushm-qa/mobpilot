import { createHash, createPublicKey, KeyObject, verify } from "crypto";
import Joi from "joi";
import { Request } from "express";
import { QueryTypes, Transaction } from "sequelize";
import { db } from "../models";
import { createError } from "../helpers/common";
import {
  RELEASE_ARCHES,
  RELEASE_KINDS,
  RELEASE_PLATFORMS,
  ReleasePlatform,
  ReleaseUpdateType,
} from "../helpers/constants";
import { compareVersions, parseVersion, VERSION_PATTERN } from "../helpers/versions";
import { createAppRelease, findAllAppRelease, findOneAppRelease, updateAppRelease } from "../repositories/AppReleaseRepository";
import { advisoryXactLock } from "../utils/dbLocks";
import { writePlatformAudit } from "./auditService";
import { RequestMeta } from "./sessionService";
import { AdminActor } from "./adminUserService";
import {
  FREE_SPACE_MARGIN_BYTES,
  freeBytes,
  receiveUpload,
  releaseFileExists,
  releasesEnabled,
  releasesOff,
  removeReleaseFile,
  removeStaleParts,
} from "./releaseStorage";
import { blobMode, isOwnBlobPath, removeBlobs, removeReleaseBlobs, sweepBlobs, uploadTokenFor, verifyUploadedBlob } from "./releaseBlob";
import envs from "../utils/envConfig";
import { clock } from "../utils/clock";
import { listedDownloads, mergeDownloads } from "./downloadList";

/**
 * Desktop releases: the admin uploads an installer with the signature file that
 * scripts/release-sign.mjs wrote next to it, publishes it, and every signed-in app sees it.
 *
 * - A draft is made only from a manifest signed by one of RELEASE_PUBLIC_KEYS. The signature
 *   protects the file end to end: the app checks it again before installing, so neither this
 *   server nor the network can swap the installer.
 * - A version is never reused, and a new release must be newer than every release published
 *   before it on that platform (a downgrade cannot be offered).
 * - Publish and withdraw change "latest" under one advisory lock per platform and arch; the
 *   partial unique index turns any race into a clean error.
 */

export interface ReleaseManifest {
  v: 1;
  product: "mobpilot";
  platform: ReleasePlatform;
  arch: string;
  kind: string;
  version: string;
  file: string;
  size: number;
  sha512: string;
}

const MANIFEST_SCHEMA = Joi.object({
  v: Joi.number().valid(1).required(),
  product: Joi.string().valid("mobpilot").required(),
  platform: Joi.string().valid(...RELEASE_PLATFORMS).required(),
  arch: Joi.string().valid(...RELEASE_ARCHES).required(),
  kind: Joi.string().valid("nsis", "deb").required(),
  version: Joi.string().pattern(VERSION_PATTERN).required(),
  file: Joi.string().max(200).required(),
  size: Joi.number().integer().min(1).required(),
  sha512: Joi.string().pattern(/^[0-9a-f]{128}$/).required(),
  released_at: Joi.string().isoDate().optional(),
}).unknown(false);

interface ReleaseKey {
  kid: string;
  key: KeyObject;
}

let keys: ReleaseKey[] | null = null;

/** The public keys that may sign a release (RELEASE_PUBLIC_KEYS, base64 SPKI DER, comma-separated). */
const releaseKeys = (): ReleaseKey[] => {
  if (keys) return keys;
  keys = envs.RELEASE_PUBLIC_KEYS.split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((b64) => {
      const der = Buffer.from(b64, "base64");
      const key = createPublicKey({ key: der, format: "der", type: "spki" });
      if (key.asymmetricKeyType !== "ed25519") throw new Error("Invalid configuration (RELEASE_PUBLIC_KEYS: Ed25519 keys only)");
      return { kid: createHash("sha256").update(der).digest("hex").slice(0, 16), key };
    });
  return keys;
};

/** Tests only: forget the cached keys after changing envs.RELEASE_PUBLIC_KEYS. */
export const resetReleaseKeysForTests = () => {
  keys = null;
};

const invalidSignature = () =>
  createError("The signature file does not match a MobPilot release key. Sign the installer with npm run release:sign.", "RELEASE_SIGNATURE_INVALID", 400);

/** Checks the signature, then the manifest's fields. Returns the manifest and the signing key id. */
export const verifyManifest = (manifestText: string, signatureB64: string): { manifest: ReleaseManifest; kid: string } => {
  const available = releaseKeys();
  if (!available.length) throw createError("No release keys are set on this server (RELEASE_PUBLIC_KEYS).", "RELEASES_OFF", 503);
  const signature = Buffer.from(signatureB64, "base64");
  if (signature.length !== 64) throw invalidSignature();
  const data = Buffer.from(manifestText, "utf8");
  const signer = available.find((k) => {
    try {
      return verify(null, data, k.key, signature);
    } catch {
      return false;
    }
  });
  if (!signer) throw invalidSignature();
  let parsed: unknown;
  try {
    parsed = JSON.parse(manifestText);
  } catch {
    throw invalidSignature();
  }
  const { value, error } = MANIFEST_SCHEMA.validate(parsed);
  if (error) throw createError(`The signed manifest is not valid (${error.details[0]?.path.join(".")}).`, "RELEASE_MANIFEST_INVALID", 400);
  if (RELEASE_KINDS[value.platform as ReleasePlatform] !== value.kind) {
    throw createError("The signed manifest names the wrong installer kind for its platform.", "RELEASE_MANIFEST_INVALID", 400);
  }
  return { manifest: value as ReleaseManifest, kid: signer.kid };
};

/** The name a download is saved under: built here from the release, never taken from an upload. */
export const downloadName = (r: { platform: string; arch: string; version: string }) =>
  r.platform === "win32"
    ? `MobPilot-Setup-${r.version}${r.arch === "x64" ? "" : `-${r.arch}`}.exe`
    : `mobpilot_${r.version}_${r.arch === "x64" ? "amd64" : r.arch}.deb`;

const iso = (value: unknown) => (value ? new Date(value as string).toISOString() : null);

const toDto = (r: any) => ({
  uuid: r.get("uuid"),
  platform: r.get("platform"),
  arch: r.get("arch"),
  kind: r.get("kind"),
  version: r.get("version"),
  update_type: r.get("update_type"),
  status: r.get("status"),
  is_latest: Boolean(r.get("is_latest")),
  notes: r.get("notes") ?? null,
  file_name: r.get("file_name"),
  size_bytes: Number(r.get("size_bytes")),
  sha512: r.get("sha512"),
  key_id: r.get("key_id"),
  uploaded: Boolean(r.get("uploaded_at")),
  file_available: Boolean(r.get("uploaded_at")) && !r.get("file_removed_at"),
  created_at: iso(r.get("created_at")),
  published_at: iso(r.get("published_at")),
  withdrawn_at: iso(r.get("withdrawn_at")),
  created_by: r.creator ? [r.creator.get("first_name"), r.creator.get("last_name")].filter(Boolean).join(" ") : null,
  published_by: r.publisher ? [r.publisher.get("first_name"), r.publisher.get("last_name")].filter(Boolean).join(" ") : null,
});

const withPeople = [
  { model: db.User, as: "creator", attributes: ["first_name", "last_name"], required: false },
  { model: db.User, as: "publisher", attributes: ["first_name", "last_name"], required: false },
];

const lockKey = (platform: string, arch: string) => `app_release:${platform}:${arch}`;

const actorType = (actor: AdminActor) => (actor.is_super_admin ? ("super_admin" as const) : ("user" as const));

const audit = (actor: AdminActor, action: string, release: any, meta: RequestMeta, transaction: Transaction, details?: Record<string, unknown>) =>
  writePlatformAudit(
    {
      actorType: actorType(actor),
      actorUserUuid: actor.uuid,
      action,
      targetType: "app_release",
      targetUuid: release.get("uuid"),
      ip: meta.ip,
      details: { platform: release.get("platform"), arch: release.get("arch"), version: release.get("version"), ...details },
    },
    transaction
  );

const notFound = () => createError("This release no longer exists. Refresh the list.", "RELEASE_NOT_FOUND", 404);

const loadForUpdate = async (uuid: string, transaction: Transaction) => {
  const release = await findOneAppRelease({ where: { uuid, deleted_at: null }, lock: transaction.LOCK.UPDATE, transaction });
  if (!release) throw notFound();
  await advisoryXactLock(lockKey(release.get("platform"), release.get("arch")), transaction);
  return release;
};

/** Every release that is not deleted, newest first, with who runs which version now. */
export const listReleases = async () => {
  const rows = await findAllAppRelease({
    where: { deleted_at: null },
    include: withPeople,
    order: [["created_at", "DESC"]],
    limit: 200,
  });
  // People whose app checked in during the last 30 days, by platform and version.
  const clients = (await db.sequelize.query(
    `SELECT client_platform AS platform, client_version AS version, COUNT(DISTINCT user_id)::int AS people
       FROM user_sessions
      WHERE client = 'desktop' AND revoked_at IS NULL AND last_seen_at > now() - interval '30 days'
        AND client_platform IS NOT NULL
      GROUP BY client_platform, client_version
      ORDER BY client_platform, client_version`,
    { type: QueryTypes.SELECT }
  )) as Array<{ platform: string; version: string | null; people: number }>;
  return {
    enabled: releasesEnabled() && releaseKeys().length > 0,
    // disk: the panel PUTs the file here; blob: it puts the file into Vercel Blob with an upload token.
    storage: blobMode() ? ("blob" as const) : ("disk" as const),
    max_size_bytes: envs.RELEASE_MAX_MB * 1024 * 1024,
    releases: rows.map(toDto),
    clients,
  };
};

export const getRelease = async (uuid: string) => {
  const release = await findOneAppRelease({ where: { uuid, deleted_at: null }, include: withPeople });
  if (!release) throw notFound();
  return toDto(release);
};

/** Creates a draft from a signed manifest; the file comes next (uploadReleaseFile). */
export const createDraft = async (
  actor: AdminActor,
  input: { manifest: string; signature: string; notes?: string | null; update_type?: ReleaseUpdateType },
  meta: RequestMeta
) => {
  if (!releasesEnabled()) throw releasesOff();
  const { manifest, kid } = verifyManifest(input.manifest, input.signature);
  const maxBytes = envs.RELEASE_MAX_MB * 1024 * 1024;
  if (manifest.size > maxBytes) {
    throw createError(`Installers can be at most ${envs.RELEASE_MAX_MB} MB.`, "RELEASE_TOO_LARGE", 413);
  }
  const free = blobMode() ? null : await freeBytes();
  if (free !== null && free < manifest.size + FREE_SPACE_MARGIN_BYTES) {
    throw createError("Not enough free disk space on this PC for this installer.", "INSUFFICIENT_STORAGE", 507);
  }
  const uuid = await db.sequelize.transaction(async (transaction: Transaction) => {
    await advisoryXactLock(lockKey(manifest.platform, manifest.arch), transaction);
    const same = await findOneAppRelease({
      where: { platform: manifest.platform, arch: manifest.arch, version: manifest.version, deleted_at: null },
      attributes: ["uuid"],
      transaction,
    });
    if (same) throw createError(`Version ${manifest.version} already exists for this platform.`, "RELEASE_VERSION_EXISTS", 409);
    const shipped = await findAllAppRelease({
      where: { platform: manifest.platform, arch: manifest.arch, status: ["published", "withdrawn"], deleted_at: null },
      attributes: ["version"],
      transaction,
    });
    const newest = shipped
      .map((r: any) => parseVersion(r.get("version")))
      .filter(Boolean)
      .sort((a: number[], b: number[]) => compareVersions(b, a))[0];
    if (newest && compareVersions(parseVersion(manifest.version)!, newest) <= 0) {
      throw createError(
        `Version ${manifest.version} is not newer than ${newest.join(".")}, which was already released. Build a higher version.`,
        "RELEASE_VERSION_NOT_NEWER",
        409
      );
    }
    const release = await createAppRelease(
      {
        platform: manifest.platform,
        arch: manifest.arch,
        kind: manifest.kind,
        version: manifest.version,
        update_type: input.update_type ?? "optional",
        status: "draft",
        notes: input.notes?.trim() || null,
        file_name: downloadName(manifest),
        size_bytes: manifest.size,
        sha512: manifest.sha512,
        manifest: input.manifest,
        signature: input.signature,
        key_id: kid,
        created_by: actor.id,
        created_at: clock.now(),
      },
      { transaction }
    );
    await audit(actor, "release.draft_created", release, meta, transaction);
    return release.get("uuid") as string;
  });
  return getRelease(uuid);
};

const uploading = new Set<string>();

/** Receives the installer for a draft. No transaction is open while the bytes arrive. */
export const uploadReleaseFile = async (actor: AdminActor, uuid: string, req: Request, meta: RequestMeta) => {
  if (blobMode()) {
    throw createError("On this server the installer goes straight to file storage. Publish it from the admin panel.", "RELEASE_UPLOAD_DIRECT", 409);
  }
  const release = await findOneAppRelease({ where: { uuid, deleted_at: null } });
  if (!release) throw notFound();
  if (release.get("status") !== "draft") throw createError("Only a draft takes a file.", "RELEASE_NOT_DRAFT", 409);
  if (release.get("uploaded_at")) throw createError("This draft already has its file.", "RELEASE_ALREADY_UPLOADED", 409);
  if (uploading.has(uuid)) throw createError("This file is already being uploaded.", "RELEASE_UPLOAD_BUSY", 409);
  uploading.add(uuid);
  try {
    await receiveUpload(req, uuid, { size: Number(release.get("size_bytes")), sha512: release.get("sha512"), kind: release.get("kind") });
    await db.sequelize.transaction(async (transaction: Transaction) => {
      const locked = await loadForUpdate(uuid, transaction);
      if (locked.get("status") !== "draft") throw createError("This draft changed meanwhile. Refresh.", "RELEASE_NOT_DRAFT", 409);
      await updateAppRelease({ uploaded_at: clock.now(), updated_at: clock.now() }, { where: { id: locked.get("id") }, transaction });
      await audit(actor, "release.file_uploaded", locked, meta, transaction, { size_bytes: Number(locked.get("size_bytes")) });
    });
  } catch (error) {
    // A draft that lost its row meanwhile must not keep a file.
    if (!(await findOneAppRelease({ where: { uuid, deleted_at: null }, attributes: ["id"] }))) await removeReleaseFile(uuid);
    throw error;
  } finally {
    uploading.delete(uuid);
  }
  return getRelease(uuid);
};

const blobDraft = async (uuid: string) => {
  if (!blobMode()) throw createError("This server keeps installers on its own disk. Upload the file instead.", "RELEASE_UPLOAD_DISK", 409);
  if (!releasesEnabled()) throw releasesOff();
  const release = await findOneAppRelease({ where: { uuid, deleted_at: null } });
  if (!release) throw notFound();
  if (release.get("status") !== "draft") throw createError("Only a draft takes a file.", "RELEASE_NOT_DRAFT", 409);
  return release;
};

/** Blob mode, step 1: a one-hour token for the admin panel to put this draft's file straight into Blob. */
export const createUploadToken = async (uuid: string) => {
  const release = await blobDraft(uuid);
  if (release.get("uploaded_at")) throw createError("This draft already has its file.", "RELEASE_ALREADY_UPLOADED", 409);
  return uploadTokenFor({
    uuid,
    fileName: release.get("file_name"),
    size: Number(release.get("size_bytes")),
    kind: release.get("kind"),
  });
};

/**
 * Blob mode, step 2: the admin panel says the file is in place. It is read back and checked against
 * the signed manifest before the draft counts as uploaded.
 */
export const completeBlobUpload = async (actor: AdminActor, uuid: string, pathname: string, meta: RequestMeta) => {
  const release = await blobDraft(uuid);
  const fileName = release.get("file_name") as string;
  if (release.get("uploaded_at")) {
    // A second file for a draft that already has one is never kept.
    const kept = release.get("blob_url") as string | null;
    if (kept && isOwnBlobPath(uuid, fileName, pathname) && !kept.endsWith(`/${pathname}`)) {
      await removeBlobs([`${new URL(kept).origin}/${pathname}`]).catch(() => undefined);
    }
    throw createError("This draft already has its file.", "RELEASE_ALREADY_UPLOADED", 409);
  }
  const url = await verifyUploadedBlob(pathname, {
    uuid,
    fileName,
    size: Number(release.get("size_bytes")),
    sha512: release.get("sha512"),
    kind: release.get("kind"),
  });
  try {
    await db.sequelize.transaction(async (transaction: Transaction) => {
      const locked = await loadForUpdate(uuid, transaction);
      if (locked.get("status") !== "draft" || locked.get("uploaded_at")) {
        throw createError("This draft changed meanwhile. Refresh.", "RELEASE_NOT_DRAFT", 409);
      }
      await updateAppRelease({ uploaded_at: clock.now(), blob_url: url, updated_at: clock.now() }, { where: { id: locked.get("id") }, transaction });
      await audit(actor, "release.file_uploaded", locked, meta, transaction, { size_bytes: Number(locked.get("size_bytes")), storage: "blob" });
    });
  } catch (error) {
    await removeBlobs([url]).catch(() => undefined);
    throw error;
  }
  return getRelease(uuid);
};

const hasFile = async (release: any) => (blobMode() ? Boolean(release.get("blob_url")) : releaseFileExists(release.get("uuid")));

/** Makes a draft the latest release for its platform; every app checking in sees it. */
export const publishRelease = async (actor: AdminActor, uuid: string, meta: RequestMeta) => {
  const superseded: string[] = [];
  await db.sequelize.transaction(async (transaction: Transaction) => {
    const release = await loadForUpdate(uuid, transaction);
    if (release.get("status") !== "draft") throw createError("Only a draft can be published.", "RELEASE_NOT_DRAFT", 409);
    if (!release.get("uploaded_at") || !(await hasFile(release))) {
      throw createError("Upload the installer before publishing.", "RELEASE_NOT_UPLOADED", 409);
    }
    const current = await findOneAppRelease({
      where: { platform: release.get("platform"), arch: release.get("arch"), is_latest: true, deleted_at: null },
      transaction,
    });
    if (current && compareVersions(parseVersion(release.get("version"))!, parseVersion(current.get("version"))!) <= 0) {
      throw createError(`Version ${release.get("version")} is not newer than the live ${current.get("version")}.`, "RELEASE_VERSION_NOT_NEWER", 409);
    }
    const now = clock.now();
    if (current) await updateAppRelease({ is_latest: false, updated_at: now }, { where: { id: current.get("id") }, transaction });
    await updateAppRelease(
      { status: "published", is_latest: true, published_at: now, published_by: actor.id, updated_at: now },
      { where: { id: release.get("id") }, transaction }
    );
    if (blobMode()) {
      // Latest only: Blob's free plan holds 1 GB, so older files of this platform go now.
      const older = await findAllAppRelease({
        where: { platform: release.get("platform"), arch: release.get("arch"), status: ["published", "withdrawn"], deleted_at: null, file_removed_at: null },
        attributes: ["id", "blob_url"],
        transaction,
      });
      const gone = older.filter((r: any) => r.get("id") !== release.get("id") && r.get("blob_url"));
      for (const r of gone) {
        await updateAppRelease({ file_removed_at: now, updated_at: now }, { where: { id: r.get("id") }, transaction });
        superseded.push(r.get("blob_url"));
      }
    }
    await audit(actor, "release.published", release, meta, transaction, {
      update_type: release.get("update_type"),
      replaced: current?.get("version") ?? null,
      ...(superseded.length ? { files_removed: superseded.length } : {}),
    });
  });
  // After the commit: a failed delete leaves a file no row points at, which the daily sweep removes.
  await removeBlobs(superseded).catch((error) => console.error("release publish: removing older files failed:", error));
  return getRelease(uuid);
};

/** Takes a published release back; the newest release still published becomes the latest. */
export const withdrawRelease = async (actor: AdminActor, uuid: string, meta: RequestMeta) => {
  await db.sequelize.transaction(async (transaction: Transaction) => {
    const release = await loadForUpdate(uuid, transaction);
    if (release.get("status") !== "published") throw createError("Only a published release can be withdrawn.", "RELEASE_NOT_PUBLISHED", 409);
    const now = clock.now();
    await updateAppRelease(
      { status: "withdrawn", is_latest: false, withdrawn_at: now, withdrawn_by: actor.id, updated_at: now },
      { where: { id: release.get("id") }, transaction }
    );
    const remaining = await findAllAppRelease({
      where: { platform: release.get("platform"), arch: release.get("arch"), status: "published", deleted_at: null },
      attributes: ["id", "version"],
      transaction,
    });
    const next = remaining.sort((a: any, b: any) => compareVersions(parseVersion(b.get("version"))!, parseVersion(a.get("version"))!))[0];
    if (next) await updateAppRelease({ is_latest: true, updated_at: now }, { where: { id: next.get("id") }, transaction });
    await audit(actor, "release.withdrawn", release, meta, transaction, { now_latest: next?.get("version") ?? null });
  });
  return getRelease(uuid);
};

/** Notes and optional/required can change on a draft or a published release. */
export const editRelease = async (
  actor: AdminActor,
  uuid: string,
  input: { notes?: string | null; update_type?: ReleaseUpdateType },
  meta: RequestMeta
) => {
  await db.sequelize.transaction(async (transaction: Transaction) => {
    const release = await loadForUpdate(uuid, transaction);
    if (release.get("status") === "withdrawn") throw createError("A withdrawn release cannot change.", "RELEASE_WITHDRAWN", 409);
    const changes: Record<string, unknown> = {};
    if (input.notes !== undefined) changes.notes = input.notes?.trim() || null;
    if (input.update_type !== undefined) changes.update_type = input.update_type;
    if (!Object.keys(changes).length) return;
    await updateAppRelease({ ...changes, updated_at: clock.now() }, { where: { id: release.get("id") }, transaction });
    await audit(actor, "release.updated", release, meta, transaction, { fields: Object.keys(changes), update_type: input.update_type });
  });
  return getRelease(uuid);
};

/** Deletes a draft and its file. Published and withdrawn releases stay as history. */
export const deleteDraft = async (actor: AdminActor, uuid: string, meta: RequestMeta) => {
  if (uploading.has(uuid)) throw createError("This file is still being uploaded.", "RELEASE_UPLOAD_BUSY", 409);
  await db.sequelize.transaction(async (transaction: Transaction) => {
    const release = await loadForUpdate(uuid, transaction);
    if (release.get("status") !== "draft") throw createError("Only a draft can be deleted. Withdraw a published release instead.", "RELEASE_NOT_DRAFT", 409);
    await updateAppRelease({ deleted_at: clock.now() }, { where: { id: release.get("id") }, transaction });
    await audit(actor, "release.draft_deleted", release, meta, transaction);
  });
  if (blobMode()) await removeReleaseBlobs(uuid).catch((error) => console.error("release draft: removing its file failed:", error));
  else await removeReleaseFile(uuid);
  return { deleted: true };
};

// ------------------------------------------------------------------ the app's update check

export type UpdateVerdict = "up_to_date" | "update_available" | "update_required";

/**
 * The verdict rule (.claude/docs/force-update.md): the app must update when any published
 * required release is newer than it; it may update when the latest is newer; an unknown version
 * is never blocked. Withdrawn releases count for neither.
 */
export const checkForUpdate = async (client: { platform?: string; arch?: string; version?: string }) => {
  const platform = (RELEASE_PLATFORMS as readonly string[]).includes(client.platform ?? "") ? client.platform! : null;
  const arch = (RELEASE_ARCHES as readonly string[]).includes(client.arch ?? "") ? client.arch! : "x64";
  const version = parseVersion(client.version);
  if (!platform) return { status: "up_to_date" as UpdateVerdict, release: null, checked_at: clock.now().toISOString() };
  const published = await findAllAppRelease({
    where: { platform, arch, status: "published", deleted_at: null },
    attributes: ["uuid", "version", "update_type", "is_latest", "uploaded_at", "file_removed_at"],
  });
  const latest = await findOneAppRelease({ where: { platform, arch, is_latest: true, status: "published", deleted_at: null } });
  const newerThanClient = (r: any) => version !== null && compareVersions(parseVersion(r.get("version"))!, version) > 0;
  let status: UpdateVerdict;
  if (!latest) status = "up_to_date";
  else if (version === null) status = "update_available";
  else if (published.some((r: any) => r.get("update_type") === "required" && newerThanClient(r))) status = "update_required";
  else if (newerThanClient(latest)) status = "update_available";
  else status = "up_to_date";
  const offer = latest && status !== "up_to_date" && latest.get("uploaded_at") && !latest.get("file_removed_at") ? latest : null;
  return {
    status: offer ? status : ("up_to_date" as UpdateVerdict),
    release: offer
      ? {
          uuid: offer.get("uuid"),
          version: offer.get("version"),
          update_type: offer.get("update_type"),
          notes: offer.get("notes") ?? null,
          file_name: offer.get("file_name"),
          size_bytes: Number(offer.get("size_bytes")),
          sha512: offer.get("sha512"),
          manifest: offer.get("manifest"),
          signature: offer.get("signature"),
          key_id: offer.get("key_id"),
          download_path: `/api/app/releases/${offer.get("uuid")}/file`,
          // Blob mode: the file's own address, which desktop builds from 4.3.0 fetch directly.
          download_url: (offer.get("blob_url") as string | null) ?? null,
          published_at: iso(offer.get("published_at")),
        }
      : null,
    checked_at: clock.now().toISOString(),
  };
};

/**
 * The latest installer per platform, for the public download page (no notes, no manifest): this
 * server's own, or a newer one from DOWNLOAD_LIST_URL (services/downloadList.ts).
 */
export const latestDownloads = async () => {
  const rows = await findAllAppRelease({
    where: { is_latest: true, status: "published", deleted_at: null },
    order: [["platform", "ASC"], ["arch", "ASC"]],
  });
  const own = rows
    .filter((r: any) => r.get("uploaded_at") && !r.get("file_removed_at"))
    .map((r: any) => ({
      platform: r.get("platform"),
      arch: r.get("arch"),
      version: r.get("version"),
      file_name: r.get("file_name"),
      size_bytes: Number(r.get("size_bytes")),
      sha512: r.get("sha512"),
      download_path: `/api/app/releases/${r.get("uuid")}/file`,
      published_at: iso(r.get("published_at")),
      // Releases here are signed for the in-app updater, which came with sign-in (4.1).
      sign_in: true,
    }));
  return mergeDownloads(own, await listedDownloads(envs.DOWNLOAD_LIST_URL));
};

/** A published release whose file is still kept (on disk or in Blob), for the public download route. */
export const findDownloadable = async (uuid: string) => {
  const release = await findOneAppRelease({ where: { uuid, status: "published", deleted_at: null } });
  if (!release || !release.get("uploaded_at") || release.get("file_removed_at") || !(await hasFile(release))) throw notFound();
  return release;
};

/**
 * Daily. Disk: keeps the newest 3 files per platform and arch. Blob: keeps only the latest one's,
 * since the free plan holds 1 GB, and sweeps files no row points at. Both drop week-old drafts and
 * unfinished uploads older than a day.
 */
export const cleanupReleases = async (): Promise<{ files_removed: number; parts_removed: number; drafts_removed: number }> => {
  if (!releasesEnabled()) return { files_removed: 0, parts_removed: 0, drafts_removed: 0 };
  const blob = blobMode();
  let filesRemoved = 0;
  const shipped = await findAllAppRelease({
    where: { status: ["published", "withdrawn"], deleted_at: null, file_removed_at: null },
    attributes: ["id", "uuid", "platform", "arch", "version", "is_latest", "blob_url"],
  });
  const groups = new Map<string, any[]>();
  for (const r of shipped) {
    const key = `${r.get("platform")}:${r.get("arch")}`;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  for (const list of groups.values()) {
    list.sort((a, b) => compareVersions(parseVersion(b.get("version"))!, parseVersion(a.get("version"))!));
    for (const old of (blob ? list : list.slice(3)).filter((r) => !r.get("is_latest"))) {
      if (blob) await removeBlobs([old.get("blob_url")]);
      else await removeReleaseFile(old.get("uuid"));
      await updateAppRelease({ file_removed_at: clock.now() }, { where: { id: old.get("id") } });
      filesRemoved++;
    }
  }
  const staleDrafts = (await db.sequelize.query(
    `SELECT uuid FROM app_releases WHERE status = 'draft' AND deleted_at IS NULL AND created_at < now() - interval '7 days'`,
    { type: QueryTypes.SELECT }
  )) as Array<{ uuid: string }>;
  for (const d of staleDrafts) {
    if (uploading.has(d.uuid)) continue;
    await updateAppRelease({ deleted_at: clock.now() }, { where: { uuid: d.uuid } });
    if (blob) await removeReleaseBlobs(d.uuid);
    else await removeReleaseFile(d.uuid);
  }
  let partsRemoved: number;
  if (blob) {
    const live = await findAllAppRelease({ where: { deleted_at: null, file_removed_at: null }, attributes: ["blob_url"] });
    partsRemoved = await sweepBlobs(new Set(live.map((r: any) => r.get("blob_url")).filter(Boolean)), 24 * 3_600_000);
  } else {
    partsRemoved = await removeStaleParts(24 * 3_600_000);
  }
  return { files_removed: filesRemoved, parts_removed: partsRemoved, drafts_removed: staleDrafts.length };
};
