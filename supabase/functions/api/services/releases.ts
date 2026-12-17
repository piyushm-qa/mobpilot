import Joi from "joi";
import { Buffer } from "node:buffer";
import { advisoryXactLock, type Db, sql, tx } from "../lib/db.ts";
import { env } from "../lib/env.ts";
import { createError } from "../lib/http.ts";
import { sha256 } from "../lib/crypto.ts";
import type { RequestMeta } from "../lib/context.ts";
import { RELEASE_ARCHES, RELEASE_KINDS, RELEASE_PLATFORMS, type ReleasePlatform, type ReleaseUpdateType } from "../lib/constants.ts";
import { compareVersions, parseVersion, VERSION_PATTERN } from "../lib/versions.ts";
import { writeAudit } from "./audit.ts";
import type { AdminActor } from "./adminUsers.ts";
import {
  isOwnBlobPath,
  releasesEnabled,
  releasesOff,
  removeBlobs,
  removeReleaseBlobs,
  sweepBlobs,
  uploadTokenFor,
  verifyUploadedBlob,
} from "./blob.ts";
import { listedDownloads, mergeDownloads } from "./downloadList.ts";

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
 * - The files are in Vercel Blob (blob.ts); only the latest one per platform is kept.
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
  key: CryptoKey;
}

let keys: Promise<ReleaseKey[]> | null = null;

/** The public keys that may sign a release (RELEASE_PUBLIC_KEYS, base64 SPKI DER, comma-separated). */
const releaseKeys = (): Promise<ReleaseKey[]> =>
  (keys ??= Promise.all(
    env.RELEASE_PUBLIC_KEYS.split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .map(async (b64) => {
        const der = Buffer.from(b64, "base64");
        try {
          const key = await crypto.subtle.importKey("spki", der, { name: "Ed25519" }, false, ["verify"]);
          return { kid: sha256(der).slice(0, 16), key };
        } catch {
          throw new Error("Invalid configuration (RELEASE_PUBLIC_KEYS: Ed25519 keys only)");
        }
      }),
  ).catch((error) => {
    keys = null;
    throw error;
  }));

const invalidSignature = () =>
  createError("The signature file does not match a MobPilot release key. Sign the installer with npm run release:sign.", "RELEASE_SIGNATURE_INVALID", 400);

/** Checks the signature, then the manifest's fields. Returns the manifest and the signing key id. */
export const verifyManifest = async (manifestText: string, signatureB64: string): Promise<{ manifest: ReleaseManifest; kid: string }> => {
  const available = await releaseKeys();
  if (!available.length) throw createError("No release keys are set on this server (RELEASE_PUBLIC_KEYS).", "RELEASES_OFF", 503);
  const signature = Buffer.from(signatureB64, "base64");
  if (signature.length !== 64) throw invalidSignature();
  const data = new TextEncoder().encode(manifestText);
  let signer: ReleaseKey | undefined;
  for (const k of available) {
    try {
      if (await crypto.subtle.verify({ name: "Ed25519" }, k.key, signature, data)) {
        signer = k;
        break;
      }
    } catch {
      // not this key
    }
  }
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
const personName = (first: string | null, last: string | null) => (first ? [first, last].filter(Boolean).join(" ") : null);

// deno-lint-ignore no-explicit-any
type ReleaseRow = any;

const toDto = (r: ReleaseRow) => ({
  uuid: r.uuid,
  platform: r.platform,
  arch: r.arch,
  kind: r.kind,
  version: r.version,
  update_type: r.update_type,
  status: r.status,
  is_latest: Boolean(r.is_latest),
  notes: r.notes ?? null,
  file_name: r.file_name,
  size_bytes: Number(r.size_bytes),
  sha512: r.sha512,
  key_id: r.key_id,
  uploaded: Boolean(r.uploaded_at),
  file_available: Boolean(r.uploaded_at) && !r.file_removed_at,
  created_at: iso(r.created_at),
  published_at: iso(r.published_at),
  withdrawn_at: iso(r.withdrawn_at),
  created_by: personName(r.creator_first, r.creator_last),
  published_by: personName(r.publisher_first, r.publisher_last),
});

const selectWithPeople = (t: Db) => t`
  select r.*, c.first_name as creator_first, c.last_name as creator_last,
         p.first_name as publisher_first, p.last_name as publisher_last
    from app_releases r
    left join users c on c.id = r.created_by
    left join users p on p.id = r.published_by`;

const lockKey = (platform: string, arch: string) => `app_release:${platform}:${arch}`;

const actorType = (actor: AdminActor) => (actor.is_super_admin ? ("super_admin" as const) : ("user" as const));

const audit = (actor: AdminActor, action: string, release: ReleaseRow, meta: RequestMeta, t: Db, details?: Record<string, unknown>) =>
  writeAudit(
    {
      actorType: actorType(actor),
      actorUserUuid: actor.uuid,
      action,
      targetType: "app_release",
      targetUuid: release.uuid,
      ip: meta.ip,
      details: { platform: release.platform, arch: release.arch, version: release.version, ...details },
    },
    t,
  );

const notFound = () => createError("This release no longer exists. Refresh the list.", "RELEASE_NOT_FOUND", 404);

const loadForUpdate = async (t: Db, uuid: string): Promise<ReleaseRow> => {
  const [release] = await t`select * from app_releases where uuid = ${uuid} and deleted_at is null for update`;
  if (!release) throw notFound();
  await advisoryXactLock(t, lockKey(release.platform, release.arch));
  return release;
};

const versionsDesc = (a: { version: string }, b: { version: string }) => compareVersions(parseVersion(b.version)!, parseVersion(a.version)!);

/** Every release that is not deleted, newest first, with who runs which version now. */
export const listReleases = async () => {
  const rows = await sql`${selectWithPeople(sql)} where r.deleted_at is null order by r.created_at desc limit 200`;
  // People whose app checked in during the last 30 days, by platform and version.
  const clients = await sql`
    select client_platform as platform, client_version as version, count(distinct user_id)::int as people
      from user_sessions
     where client = 'desktop' and revoked_at is null and last_seen_at > now() - interval '30 days'
       and client_platform is not null
     group by client_platform, client_version
     order by client_platform, client_version`;
  let haveKeys = false;
  try {
    haveKeys = (await releaseKeys()).length > 0;
  } catch (error) {
    console.error("release keys:", error instanceof Error ? error.message : error);
  }
  return {
    enabled: releasesEnabled() && haveKeys,
    // The panel puts the file into Vercel Blob with an upload token.
    storage: "blob" as const,
    max_size_bytes: env.RELEASE_MAX_MB * 1024 * 1024,
    releases: rows.map(toDto),
    clients: [...clients],
  };
};

export const getRelease = async (uuid: string) => {
  const [release] = await sql`${selectWithPeople(sql)} where r.uuid = ${uuid} and r.deleted_at is null`;
  if (!release) throw notFound();
  return toDto(release);
};

/** Creates a draft from a signed manifest; the file comes next (createUploadToken). */
export const createDraft = async (
  actor: AdminActor,
  input: { manifest: string; signature: string; notes?: string | null; update_type?: ReleaseUpdateType },
  meta: RequestMeta,
) => {
  if (!releasesEnabled()) throw releasesOff();
  const { manifest, kid } = await verifyManifest(input.manifest, input.signature);
  const maxBytes = env.RELEASE_MAX_MB * 1024 * 1024;
  if (manifest.size > maxBytes) throw createError(`Installers can be at most ${env.RELEASE_MAX_MB} MB.`, "RELEASE_TOO_LARGE", 413);
  const uuid = await tx(async (t) => {
    await advisoryXactLock(t, lockKey(manifest.platform, manifest.arch));
    const [same] = await t`
      select uuid from app_releases
       where platform = ${manifest.platform} and arch = ${manifest.arch} and version = ${manifest.version} and deleted_at is null`;
    if (same) throw createError(`Version ${manifest.version} already exists for this platform.`, "RELEASE_VERSION_EXISTS", 409);
    const shipped = await t`
      select version from app_releases
       where platform = ${manifest.platform} and arch = ${manifest.arch} and status in ('published', 'withdrawn') and deleted_at is null`;
    const newest = shipped
      .map((r: { version: string }) => parseVersion(r.version))
      .filter(Boolean)
      .sort((a: number[], b: number[]) => compareVersions(b, a))[0];
    if (newest && compareVersions(parseVersion(manifest.version)!, newest) <= 0) {
      throw createError(
        `Version ${manifest.version} is not newer than ${newest.join(".")}, which was already released. Build a higher version.`,
        "RELEASE_VERSION_NOT_NEWER",
        409,
      );
    }
    const [release] = await t`
      insert into app_releases (platform, arch, kind, version, update_type, status, notes, file_name, size_bytes, sha512,
                                manifest, signature, key_id, created_by, created_at)
      values (${manifest.platform}, ${manifest.arch}, ${manifest.kind}, ${manifest.version}, ${input.update_type ?? "optional"},
              'draft', ${input.notes?.trim() || null}, ${downloadName(manifest)}, ${manifest.size}, ${manifest.sha512},
              ${input.manifest}, ${input.signature}, ${kid}, ${actor.id}, ${new Date()})
      returning *`;
    await audit(actor, "release.draft_created", release, meta, t);
    return release.uuid as string;
  });
  return getRelease(uuid);
};

const blobDraft = async (uuid: string): Promise<ReleaseRow> => {
  if (!releasesEnabled()) throw releasesOff();
  const [release] = await sql`select * from app_releases where uuid = ${uuid} and deleted_at is null`;
  if (!release) throw notFound();
  if (release.status !== "draft") throw createError("Only a draft takes a file.", "RELEASE_NOT_DRAFT", 409);
  return release;
};

/** Step 1: a one-hour token for the admin panel to put this draft's file straight into Blob. */
export const createUploadToken = async (uuid: string) => {
  const release = await blobDraft(uuid);
  if (release.uploaded_at) throw createError("This draft already has its file.", "RELEASE_ALREADY_UPLOADED", 409);
  return uploadTokenFor({ uuid, fileName: release.file_name, size: Number(release.size_bytes), kind: release.kind });
};

/**
 * Step 2: the admin panel says the file is in place. It is read back and checked against the
 * signed manifest before the draft counts as uploaded.
 */
export const completeBlobUpload = async (actor: AdminActor, uuid: string, pathname: string, meta: RequestMeta) => {
  const release = await blobDraft(uuid);
  const fileName = release.file_name as string;
  if (release.uploaded_at) {
    // A second file for a draft that already has one is never kept.
    const kept = release.blob_url as string | null;
    if (kept && isOwnBlobPath(uuid, fileName, pathname) && !kept.endsWith(`/${pathname}`)) {
      await removeBlobs([`${new URL(kept).origin}/${pathname}`]).catch(() => undefined);
    }
    throw createError("This draft already has its file.", "RELEASE_ALREADY_UPLOADED", 409);
  }
  const url = await verifyUploadedBlob(pathname, {
    uuid,
    fileName,
    size: Number(release.size_bytes),
    sha512: release.sha512,
    kind: release.kind,
  });
  try {
    await tx(async (t) => {
      const locked = await loadForUpdate(t, uuid);
      if (locked.status !== "draft" || locked.uploaded_at) throw createError("This draft changed meanwhile. Refresh.", "RELEASE_NOT_DRAFT", 409);
      const now = new Date();
      await t`update app_releases set uploaded_at = ${now}, blob_url = ${url}, updated_at = ${now} where id = ${locked.id}`;
      await audit(actor, "release.file_uploaded", locked, meta, t, { size_bytes: Number(locked.size_bytes), storage: "blob" });
    });
  } catch (error) {
    await removeBlobs([url]).catch(() => undefined);
    throw error;
  }
  return getRelease(uuid);
};

/** Makes a draft the latest release for its platform; every app checking in sees it. */
export const publishRelease = async (actor: AdminActor, uuid: string, meta: RequestMeta) => {
  const superseded: string[] = [];
  await tx(async (t) => {
    const release = await loadForUpdate(t, uuid);
    if (release.status !== "draft") throw createError("Only a draft can be published.", "RELEASE_NOT_DRAFT", 409);
    if (!release.uploaded_at || !release.blob_url) throw createError("Upload the installer before publishing.", "RELEASE_NOT_UPLOADED", 409);
    const [current] = await t`
      select id, version from app_releases
       where platform = ${release.platform} and arch = ${release.arch} and is_latest = true and deleted_at is null`;
    if (current && compareVersions(parseVersion(release.version)!, parseVersion(current.version)!) <= 0) {
      throw createError(`Version ${release.version} is not newer than the live ${current.version}.`, "RELEASE_VERSION_NOT_NEWER", 409);
    }
    const now = new Date();
    if (current) await t`update app_releases set is_latest = false, updated_at = ${now} where id = ${current.id}`;
    await t`
      update app_releases set status = 'published', is_latest = true, published_at = ${now}, published_by = ${actor.id}, updated_at = ${now}
       where id = ${release.id}`;
    // Latest only: Blob's free plan holds 1 GB, so older files of this platform go now.
    const older = await t`
      select id, blob_url from app_releases
       where platform = ${release.platform} and arch = ${release.arch} and status in ('published', 'withdrawn')
         and deleted_at is null and file_removed_at is null and id <> ${release.id} and blob_url is not null`;
    for (const r of older) {
      await t`update app_releases set file_removed_at = ${now}, updated_at = ${now} where id = ${r.id}`;
      superseded.push(r.blob_url);
    }
    await audit(actor, "release.published", release, meta, t, {
      update_type: release.update_type,
      replaced: current?.version ?? null,
      ...(superseded.length ? { files_removed: superseded.length } : {}),
    });
  });
  // After the commit: a failed delete leaves a file no row points at, which the daily sweep removes.
  await removeBlobs(superseded).catch((error) => console.error("release publish: removing older files failed:", error));
  return getRelease(uuid);
};

/** Takes a published release back; the newest release still published becomes the latest. */
export const withdrawRelease = async (actor: AdminActor, uuid: string, meta: RequestMeta) => {
  await tx(async (t) => {
    const release = await loadForUpdate(t, uuid);
    if (release.status !== "published") throw createError("Only a published release can be withdrawn.", "RELEASE_NOT_PUBLISHED", 409);
    const now = new Date();
    await t`
      update app_releases set status = 'withdrawn', is_latest = false, withdrawn_at = ${now}, withdrawn_by = ${actor.id}, updated_at = ${now}
       where id = ${release.id}`;
    const remaining = await t`
      select id, version from app_releases
       where platform = ${release.platform} and arch = ${release.arch} and status = 'published' and deleted_at is null`;
    const next = [...remaining].sort(versionsDesc)[0];
    if (next) await t`update app_releases set is_latest = true, updated_at = ${now} where id = ${next.id}`;
    await audit(actor, "release.withdrawn", release, meta, t, { now_latest: next?.version ?? null });
  });
  return getRelease(uuid);
};

/** Notes and optional/required can change on a draft or a published release. */
export const editRelease = async (
  actor: AdminActor,
  uuid: string,
  input: { notes?: string | null; update_type?: ReleaseUpdateType },
  meta: RequestMeta,
) => {
  await tx(async (t) => {
    const release = await loadForUpdate(t, uuid);
    if (release.status === "withdrawn") throw createError("A withdrawn release cannot change.", "RELEASE_WITHDRAWN", 409);
    const changes: Record<string, unknown> = {};
    if (input.notes !== undefined) changes.notes = input.notes?.trim() || null;
    if (input.update_type !== undefined) changes.update_type = input.update_type;
    if (!Object.keys(changes).length) return;
    const fields = Object.keys(changes);
    changes.updated_at = new Date();
    await t`update app_releases set ${t(changes)} where id = ${release.id}`;
    await audit(actor, "release.updated", release, meta, t, { fields, update_type: input.update_type });
  });
  return getRelease(uuid);
};

/** Deletes a draft and its file. Published and withdrawn releases stay as history. */
export const deleteDraft = async (actor: AdminActor, uuid: string, meta: RequestMeta) => {
  await tx(async (t) => {
    const release = await loadForUpdate(t, uuid);
    if (release.status !== "draft") throw createError("Only a draft can be deleted. Withdraw a published release instead.", "RELEASE_NOT_DRAFT", 409);
    await t`update app_releases set deleted_at = ${new Date()} where id = ${release.id}`;
    await audit(actor, "release.draft_deleted", release, meta, t);
  });
  if (releasesEnabled()) await removeReleaseBlobs(uuid).catch((error) => console.error("release draft: removing its file failed:", error));
  return { deleted: true };
};

// ------------------------------------------------------------------ the app's update check

export type UpdateVerdict = "up_to_date" | "update_available" | "update_required";

/**
 * The verdict rule: the app must update when any published required release is newer than it; it
 * may update when the latest is newer; an unknown version is never blocked. Withdrawn releases
 * count for neither.
 */
export const checkForUpdate = async (client: { platform?: string; arch?: string; version?: string }) => {
  const platform = (RELEASE_PLATFORMS as readonly string[]).includes(client.platform ?? "") ? client.platform! : null;
  const arch = (RELEASE_ARCHES as readonly string[]).includes(client.arch ?? "") ? client.arch! : "x64";
  const version = parseVersion(client.version);
  const checkedAt = () => new Date().toISOString();
  if (!platform) return { status: "up_to_date" as UpdateVerdict, release: null, checked_at: checkedAt() };
  const published = await sql`
    select version, update_type from app_releases
     where platform = ${platform} and arch = ${arch} and status = 'published' and deleted_at is null`;
  const [latest] = await sql`
    select * from app_releases
     where platform = ${platform} and arch = ${arch} and is_latest = true and status = 'published' and deleted_at is null`;
  const newerThanClient = (r: { version: string }) => version !== null && compareVersions(parseVersion(r.version)!, version) > 0;
  let status: UpdateVerdict;
  if (!latest) status = "up_to_date";
  else if (version === null) status = "update_available";
  else if (published.some((r: { update_type: string; version: string }) => r.update_type === "required" && newerThanClient(r))) status = "update_required";
  else if (newerThanClient(latest)) status = "update_available";
  else status = "up_to_date";
  const offer = latest && status !== "up_to_date" && latest.uploaded_at && !latest.file_removed_at ? latest : null;
  return {
    status: offer ? status : ("up_to_date" as UpdateVerdict),
    release: offer
      ? {
        uuid: offer.uuid,
        version: offer.version,
        update_type: offer.update_type,
        notes: offer.notes ?? null,
        file_name: offer.file_name,
        size_bytes: Number(offer.size_bytes),
        sha512: offer.sha512,
        manifest: offer.manifest,
        signature: offer.signature,
        key_id: offer.key_id,
        download_path: `/api/app/releases/${offer.uuid}/file`,
        // The file's own address, which desktop builds from 4.3.0 fetch directly.
        download_url: (offer.blob_url as string | null) ?? null,
        published_at: iso(offer.published_at),
      }
      : null,
    checked_at: checkedAt(),
  };
};

/**
 * The latest installer per platform, for the public download page (no notes, no manifest): this
 * server's own, or a newer one from DOWNLOAD_LIST_URL (downloadList.ts).
 */
export const latestDownloads = async () => {
  const rows = await sql`
    select * from app_releases where is_latest = true and status = 'published' and deleted_at is null
     order by platform asc, arch asc`;
  const own = rows
    .filter((r: ReleaseRow) => r.uploaded_at && !r.file_removed_at)
    .map((r: ReleaseRow) => ({
      platform: r.platform,
      arch: r.arch,
      version: r.version,
      file_name: r.file_name,
      size_bytes: Number(r.size_bytes),
      sha512: r.sha512,
      download_path: `/api/app/releases/${r.uuid}/file`,
      published_at: iso(r.published_at),
      // Releases here are signed for the in-app updater, which came with sign-in (4.1).
      sign_in: true,
    }));
  return mergeDownloads(own, await listedDownloads(env.DOWNLOAD_LIST_URL));
};

/** A published release whose file is still kept in Blob, for the public download route. */
export const findDownloadable = async (uuid: string): Promise<ReleaseRow> => {
  const [release] = await sql`select * from app_releases where uuid = ${uuid} and status = 'published' and deleted_at is null`;
  if (!release || !release.uploaded_at || release.file_removed_at || !release.blob_url) throw notFound();
  return release;
};

/**
 * Daily: keeps only the latest file per platform and arch (Blob's free plan holds 1 GB), drops
 * week-old drafts, and sweeps files no row points at that are older than a day.
 */
export const cleanupReleases = async (): Promise<{ files_removed: number; parts_removed: number; drafts_removed: number }> => {
  if (!releasesEnabled()) return { files_removed: 0, parts_removed: 0, drafts_removed: 0 };
  let filesRemoved = 0;
  const old = await sql`
    select id, blob_url from app_releases
     where status in ('published', 'withdrawn') and deleted_at is null and file_removed_at is null and is_latest = false`;
  for (const r of old) {
    await removeBlobs([r.blob_url]);
    await sql`update app_releases set file_removed_at = ${new Date()} where id = ${r.id}`;
    filesRemoved++;
  }
  const staleDrafts = await sql`
    select uuid from app_releases where status = 'draft' and deleted_at is null and created_at < now() - interval '7 days'`;
  for (const d of staleDrafts) {
    await sql`update app_releases set deleted_at = ${new Date()} where uuid = ${d.uuid}`;
    await removeReleaseBlobs(d.uuid);
  }
  const live = await sql`select blob_url from app_releases where deleted_at is null and file_removed_at is null and blob_url is not null`;
  const partsRemoved = await sweepBlobs(new Set(live.map((r: { blob_url: string }) => r.blob_url)), 24 * 3_600_000);
  return { files_removed: filesRemoved, parts_removed: partsRemoved, drafts_removed: staleDrafts.length };
};
