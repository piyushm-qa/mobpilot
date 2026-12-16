import fs from "fs";
import os from "os";
import path from "path";
import request from "supertest";
import { createHash, generateKeyPairSync, KeyObject, randomBytes, sign } from "crypto";
import { db } from "../src/models";
import envs from "../src/utils/envConfig";
import { clock } from "../src/utils/clock";
import { cleanupReleases, resetReleaseKeysForTests } from "../src/services/releaseService";
import { compareVersions, isNewer, parseVersion, versionBelow } from "../src/helpers/versions";
import { bearer, expectEnvelope, makeApp } from "./helpers/api";
import { makeAdmin, SignedInAdmin } from "./helpers/admin";

/**
 * Releases and the app's update check (services/releaseService.ts, routes/app.ts):
 * a draft from a signed manifest, the raw upload checked against it, publish/withdraw keeping one
 * latest release per platform, the update verdict, and the public resumable download.
 * Files go to a temporary RELEASES_DIR; the release key is generated here.
 */

const app = makeApp();
const RELEASES = "/api/admin/releases";
const releaseKey = generateKeyPairSync("ed25519");
const strangerKey = generateKeyPairSync("ed25519");
const saved = { dir: envs.RELEASES_DIR, keys: envs.RELEASE_PUBLIC_KEYS, max: envs.RELEASE_MAX_MB };
let dir: string;
let admin: SignedInAdmin;

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "mobpilot-releases-"));
  envs.RELEASES_DIR = dir;
  envs.RELEASE_PUBLIC_KEYS = releaseKey.publicKey.export({ format: "der", type: "spki" }).toString("base64");
  resetReleaseKeysForTests();
  admin = await makeAdmin(app);
});
afterAll(() => {
  envs.RELEASES_DIR = saved.dir;
  envs.RELEASE_PUBLIC_KEYS = saved.keys;
  envs.RELEASE_MAX_MB = saved.max;
  resetReleaseKeysForTests();
  fs.rmSync(dir, { recursive: true, force: true });
});
afterEach(() => clock.reset());

// Each test takes its own higher version numbers, so the "never lower than released" rule holds.
let minor = 0;
const nextVersion = () => `4.${++minor}.0`;

const installer = (kind: "nsis" | "deb", size = 4096) =>
  kind === "nsis"
    ? Buffer.concat([Buffer.from("MZ", "latin1"), randomBytes(size - 2)])
    : Buffer.concat([Buffer.from("!<arch>\ndebian-binary", "latin1"), randomBytes(size - 21)]);

const sha512 = (b: Buffer) => createHash("sha512").update(b).digest("hex");

interface Pkg {
  platform: "win32" | "linux";
  arch: "x64" | "arm64";
  kind: "nsis" | "deb";
  version: string;
  bytes: Buffer;
}

const pkg = (platform: "win32" | "linux" = "win32", version = nextVersion(), arch: "x64" | "arm64" = "x64"): Pkg => {
  const kind = platform === "win32" ? "nsis" : "deb";
  return { platform, arch, kind, version, bytes: installer(kind) };
};

const manifestOf = (p: Pkg, extra: Record<string, unknown> = {}) => ({
  v: 1, product: "mobpilot", platform: p.platform, arch: p.arch, kind: p.kind, version: p.version,
  file: p.kind === "nsis" ? `MobPilot-Setup-${p.version}.exe` : `mobpilot_${p.version}_amd64.deb`,
  size: p.bytes.length, sha512: sha512(p.bytes), ...extra,
});

const signed = (manifest: object, key: KeyObject = releaseKey.privateKey) => {
  const text = JSON.stringify(manifest);
  return { manifest: text, signature: sign(null, Buffer.from(text, "utf8"), key).toString("base64") };
};

const api = () => ({
  get: (p: string) => request(app).get(p).set(bearer(admin.accessToken)),
  post: (p: string, body?: object) => request(app).post(p).set(bearer(admin.accessToken)).send(body ?? {}),
  patch: (p: string, body: object) => request(app).patch(p).set(bearer(admin.accessToken)).send(body),
  delete: (p: string) => request(app).delete(p).set(bearer(admin.accessToken)),
  upload: (uuid: string, bytes: Buffer) =>
    request(app).put(`${RELEASES}/${uuid}/file`).set(bearer(admin.accessToken)).set("Content-Type", "application/octet-stream").send(bytes),
});

const createDraft = async (p: Pkg, body: Record<string, unknown> = {}) => {
  const res = await api().post(RELEASES, { ...signed(manifestOf(p)), notes: "Faster device list", ...body });
  return expectEnvelope(res, 201).release;
};

/** Draft, upload, publish. */
const ship = async (p: Pkg, body: Record<string, unknown> = {}) => {
  const draft = await createDraft(p, body);
  expectEnvelope(await api().upload(draft.uuid, p.bytes), 200);
  return expectEnvelope(await api().post(`${RELEASES}/${draft.uuid}/publish`), 200).release;
};

const check = (platform: string, version?: string, arch = "x64") => {
  const r = request(app).get("/api/app/update").set("X-Client-Platform", platform).set("X-Client-Arch", arch);
  return version ? r.set("X-Client-Version", version) : r;
};

describe("version numbers", () => {
  it("compare numerically, part by part, and never treat junk as a version", () => {
    expect(compareVersions(parseVersion("4.10.0")!, parseVersion("4.9.9")!)).toBe(1);
    expect(compareVersions(parseVersion("4.1")!, parseVersion("4.1.0")!)).toBe(0);
    expect(isNewer("4.1.1", "4.1.0")).toBe(true);
    expect(versionBelow("4.0.0", "4.1.0")).toBe(true);
    for (const junk of ["", "v4.1.0", "4.1.0-beta", "4..1", "1.2.3.4.5", "١.٢", null, 41]) expect(parseVersion(junk)).toBeNull();
  });
});

describe("drafts from a signed manifest", () => {
  it("creates a draft whose file name the server builds, and lists it", async () => {
    const p = pkg();
    const draft = await createDraft(p, { update_type: "required" });
    expect(draft).toMatchObject({
      platform: "win32", arch: "x64", kind: "nsis", version: p.version, status: "draft", is_latest: false,
      update_type: "required", file_name: `MobPilot-Setup-${p.version}.exe`, size_bytes: p.bytes.length, uploaded: false,
    });
    const list = expectEnvelope(await api().get(RELEASES), 200);
    expect(list.enabled).toBe(true);
    expect(list.releases.map((r: any) => r.uuid)).toContain(draft.uuid);
  });

  it("refuses a manifest signed with another key, or changed after signing", async () => {
    const p = pkg();
    expectEnvelope(await api().post(RELEASES, signed(manifestOf(p), strangerKey.privateKey)), 400, "RELEASE_SIGNATURE_INVALID");
    const good = signed(manifestOf(p));
    const changed = good.manifest.replace(`"size":${p.bytes.length}`, `"size":${p.bytes.length + 1}`);
    expectEnvelope(await api().post(RELEASES, { manifest: changed, signature: good.signature }), 400, "RELEASE_SIGNATURE_INVALID");
  });

  it("refuses a signed manifest with a wrong kind for its platform or unknown fields", async () => {
    const p = pkg();
    expectEnvelope(await api().post(RELEASES, signed(manifestOf(p, { kind: "deb" }))), 400, "RELEASE_MANIFEST_INVALID");
    expectEnvelope(await api().post(RELEASES, signed(manifestOf(p, { url: "http://elsewhere.example/x.exe" }))), 400, "RELEASE_MANIFEST_INVALID");
    expectEnvelope(await api().post(RELEASES, signed(manifestOf(p, { version: "4.1.0-beta" }))), 400, "RELEASE_MANIFEST_INVALID");
  });

  it("refuses a file larger than RELEASE_MAX_MB", async () => {
    envs.RELEASE_MAX_MB = 1;
    try {
      const p = pkg();
      expectEnvelope(await api().post(RELEASES, signed(manifestOf(p, { size: 2 * 1024 * 1024 }))), 413, "RELEASE_TOO_LARGE");
    } finally {
      envs.RELEASE_MAX_MB = saved.max;
    }
  });

  it("refuses a version that exists or is not newer than one already released", async () => {
    const shipped = await ship(pkg());
    expectEnvelope(await api().post(RELEASES, signed(manifestOf(pkg("win32", shipped.version)))), 409, "RELEASE_VERSION_EXISTS");
    const lower = shipped.version.replace(/^4\.(\d+)\.0$/, (_m: string, n: string) => `4.${Number(n) - 1}.5`);
    expectEnvelope(await api().post(RELEASES, signed(manifestOf(pkg("win32", lower)))), 409, "RELEASE_VERSION_NOT_NEWER");
  });

  it("is off when the server has no RELEASES_DIR", async () => {
    envs.RELEASES_DIR = "";
    try {
      expectEnvelope(await api().post(RELEASES, signed(manifestOf(pkg()))), 503, "RELEASES_OFF");
    } finally {
      envs.RELEASES_DIR = dir;
    }
  });

  it("needs an admin session from this PC", async () => {
    expectEnvelope(await request(app).get(RELEASES), 401, "UNAUTHENTICATED");
    expectEnvelope(await request(app).get(RELEASES).set("Host", "192.168.1.40:8790").set(bearer(admin.accessToken)), 404, "NOT_FOUND");
  });
});

describe("the installer upload", () => {
  it("accepts the exact file and keeps nothing of a refused one", async () => {
    const p = pkg();
    const draft = await createDraft(p);
    const tampered = Buffer.from(p.bytes);
    tampered[100] ^= 0xff;
    expectEnvelope(await api().upload(draft.uuid, tampered), 400, "RELEASE_FILE_MISMATCH");
    expectEnvelope(await api().upload(draft.uuid, p.bytes.subarray(0, 1000)), 400, "RELEASE_FILE_MISMATCH");
    expect(fs.readdirSync(dir).filter((f) => f.startsWith(draft.uuid))).toEqual([]);

    const done = expectEnvelope(await api().upload(draft.uuid, p.bytes), 200).release;
    expect(done.uploaded).toBe(true);
    expect(fs.readdirSync(dir)).toContain(`${draft.uuid}.bin`);
    expectEnvelope(await api().upload(draft.uuid, p.bytes), 409, "RELEASE_ALREADY_UPLOADED");
  });

  it("refuses a file with the right hash but the wrong first bytes (not an installer)", async () => {
    const p = pkg();
    p.bytes = Buffer.concat([Buffer.from("PK", "latin1"), randomBytes(4094)]); // a zip, signed as an exe
    const draft = await createDraft(p);
    expectEnvelope(await api().upload(draft.uuid, p.bytes), 400, "RELEASE_FILE_MISMATCH");
    const deb = pkg("linux");
    deb.bytes = Buffer.concat([Buffer.from("!<arch>\nnot-debian-x", "latin1"), randomBytes(2027)]);
    const debDraft = await createDraft(deb);
    expectEnvelope(await api().upload(debDraft.uuid, deb.bytes), 400, "RELEASE_FILE_MISMATCH");
  });

  it("cannot publish before the file is uploaded; a draft can be deleted with its file", async () => {
    const p = pkg();
    const draft = await createDraft(p);
    expectEnvelope(await api().post(`${RELEASES}/${draft.uuid}/publish`), 409, "RELEASE_NOT_UPLOADED");
    expectEnvelope(await api().upload(draft.uuid, p.bytes), 200);
    expectEnvelope(await api().delete(`${RELEASES}/${draft.uuid}`), 200);
    expect(fs.existsSync(path.join(dir, `${draft.uuid}.bin`))).toBe(false);
    expectEnvelope(await api().get(`${RELEASES}/${draft.uuid}`), 404, "RELEASE_NOT_FOUND");
  });
});

describe("publish, withdraw and the update check", () => {
  it("publishing makes the release the latest; older apps are offered it, newer and unknown platforms are not", async () => {
    const p = pkg("linux");
    const released = await ship(p);
    expect(released).toMatchObject({ status: "published", is_latest: true, file_name: `mobpilot_${p.version}_amd64.deb` });

    const offer = expectEnvelope(await check("linux", "4.0.0"), 200);
    expect(offer.status).toBe("update_available");
    expect(offer.release).toMatchObject({ version: p.version, download_path: `/api/app/releases/${released.uuid}/file`, sha512: sha512(p.bytes) });
    // The app checks the signature itself: the exact signed text and signature travel with the offer.
    expect(JSON.parse(offer.release.manifest)).toMatchObject({ version: p.version, sha512: sha512(p.bytes) });
    expect(typeof offer.release.signature).toBe("string");

    expect(expectEnvelope(await check("linux", p.version), 200).status).toBe("up_to_date");
    expect(expectEnvelope(await check("linux", "99.0.0"), 200).status).toBe("up_to_date");
    expect(expectEnvelope(await check("darwin", "1.0.0"), 200).status).toBe("up_to_date");
    // An unknown or broken version is offered the update and never blocked.
    expect(expectEnvelope(await check("linux", "garbage"), 200).status).toBe("update_available");
    expect(expectEnvelope(await check("linux"), 200).status).toBe("update_available");
    // Query fallback for clients that cannot set headers.
    expect(expectEnvelope(await request(app).get(`/api/app/update?platform=linux&arch=x64&version=4.0.0`), 200).status).toBe("update_available");
  });

  it("a required release stays required while it is newer than the app, even after an optional one", async () => {
    const required = await ship(pkg("linux", nextVersion(), "arm64"), { update_type: "required" });
    const optional = await ship(pkg("linux", nextVersion(), "arm64"));
    const below = expectEnvelope(await check("linux", "4.0.0", "arm64"), 200);
    expect(below.status).toBe("update_required");
    expect(below.release.version).toBe(optional.version);
    expect(expectEnvelope(await check("linux", required.version, "arm64"), 200).status).toBe("update_available");
  });

  it("withdrawing the latest gives \"latest\" back to the newest release still published", async () => {
    const first = await ship(pkg("win32", nextVersion(), "arm64"));
    const second = await ship(pkg("win32", nextVersion(), "arm64"));
    expect(expectEnvelope(await check("win32", "4.0.0", "arm64"), 200).release.version).toBe(second.version);
    const withdrawn = expectEnvelope(await api().post(`${RELEASES}/${second.uuid}/withdraw`), 200).release;
    expect(withdrawn).toMatchObject({ status: "withdrawn", is_latest: false });
    expect(expectEnvelope(await check("win32", "4.0.0", "arm64"), 200).release.version).toBe(first.version);
    // The withdrawn version can never be released again.
    expectEnvelope(await api().post(RELEASES, signed(manifestOf(pkg("win32", second.version, "arm64")))), 409, "RELEASE_VERSION_EXISTS");
    expectEnvelope(await request(app).get(`/api/app/releases/${second.uuid}/file`), 404, "RELEASE_NOT_FOUND");
  });

  it("two publishes at the same moment leave exactly one latest release", async () => {
    const a = pkg("win32");
    const b = pkg("win32");
    const [da, dbr] = [await createDraft(a), await createDraft(b)];
    expectEnvelope(await api().upload(da.uuid, a.bytes), 200);
    expectEnvelope(await api().upload(dbr.uuid, b.bytes), 200);
    const results = await Promise.all([api().post(`${RELEASES}/${da.uuid}/publish`), api().post(`${RELEASES}/${dbr.uuid}/publish`)]);
    expect(results.map((r) => r.status).sort()).toEqual(expect.arrayContaining([200]));
    const latest = await db.AppRelease.findAll({ where: { platform: "win32", arch: "x64", is_latest: true, deleted_at: null } });
    expect(latest).toHaveLength(1);
    expect(latest[0].get("version")).toBe(b.version);
  });

  it("notes and optional/required can change on a published release, not on a withdrawn one", async () => {
    const r = await ship(pkg("linux", nextVersion(), "arm64"));
    const edited = expectEnvelope(await api().patch(`${RELEASES}/${r.uuid}`, { notes: "Fixes the recording that stayed on", update_type: "required" }), 200);
    expect(edited.release).toMatchObject({ notes: "Fixes the recording that stayed on", update_type: "required" });
    await api().post(`${RELEASES}/${r.uuid}/withdraw`);
    expectEnvelope(await api().patch(`${RELEASES}/${r.uuid}`, { notes: "x" }), 409, "RELEASE_WITHDRAWN");
  });

  it("every release change is audited", async () => {
    const r = await ship(pkg("linux"));
    const actions = (await db.AuditLog.findAll({ where: { target_uuid: r.uuid }, order: [["id", "ASC"]] })).map((x: any) => x.get("action"));
    expect(actions).toEqual(["release.draft_created", "release.file_uploaded", "release.published"]);
  });
});

describe("the public download", () => {
  it("serves the published file under a name the server built, with its hash, and resumes with Range", async () => {
    const p = pkg("win32");
    const r = await ship(p);
    const full = await request(app).get(`/api/app/releases/${r.uuid}/file`).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => cb(null, Buffer.concat(chunks)));
    });
    expect(full.status).toBe(200);
    expect(Buffer.compare(full.body, p.bytes)).toBe(0);
    expect(full.headers["content-disposition"]).toContain(`MobPilot-Setup-${p.version}.exe`);
    expect(full.headers["x-content-sha512"]).toBe(sha512(p.bytes));
    expect(full.headers["accept-ranges"]).toBe("bytes");

    const part = await request(app).get(`/api/app/releases/${r.uuid}/file`).set("Range", "bytes=1000-").buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => cb(null, Buffer.concat(chunks)));
    });
    expect(part.status).toBe(206);
    expect(Buffer.compare(part.body, p.bytes.subarray(1000))).toBe(0);

    const downloads = expectEnvelope(await request(app).get("/api/app/downloads"), 200).downloads;
    expect(downloads.find((d: any) => d.platform === "win32" && d.arch === "x64").version).toBe(p.version);
  });

  it("drafts and unknown releases are not downloadable", async () => {
    const draft = await createDraft(pkg("win32"));
    expectEnvelope(await request(app).get(`/api/app/releases/${draft.uuid}/file`), 404, "RELEASE_NOT_FOUND");
    expectEnvelope(await request(app).get(`/api/app/releases/00000000-0000-4000-8000-000000000000/file`), 404, "RELEASE_NOT_FOUND");
    expectEnvelope(await request(app).get(`/api/app/releases/..%2F..%2Fpackage.json/file`), 400);
  });
});

describe("daily cleanup", () => {
  it("keeps the newest 3 files per platform and drops drafts older than 7 days", async () => {
    const shipped = [];
    for (let i = 0; i < 4; i++) shipped.push(await ship(pkg("linux")));
    const oldDraft = await createDraft(pkg("linux"));
    await db.AppRelease.update({ created_at: new Date(Date.now() - 8 * 86_400_000) }, { where: { uuid: oldDraft.uuid } });
    const result = await cleanupReleases();
    expect(result.files_removed).toBeGreaterThanOrEqual(1);
    expect(result.drafts_removed).toBeGreaterThanOrEqual(1);
    const newest = shipped.slice(-3).map((r) => r.uuid);
    for (const uuid of newest) expect(fs.existsSync(path.join(dir, `${uuid}.bin`))).toBe(true);
    expect(fs.existsSync(path.join(dir, `${shipped[0].uuid}.bin`))).toBe(false);
    expectEnvelope(await api().get(`${RELEASES}/${oldDraft.uuid}`), 404, "RELEASE_NOT_FOUND");
  });
});
