import { Request, Response } from "express";
import generalResponse, { fail } from "@/helpers/generalResponse";
import {
  checkForUpdate,
  completeBlobUpload,
  createDraft,
  createUploadToken,
  latestDownloads,
  deleteDraft,
  editRelease,
  findDownloadable,
  getRelease,
  listReleases,
  publishRelease,
  uploadReleaseFile,
  withdrawRelease,
} from "@/services/releaseService";
import { releaseFilePath } from "@/services/releaseStorage";
import { RequestMeta } from "@/services/sessionService";

const meta = (req: Request): RequestMeta => ({ ip: req.ip, userAgent: req.headers["user-agent"] });
const actor = (req: Request) => {
  const u = req.user!;
  return { id: u.id, uuid: u.uuid, roles: u.roles, is_super_admin: u.is_super_admin };
};

const handle =
  (run: (req: Request) => Promise<{ data: unknown; message: string; status?: number }>) => async (req: Request, res: Response) => {
    try {
      const { data, message, status } = await run(req);
      return generalResponse(res, data, message, "success", status ?? 200);
    } catch (error) {
      return fail(res, error);
    }
  };

export const list = handle(async () => ({ data: await listReleases(), message: "" }));
export const details = handle(async (req) => ({ data: { release: await getRelease(req.params.uuid) }, message: "" }));
export const create = handle(async (req) => ({
  data: { release: await createDraft(actor(req), req.body, meta(req)) },
  message: "Draft created. Upload the installer next.",
  status: 201,
}));
export const upload = handle(async (req) => ({ data: { release: await uploadReleaseFile(actor(req), req.params.uuid, req, meta(req)) }, message: "Installer uploaded" }));
/** Blob mode: a one-hour token for putting this draft's file straight into Blob. */
export const uploadToken = handle(async (req) => ({ data: { upload: await createUploadToken(req.params.uuid) }, message: "" }));
/** Blob mode: the file is in place; it is checked against the signed manifest. */
export const completeUpload = handle(async (req) => ({
  data: { release: await completeBlobUpload(actor(req), req.params.uuid, req.body.pathname, meta(req)) },
  message: "Installer uploaded",
}));
export const publish = handle(async (req) => ({ data: { release: await publishRelease(actor(req), req.params.uuid, meta(req)) }, message: "Published" }));
export const withdraw = handle(async (req) => ({ data: { release: await withdrawRelease(actor(req), req.params.uuid, meta(req)) }, message: "Withdrawn" }));
export const edit = handle(async (req) => ({ data: { release: await editRelease(actor(req), req.params.uuid, req.body, meta(req)) }, message: "Saved" }));
export const remove = handle(async (req) => ({ data: await deleteDraft(actor(req), req.params.uuid, meta(req)), message: "Draft deleted" }));

/** GET /api/app/update: always 200, so an old app never treats a server answer as an error. */
export const updateCheck = handle(async (req) => {
  const header = (name: string) => {
    const value = req.headers[name];
    return typeof value === "string" ? value : undefined;
  };
  const query = req.query as Record<string, string | undefined>;
  const data = await checkForUpdate({
    platform: header("x-client-platform") ?? query.platform,
    arch: header("x-client-arch") ?? query.arch,
    version: header("x-client-version") ?? query.version,
  });
  return { data, message: "" };
});

/** GET /api/app/downloads: the latest installer per platform, for the public download page. */
export const downloads = handle(async () => ({ data: { downloads: await latestDownloads() }, message: "" }));

let activeDownloads = 0;
const MAX_DOWNLOADS = 5;

/**
 * GET /api/app/releases/:uuid/file: the installer, resumable (Range) with an ETag from its
 * SHA-512. The saved name is built by the server. At most 5 downloads run at once. In Blob mode
 * it is a redirect to the file's own address, never cached, so a withdrawn release stops at once.
 */
export const download = async (req: Request, res: Response) => {
  try {
    const release = await findDownloadable(req.params.uuid);
    const blobUrl = release.get("blob_url") as string | null;
    if (blobUrl) {
      res.setHeader("Cache-Control", "no-store");
      return res.redirect(302, `${blobUrl}?download=1`);
    }
    if (activeDownloads >= MAX_DOWNLOADS) {
      res.setHeader("Retry-After", "30");
      return generalResponse(res, { retry_after: 30 }, "Many people are downloading right now. Try again in a moment.", "error", 503, "BUSY");
    }
    activeDownloads++;
    let released = false;
    const release1 = () => {
      if (!released) {
        released = true;
        activeDownloads--;
      }
    };
    res.on("close", release1);
    res.setHeader("ETag", `"${String(release.get("sha512")).slice(0, 64)}"`);
    res.setHeader("Cache-Control", "private, no-transform");
    res.setHeader("X-Content-Sha512", release.get("sha512"));
    res.attachment(release.get("file_name"));
    return res.sendFile(
      releaseFilePath(release.get("uuid")),
      {
        acceptRanges: true,
        etag: false,
        lastModified: false,
        dotfiles: "deny",
        headers: { "Content-Type": release.get("kind") === "deb" ? "application/vnd.debian.binary-package" : "application/vnd.microsoft.portable-executable" },
      },
      (error) => {
        release1();
        if (error && !res.headersSent) fail(res, error);
      }
    );
  } catch (error) {
    return fail(res, error);
  }
};
