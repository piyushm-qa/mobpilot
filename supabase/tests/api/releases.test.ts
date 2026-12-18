import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import {
  type Admin, STORE_ID, as, auditActions, blobState, call, createAdmin, db, envelope, get, installerBytes, keys, putBlob, resetBlob, sha512,
  signedManifest,
} from "./helpers";

/**
 * Releases and the app's update check: a draft from a signed manifest, the installer put into
 * Vercel Blob with an upload token (a fake store on this PC here) and read back against the
 * manifest, publish/withdraw keeping one latest release per platform, the update verdict and the
 * download redirect. The file starts from an empty releases table.
 */

const RELEASES = "/admin/releases";
const STORE = `https://${STORE_ID}.public.blob.vercel-storage.com`;
let admin: Admin;

beforeAll(async () => {
  await db`delete from app_releases`;
  await resetBlob();
  admin = await createAdmin();
});

let minor = 0;
const nextVersion = () => `4.${++minor}.0`;

interface Pkg {
  platform: "win32" | "linux";
  arch: "x64" | "arm64";
  version: string;
  bytes: Buffer;
}

const pkg = (platform: "win32" | "linux" = "win32", version = nextVersion(), arch: "x64" | "arm64" = "x64"): Pkg => ({
  platform, arch, version, bytes: installerBytes(platform === "win32" ? "nsis" : "deb"),
});

const signed = (p: Pkg, extra: Record<string, unknown> = {}, key?: string) =>
  signedManifest({ platform: p.platform, arch: p.arch, version: p.version, size: p.bytes.length, sha512: sha512(p.bytes), ...extra }, key);

const createDraft = async (p: Pkg, body: Record<string, unknown> = {}) =>
  envelope(await as(admin).post(RELEASES, { ...signed(p), notes: "Faster device list", ...body }), 201).release;

/** What the admin panel does: ask for a token, put the file into Blob, then say it is done. */
const upload = async (uuid: string, bytes: Buffer) => {
  const ticket = envelope(await as(admin).post(`${RELEASES}/${uuid}/upload-token`), 200).upload;
  await putBlob(ticket.pathname, bytes);
  return { ticket, res: await as(admin).post(`${RELEASES}/${uuid}/file/complete`, { pathname: ticket.pathname }) };
};

/** Draft, upload, publish. */
const ship = async (p: Pkg, body: Record<string, unknown> = {}) => {
  const draft = await createDraft(p, body);
  envelope((await upload(draft.uuid, p.bytes)).res, 200);
  return envelope(await as(admin).post(`${RELEASES}/${draft.uuid}/publish`), 200).release;
};

const check = (platform: string, version?: string, arch = "x64") =>
  get("/app/update", { headers: { "x-client-platform": platform, "x-client-arch": arch, ...(version ? { "x-client-version": version } : {}) } });

const filesOf = async (uuid: string) => (await blobState()).files.filter((f) => f.pathname.startsWith(`releases/${uuid}/`));
const hasFile = async (pathname: string) => (await blobState()).files.some((f) => f.pathname === pathname);

describe("drafts from a signed manifest", () => {
  it("creates a draft whose file name the server builds, and lists it", async () => {
    const p = pkg();
    const draft = await createDraft(p, { update_type: "required" });
    expect(draft).toMatchObject({
      platform: "win32", arch: "x64", kind: "nsis", version: p.version, status: "draft", is_latest: false,
      update_type: "required", file_name: `MobPilot-Setup-${p.version}.exe`, size_bytes: p.bytes.length, uploaded: false,
    });
    const list = envelope(await as(admin).get(RELEASES), 200);
    expect(list).toMatchObject({ enabled: true, storage: "blob", max_size_bytes: 500 * 1024 * 1024 });
    // deno-lint-ignore no-explicit-any
    expect(list.releases.map((r: any) => r.uuid)).toContain(draft.uuid);
  });

  it("refuses a manifest signed with another key, or changed after signing", async () => {
    const p = pkg();
    envelope(await as(admin).post(RELEASES, signed(p, {}, keys.untrustedRelease.private)), 400, "RELEASE_SIGNATURE_INVALID");
    const good = signed(p);
    const changed = good.manifest.replace(`"size":${p.bytes.length}`, `"size":${p.bytes.length + 1}`);
    envelope(await as(admin).post(RELEASES, { manifest: changed, signature: good.signature }), 400, "RELEASE_SIGNATURE_INVALID");
    envelope(await as(admin).post(RELEASES, { manifest: good.manifest, signature: "AAAA" }), 400);
  });

  it("refuses a signed manifest with a wrong kind for its platform, unknown fields or a junk version", async () => {
    const p = pkg();
    envelope(await as(admin).post(RELEASES, signed(p, { kind: "deb" })), 400, "RELEASE_MANIFEST_INVALID");
    envelope(await as(admin).post(RELEASES, signed(p, { url: "http://elsewhere.example/x.exe" })), 400, "RELEASE_MANIFEST_INVALID");
    envelope(await as(admin).post(RELEASES, signed(p, { version: "4.1.0-beta" })), 400, "RELEASE_MANIFEST_INVALID");
    envelope(await as(admin).post(RELEASES, signed(p, { platform: "darwin", kind: "dmg" })), 400, "RELEASE_MANIFEST_INVALID");
  });

  it("refuses a file larger than RELEASE_MAX_MB (500)", async () => {
    envelope(await as(admin).post(RELEASES, signed(pkg(), { size: 501 * 1024 * 1024 })), 413, "RELEASE_TOO_LARGE");
  });

  it("refuses a version that exists or is not newer than one already released", async () => {
    const shipped = await ship(pkg());
    envelope(await as(admin).post(RELEASES, signed(pkg("win32", shipped.version))), 409, "RELEASE_VERSION_EXISTS");
    const lower = shipped.version.replace(/^4\.(\d+)\.0$/, (_m: string, n: string) => `4.${Number(n) - 1}.5`);
    envelope(await as(admin).post(RELEASES, signed(pkg("win32", lower))), 409, "RELEASE_VERSION_NOT_NEWER");
  });

  it("needs an admin session with the releases permission", async () => {
    envelope(await get(RELEASES), 401, "UNAUTHENTICATED");
    const plain = await createAdmin("admin");
    await db`delete from role_permissions where role_id = (select id from roles where key = 'admin')
              and permission_id = (select id from permissions where key = 'releases.create')`;
    try {
      envelope(await as(plain).post(RELEASES, signed(pkg())), 403, "FORBIDDEN");
      envelope(await as(plain).get(RELEASES), 200);
    } finally {
      await db`insert into role_permissions (role_id, permission_id)
               select r.id, p.id from roles r, permissions p where r.key = 'admin' and p.key = 'releases.create' on conflict do nothing`;
    }
  });
});

describe("the installer upload through Vercel Blob", () => {
  it("gives an upload token for this release's path, signed size and installer type only, for an hour", async () => {
    const release = await createDraft(pkg());
    const now = Date.now();
    const ticket = envelope(await as(admin).post(`${RELEASES}/${release.uuid}/upload-token`), 200).upload;
    expect(ticket.pathname).toMatch(new RegExp(`^releases/${release.uuid}/[A-Za-z0-9_-]{16}/${release.file_name.replace(/\./g, "\\.")}$`));
    expect(ticket.content_type).toBe("application/vnd.microsoft.portable-executable");
    // The client token is the one @vercel/blob makes: HMAC-SHA256 of the payload, keyed by the store's token.
    expect(ticket.token.startsWith(`vercel_blob_client_${STORE_ID}_`)).toBe(true);
    const inner = Buffer.from(ticket.token.slice(`vercel_blob_client_${STORE_ID}_`.length), "base64").toString();
    const [signature, payload] = inner.split(".");
    expect(signature).toBe(createHmac("sha256", keys.blobToken).update(payload).digest("hex"));
    const scope = JSON.parse(Buffer.from(payload, "base64").toString());
    expect(scope).toMatchObject({
      pathname: ticket.pathname, maximumSizeInBytes: release.size_bytes, allowedContentTypes: [ticket.content_type],
      addRandomSuffix: false, allowOverwrite: false,
    });
    expect(scope.validUntil).toBeGreaterThan(now + 59 * 60_000);
    // A second of slack: the function's clock runs in Docker, not on this machine.
    expect(scope.validUntil).toBeLessThanOrEqual(Date.now() + 60 * 60_000 + 1_000);
    // The read-write token itself never reaches the panel.
    expect(JSON.stringify(ticket)).not.toContain(keys.blobToken);
    // Every request gets a fresh path, so a refused file is never served from a cache.
    const again = envelope(await as(admin).post(`${RELEASES}/${release.uuid}/upload-token`), 200).upload;
    expect(again.pathname).not.toBe(ticket.pathname);
  });

  it("checks the file in Blob against the signed manifest and deletes one that does not match", async () => {
    const p = pkg();
    const release = await createDraft(p);
    const other = await createDraft(pkg());

    // A path from another release's token.
    const foreign = envelope(await as(admin).post(`${RELEASES}/${other.uuid}/upload-token`), 200).upload;
    await putBlob(foreign.pathname, p.bytes);
    envelope(await as(admin).post(`${RELEASES}/${release.uuid}/file/complete`, { pathname: foreign.pathname }), 400, "RELEASE_UPLOAD_INVALID");
    // A path outside releases/ altogether.
    envelope(await as(admin).post(`${RELEASES}/${release.uuid}/file/complete`, { pathname: "../../etc/passwd" }), 400);

    // Nothing arrived.
    const ticket = envelope(await as(admin).post(`${RELEASES}/${release.uuid}/upload-token`), 200).upload;
    envelope(await as(admin).post(`${RELEASES}/${release.uuid}/file/complete`, { pathname: ticket.pathname }), 400, "RELEASE_UPLOAD_INCOMPLETE");

    // Same size, other bytes: refused and deleted.
    const tampered = Buffer.from(p.bytes);
    tampered[100] ^= 0xff;
    await putBlob(ticket.pathname, tampered);
    envelope(await as(admin).post(`${RELEASES}/${release.uuid}/file/complete`, { pathname: ticket.pathname }), 400, "RELEASE_FILE_MISMATCH");
    expect(await hasFile(ticket.pathname)).toBe(false);

    // Another size: refused before reading.
    const short = envelope(await as(admin).post(`${RELEASES}/${release.uuid}/upload-token`), 200).upload;
    await putBlob(short.pathname, p.bytes.subarray(0, 100));
    envelope(await as(admin).post(`${RELEASES}/${release.uuid}/file/complete`, { pathname: short.pathname }), 400, "RELEASE_FILE_MISMATCH");
    expect(await hasFile(short.pathname)).toBe(false);

    const good = await upload(release.uuid, p.bytes);
    expect(envelope(good.res, 200).release).toMatchObject({ uploaded: true, file_available: true });
    // No token for a draft that has its file, and a second file is refused and removed; the first stays.
    envelope(await as(admin).post(`${RELEASES}/${release.uuid}/upload-token`), 409, "RELEASE_ALREADY_UPLOADED");
    const second = `releases/${release.uuid}/CCCCCCCCCCCCCCCC/${release.file_name}`;
    await putBlob(second, p.bytes);
    envelope(await as(admin).post(`${RELEASES}/${release.uuid}/file/complete`, { pathname: second }), 409, "RELEASE_ALREADY_UPLOADED");
    expect(await hasFile(second)).toBe(false);
    expect(await hasFile(good.ticket.pathname)).toBe(true);
  });

  it("refuses a file with the right hash but the wrong first bytes (not an installer)", async () => {
    const zip = pkg();
    zip.bytes = Buffer.concat([Buffer.from("PK", "latin1"), randomBytes(4094)]); // a zip, signed as an exe
    const draft = await createDraft(zip);
    envelope((await upload(draft.uuid, zip.bytes)).res, 400, "RELEASE_FILE_MISMATCH");
    const deb = pkg("linux");
    deb.bytes = Buffer.concat([Buffer.from("!<arch>\nnot-debian-x", "latin1"), randomBytes(2027)]);
    const debDraft = await createDraft(deb);
    envelope((await upload(debDraft.uuid, deb.bytes)).res, 400, "RELEASE_FILE_MISMATCH");
    expect(await filesOf(draft.uuid)).toHaveLength(0);
    expect(await filesOf(debDraft.uuid)).toHaveLength(0);
  });

  it("cannot publish before the file is uploaded; a draft is deleted with its files", async () => {
    const p = pkg();
    const draft = await createDraft(p);
    envelope(await as(admin).post(`${RELEASES}/${draft.uuid}/publish`), 409, "RELEASE_NOT_UPLOADED");
    envelope((await upload(draft.uuid, p.bytes)).res, 200);
    // A second, unfinished upload under the same release goes too.
    await putBlob(`releases/${draft.uuid}/DDDDDDDDDDDDDDDD/${draft.file_name}`, p.bytes);
    envelope(await as(admin).delete(`${RELEASES}/${draft.uuid}`), 200);
    expect(await filesOf(draft.uuid)).toHaveLength(0);
    envelope(await as(admin).get(`${RELEASES}/${draft.uuid}`), 404, "RELEASE_NOT_FOUND");
  });

  it("calls Blob with the store's token, its id and API version 13", async () => {
    const calls = (await blobState()).calls;
    expect(calls.length).toBeGreaterThan(0);
    for (const c of calls) {
      expect(c.auth).toBe(`Bearer ${keys.blobToken}`);
      expect(c.store).toBe(STORE_ID);
      expect(c.version).toBe("13");
    }
  });
});

describe("publish, withdraw and the update check", () => {
  it("publishing makes the release the latest; older apps are offered it, newer and unknown platforms are not", async () => {
    const p = pkg("linux");
    const released = await ship(p);
    expect(released).toMatchObject({ status: "published", is_latest: true, file_name: `mobpilot_${p.version}_amd64.deb` });
    const [file] = await filesOf(released.uuid);

    const offer = envelope(await check("linux", "4.0.0"), 200);
    expect(offer.status).toBe("update_available");
    expect(offer.release).toMatchObject({
      version: p.version, download_path: `/api/app/releases/${released.uuid}/file`, download_url: `${STORE}/${file.pathname}`, sha512: sha512(p.bytes),
    });
    // The app checks the signature itself: the exact signed text and signature travel with the offer.
    expect(JSON.parse(offer.release.manifest)).toMatchObject({ version: p.version, sha512: sha512(p.bytes) });
    expect(typeof offer.release.signature).toBe("string");

    expect(envelope(await check("linux", p.version), 200).status).toBe("up_to_date");
    expect(envelope(await check("linux", "99.0.0"), 200).status).toBe("up_to_date");
    expect(envelope(await check("darwin", "1.0.0"), 200).status).toBe("up_to_date");
    // An unknown or broken version is offered the update and never blocked.
    expect(envelope(await check("linux", "garbage"), 200).status).toBe("update_available");
    expect(envelope(await check("linux"), 200).status).toBe("update_available");
    // Query fallback for clients that cannot set headers.
    expect(envelope(await get("/app/update?platform=linux&arch=x64&version=4.0.0"), 200).status).toBe("update_available");
  });

  it("a required release stays required while it is newer than the app, even after an optional one", async () => {
    const required = await ship(pkg("linux", nextVersion(), "arm64"), { update_type: "required" });
    const optional = await ship(pkg("linux", nextVersion(), "arm64"));
    const below = envelope(await check("linux", "4.0.0", "arm64"), 200);
    expect(below.status).toBe("update_required");
    expect(below.release.version).toBe(optional.version);
    expect(envelope(await check("linux", required.version, "arm64"), 200).status).toBe("update_available");
  });

  it("publishing removes the older file from Blob; withdrawing the latest hands \"latest\" back to a release with no file", async () => {
    const first = await ship(pkg("win32", nextVersion(), "arm64"));
    const firstFiles = await filesOf(first.uuid);
    expect(firstFiles).toHaveLength(1);
    const second = await ship(pkg("win32", nextVersion(), "arm64"));
    // Latest only: Blob's free plan holds 1 GB.
    expect(await filesOf(first.uuid)).toHaveLength(0);
    expect((await blobState()).deleted).toContain(`${STORE}/${firstFiles[0].pathname}`);
    expect(envelope(await as(admin).get(`${RELEASES}/${first.uuid}`), 200).release.file_available).toBe(false);
    envelope(await get(`/app/releases/${first.uuid}/file`, { redirect: "manual" }), 404, "RELEASE_NOT_FOUND");
    expect(envelope(await check("win32", "4.0.0", "arm64"), 200).release.version).toBe(second.version);

    const withdrawn = envelope(await as(admin).post(`${RELEASES}/${second.uuid}/withdraw`), 200).release;
    expect(withdrawn).toMatchObject({ status: "withdrawn", is_latest: false });
    expect(envelope(await as(admin).get(`${RELEASES}/${first.uuid}`), 200).release.is_latest).toBe(true);
    // The release that is latest again has no file any more, so apps are not offered anything.
    expect(envelope(await check("win32", "4.0.0", "arm64"), 200)).toMatchObject({ status: "up_to_date", release: null });
    // The withdrawn version can never be released again, and its file is no longer handed out.
    envelope(await as(admin).post(RELEASES, signed(pkg("win32", second.version, "arm64"))), 409, "RELEASE_VERSION_EXISTS");
    envelope(await get(`/app/releases/${second.uuid}/file`, { redirect: "manual" }), 404, "RELEASE_NOT_FOUND");
  });

  it("two publishes at the same moment leave exactly one latest release", async () => {
    const a = pkg("win32");
    const b = pkg("win32");
    const [da, dbr] = [await createDraft(a), await createDraft(b)];
    envelope((await upload(da.uuid, a.bytes)).res, 200);
    envelope((await upload(dbr.uuid, b.bytes)).res, 200);
    const results = await Promise.all([as(admin).post(`${RELEASES}/${da.uuid}/publish`), as(admin).post(`${RELEASES}/${dbr.uuid}/publish`)]);
    expect(results.map((r) => r.status)).toContain(200);
    for (const r of results) expect(r.status).toBeLessThan(500);
    const latest = await db`select version from app_releases where platform = 'win32' and arch = 'x64' and is_latest = true and deleted_at is null`;
    expect(latest).toHaveLength(1);
    expect(latest[0].version).toBe(b.version);
  });

  it("notes and optional/required can change on a published release, not on a withdrawn one", async () => {
    const r = await ship(pkg("linux", nextVersion(), "arm64"));
    const edited = envelope(await as(admin).patch(`${RELEASES}/${r.uuid}`, { notes: "Fixes the recording that stayed on", update_type: "required" }), 200);
    expect(edited.release).toMatchObject({ notes: "Fixes the recording that stayed on", update_type: "required" });
    await as(admin).post(`${RELEASES}/${r.uuid}/withdraw`);
    envelope(await as(admin).patch(`${RELEASES}/${r.uuid}`, { notes: "x" }), 409, "RELEASE_WITHDRAWN");
  });

  it("every release change is audited", async () => {
    const r = await ship(pkg("linux"));
    expect(await auditActions(r.uuid)).toEqual(["release.draft_created", "release.file_uploaded", "release.published"]);
  });
});

describe("the public download", () => {
  it("sends the download to the file's own address in Blob, never cached, and lists it on the download page", async () => {
    const p = pkg("win32");
    const r = await ship(p);
    const [file] = await filesOf(r.uuid);
    const res = await get(`/app/releases/${r.uuid}/file`, { redirect: "manual" });
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(`${STORE}/${file.pathname}?download=1`);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(file.pathname.endsWith(`/MobPilot-Setup-${p.version}.exe`)).toBe(true);

    const downloads = envelope(await get("/app/downloads"), 200).downloads;
    // deno-lint-ignore no-explicit-any
    expect(downloads.find((d: any) => d.platform === "win32" && d.arch === "x64")).toMatchObject({
      version: p.version, download_path: `/api/app/releases/${r.uuid}/file`, sha512: sha512(p.bytes),
    });
  });

  it("drafts and unknown releases are not downloadable", async () => {
    const draft = await createDraft(pkg("win32"));
    envelope(await get(`/app/releases/${draft.uuid}/file`, { redirect: "manual" }), 404, "RELEASE_NOT_FOUND");
    envelope(await get(`/app/releases/00000000-0000-4000-8000-000000000000/file`, { redirect: "manual" }), 404, "RELEASE_NOT_FOUND");
    envelope(await get(`/app/releases/..%2F..%2Fpackage.json/file`, { redirect: "manual" }), 400);
  });
});

describe("daily clean-up of releases", () => {
  it("drops drafts older than 7 days and sweeps files no release points at once they are a day old", async () => {
    const live = await ship(pkg("linux"));
    const [liveFile] = await filesOf(live.uuid);
    const oldDraft = await createDraft(pkg("linux"));
    await putBlob(`releases/${oldDraft.uuid}/EEEEEEEEEEEEEEEE/${oldDraft.file_name}`, installerBytes("deb"));
    await db`update app_releases set created_at = now() - interval '8 days' where uuid = ${oldDraft.uuid}`;
    const stale = `releases/${randomUUID()}/AAAAAAAAAAAAAAAA/MobPilot-Setup-1.0.0.exe`;
    const recent = `releases/${randomUUID()}/BBBBBBBBBBBBBBBB/MobPilot-Setup-1.0.1.exe`;
    await putBlob(stale, installerBytes("nsis"), 2 * 86_400_000);
    await putBlob(recent, installerBytes("nsis"), 3_600_000);

    const res = await call("GET", "/internal/cleanup", { headers: { authorization: `Bearer ${keys.cronSecret}` } });
    const done = envelope(res, 200);
    expect(done.failed).toEqual([]);
    expect(done.releases).toMatchObject({ drafts_removed: expect.any(Number), parts_removed: expect.any(Number) });
    expect(done.releases.drafts_removed).toBeGreaterThanOrEqual(1);
    expect(done.releases.parts_removed).toBeGreaterThanOrEqual(1);

    expect(await hasFile(stale)).toBe(false);
    expect(await hasFile(recent)).toBe(true);
    expect(await hasFile(liveFile.pathname)).toBe(true);
    expect(await filesOf(oldDraft.uuid)).toHaveLength(0);
    envelope(await as(admin).get(`${RELEASES}/${oldDraft.uuid}`), 404, "RELEASE_NOT_FOUND");
  });
});
