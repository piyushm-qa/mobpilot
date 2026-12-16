import request from "supertest";
import sharp from "sharp";
import { db } from "../src/models";
import { deleteObject, putObject } from "../src/utils/objectStorage";
import { replaceProfilePicture } from "../src/services/profilePictureService";
import { requireUploadSize } from "../src/middlewares/uploadGuards";
import { bearer, expectEnvelope, makeApp, verifiedUser } from "./helpers/api";

/**
 * Profile picture uploads (L014, .claude/docs/storage-and-uploads.md). S3 is mocked at the one
 * module that writes to it; the decoding, the database and the HTTP stack are real. Attack files
 * are harmless: they only carry a marker, and none may ever reach storage.
 */
jest.mock("../src/utils/objectStorage", () => ({
  putObject: jest.fn(async () => undefined),
  deleteObject: jest.fn(async () => undefined),
}));
const put = putObject as jest.MockedFunction<typeof putObject>;
const del = deleteObject as jest.MockedFunction<typeof deleteObject>;

const app = makeApp();
const MARKER = "MP-UPLOAD-TEST-L014";
const KEY = /^profile-pictures\/\d+\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(jpg|png|webp)$/;

const image = (format: "png" | "jpeg" | "webp" | "gif", width = 64, height = 48) =>
  sharp({ create: { width, height, channels: 3, background: "#5b4bf0" } })[format]().toBuffer();

const upload = (token: string, body: Buffer, filename: string, contentType: string) =>
  request(app).put("/api/user/update-profile-picture").set(bearer(token)).attach("profile_picture", body, { filename, contentType });

let token: string;
beforeAll(async () => {
  token = (await verifiedUser(app)).accessToken;
});
beforeEach(() => {
  put.mockClear();
  del.mockClear();
});

describe("an uploaded file must never run: disguised scripts are refused before storage", () => {
  it.each([
    ["an HTML page declared as a PNG", Buffer.from(`<html><body><!-- ${MARKER} --></body></html>`), "photo.png", "image/png"],
    ["an SVG with a script declared as a PNG", Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>/* ${MARKER} */</script></svg>`), "photo.png", "image/png"],
    ["a PHP file declared as a JPEG", Buffer.from(`<?php /* ${MARKER} */ ?>`), "avatar.jpg", "image/jpeg"],
    ["a double extension", Buffer.from(`<?php /* ${MARKER} */ ?>`), "cv.pdf.php", "image/jpeg"],
    ["a shell script declared as a WebP", Buffer.from(`#!/bin/sh\necho ${MARKER}\n`), "run.webp", "image/webp"],
  ])("%s → 400 INVALID_UPLOAD, nothing stored", async (_label, body, filename, contentType) => {
    const res = await upload(token, body, filename, contentType);
    expectEnvelope(res, 400, "INVALID_UPLOAD");
    expect(res.body.meta.message).toBe("Upload a JPEG, PNG, WebP or GIF image.");
    expect(put).not.toHaveBeenCalled();
  });

  it("refuses SVG even when it is declared honestly (it is a document that can run script)", async () => {
    const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>`);
    expectEnvelope(await upload(token, svg, "logo.svg", "image/svg+xml"), 400, "INVALID_UPLOAD");
    expect(put).not.toHaveBeenCalled();
  });

  it("strips a payload hidden behind a real image (PNG/PHP polyglot): only the re-encoded pixels are stored", async () => {
    const polyglot = Buffer.concat([await image("png"), Buffer.from(`<?php /* ${MARKER} */ ?>`)]);
    expectEnvelope(await upload(token, polyglot, "polyglot.png", "image/png"), 200);
    const stored = put.mock.calls[0][0];
    expect(stored.body.includes(Buffer.from(MARKER))).toBe(false);
    expect((await sharp(stored.body).metadata()).format).toBe("png");
  });
});

describe("accepted pictures are re-encoded and stored safely", () => {
  it("stores the decoded type under a server-built key, as an attachment, never with the client's name or type", async () => {
    const res = await upload(token, await image("png"), "../../evil name #1.html", "image/png");
    const data = expectEnvelope(res, 200);
    expect(put).toHaveBeenCalledTimes(1);
    const stored = put.mock.calls[0][0];
    expect(stored.key).toMatch(KEY);
    expect(stored.key).not.toContain("evil");
    expect(stored.contentType).toBe("image/png");
    expect(stored.contentDisposition).toBe('attachment; filename="profile-picture.png"');
    expect(data.profile_picture).toBe(`/${stored.key}`);

    const record = await db.File.findOne({ where: { key: `/${stored.key}` } });
    expect(record.get("mime_type")).toBe("image/png");
    expect(record.get("original_name")).toBe("evil name #1.html"); // a label only: no path
  });

  it("labels a file by what it is, not by what the client claims (JPEG bytes declared as PNG)", async () => {
    expectEnvelope(await upload(token, await image("jpeg"), "photo.png", "image/png"), 200);
    expect(put.mock.calls[0][0]).toMatchObject({ contentType: "image/jpeg" });
    expect(put.mock.calls[0][0].key).toMatch(/\.jpg$/);
  });

  it("removes EXIF data such as a phone photo's GPS position", async () => {
    const photo = await sharp({ create: { width: 40, height: 20, channels: 3, background: "#16875a" } })
      .jpeg()
      .withExif({ IFD0: { Copyright: MARKER }, IFD3: { GPSLatitudeRef: "N", GPSLatitude: "51/1 30/1 0/1" } })
      .toBuffer();
    expect((await sharp(photo).metadata()).exif).toBeDefined();
    expectEnvelope(await upload(token, photo, "IMG_0001.jpg", "image/jpeg"), 200);
    const stored = put.mock.calls[0][0].body;
    expect((await sharp(stored).metadata()).exif).toBeUndefined();
    expect(stored.includes(Buffer.from(MARKER))).toBe(false);
  });

  it("turns a sideways phone photo upright before the orientation tag is dropped", async () => {
    const sideways = await sharp({ create: { width: 400, height: 200, channels: 3, background: "#16875a" } })
      .jpeg()
      .withMetadata({ orientation: 6 }) // "rotate 90° to display"
      .toBuffer();
    expectEnvelope(await upload(token, sideways, "IMG_0002.jpg", "image/jpeg"), 200);
    const storedMeta = await sharp(put.mock.calls[0][0].body).metadata();
    expect([storedMeta.width, storedMeta.height, storedMeta.orientation]).toEqual([200, 400, undefined]);
  });

  it("resizes to at most 1024 px and stores a GIF as a still PNG", async () => {
    expectEnvelope(await upload(token, await image("webp", 3000, 2000), "big.webp", "image/webp"), 200);
    const big = await sharp(put.mock.calls[0][0].body).metadata();
    expect([big.format, big.width, big.height]).toEqual(["webp", 1024, 683]);
    expectEnvelope(await upload(token, await image("gif"), "anim.gif", "image/gif"), 200);
    expect(put.mock.calls[1][0]).toMatchObject({ contentType: "image/png" });
  });
});

describe("limits, errors and route order", () => {
  it("refuses a file just over 10 MB with 413 PAYLOAD_TOO_LARGE (multer's own limit)", async () => {
    const res = await upload(token, Buffer.alloc(10 * 1024 * 1024 + 1024, 1), "huge.png", "image/png");
    expectEnvelope(res, 413, "PAYLOAD_TOO_LARGE");
    expect(put).not.toHaveBeenCalled();
  });

  it("checks Content-Length before reading anything: missing 411, invalid 400, over the cap 413", () => {
    const run = (headers: Record<string, string>) => {
      const res: any = { statusCode: 0, body: null, status(c: number) { this.statusCode = c; return this; }, send(b: any) { this.body = b; return this; }, json(b: any) { this.body = b; return this; }, setHeader() {}, getHeader() { return undefined; } };
      const next = jest.fn();
      requireUploadSize(1024)({ headers } as any, res, next);
      return { status: res.statusCode, code: res.body?.meta?.code, passed: next.mock.calls.length === 1 };
    };
    expect(run({})).toMatchObject({ status: 411, code: "LENGTH_REQUIRED", passed: false });
    expect(run({ "content-length": "abc" })).toMatchObject({ status: 400, code: "INVALID_UPLOAD", passed: false });
    expect(run({ "content-length": String(1024 + 64 * 1024 + 1) })).toMatchObject({ status: 413, code: "PAYLOAD_TOO_LARGE", passed: false });
    expect(run({ "content-length": "2048" })).toMatchObject({ passed: true });
  });

  it("answers 400 when no file is sent", async () => {
    const res = await request(app).put("/api/user/update-profile-picture").set(bearer(token)).field("note", "no file");
    expectEnvelope(res, 400, "INVALID_UPLOAD");
  });

  it("hides storage errors: 503 UPLOAD_FAILED without S3's message", async () => {
    put.mockRejectedValueOnce(new Error("AccessDenied: arn:aws:s3:::secret-bucket-name"));
    const res = await upload(token, await image("png"), "a.png", "image/png");
    expectEnvelope(res, 503, "UPLOAD_FAILED");
    expect(JSON.stringify(res.body)).not.toContain("secret-bucket-name");
  });

  it("deletes the stored object again when attaching it fails (no orphan)", async () => {
    const file = { buffer: await image("png"), originalname: "a.png", mimetype: "image/png" } as Express.Multer.File;
    await expect(replaceProfilePicture(987654321, file)).rejects.toMatchObject({ code: "USER_NOT_FOUND" });
    expect(put).toHaveBeenCalledTimes(1);
    expect(del).toHaveBeenCalledWith(put.mock.calls[0][0].key);
  });

  it("needs a session: nothing is read or stored without one", async () => {
    const res = await request(app).put("/api/user/update-profile-picture").attach("profile_picture", await image("png"), "a.png");
    expectEnvelope(res, 401, "UNAUTHENTICATED");
    expect(put).not.toHaveBeenCalled();
  });

  it("the admin route checks the admin session before accepting any file", async () => {
    const res = await request(app)
      .put("/api/admin/releases/00000000-0000-4000-8000-000000000000/file")
      .set(bearer(token))
      .set("Content-Type", "application/octet-stream")
      .send(await image("png"));
    expect(res.status).toBe(401);
    expect(put).not.toHaveBeenCalled();
  });
});
