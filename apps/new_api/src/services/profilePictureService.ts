import { randomUUID } from "crypto";
import { basename } from "path";
import sharp from "sharp";
import { Transaction } from "sequelize";
import { db } from "../models";
import { createError } from "../helpers/common";
import { deleteObject, putObject } from "../utils/objectStorage";
import { updateProfilePictureService } from "./userService";

/**
 * Profile pictures: the bytes decide what is accepted (.claude/docs/storage-and-uploads.md:29-104).
 *
 * The file's name and declared type are client claims: an HTML page, an SVG with a script or a
 * PHP file can all claim to be image/png. So every upload is decoded with sharp, and only
 * JPEG, PNG, WebP and GIF pass. Each one is then rotated upright, resized and re-encoded, so what
 * is stored is a fresh raster image: any script, trailing payload (a PNG/PHP polyglot) or EXIF
 * data, including a phone's GPS position, is gone. The key, extension and stored type come from
 * the encoded result, never from the upload. SVG is refused: it is a document that can run
 * script.
 */
const MAX_INPUT_PIXELS = 40_000_000; // a small file can decode to a huge bitmap
const MAX_SIDE = 1024;

type Encoded = { format: "jpeg" | "png" | "webp"; ext: string; contentType: string };
const OUTPUT: Record<string, Encoded> = {
  jpeg: { format: "jpeg", ext: "jpg", contentType: "image/jpeg" },
  png: { format: "png", ext: "png", contentType: "image/png" },
  webp: { format: "webp", ext: "webp", contentType: "image/webp" },
  // A GIF is stored as a still PNG of its first frame.
  gif: { format: "png", ext: "png", contentType: "image/png" },
};

const NOT_AN_IMAGE = "Upload a JPEG, PNG, WebP or GIF image.";
const invalid = () => createError(NOT_AN_IMAGE, "INVALID_UPLOAD", 400);

export type NormalizedImage = { data: Buffer; ext: string; contentType: string; width: number; height: number };

export async function normalizeImage(input: Buffer): Promise<NormalizedImage> {
  let format: string | undefined;
  try {
    format = (await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS }).metadata()).format;
  } catch {
    throw invalid();
  }
  const output = format ? OUTPUT[format] : undefined;
  if (!output) throw invalid(); // SVG, HEIF, TIFF, PDF and anything sharp cannot read

  try {
    const pipeline = sharp(input, { limitInputPixels: MAX_INPUT_PIXELS, pages: 1 })
      .rotate() // upright from EXIF before the metadata is dropped
      .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: "inside", withoutEnlargement: true });
    const encoded =
      output.format === "jpeg"
        ? pipeline.jpeg({ quality: 85, mozjpeg: true })
        : output.format === "png"
          ? pipeline.png({ compressionLevel: 9 })
          : pipeline.webp({ quality: 85 });
    const { data, info } = await encoded.toBuffer({ resolveWithObject: true });
    return { data, ext: output.ext, contentType: output.contentType, width: info.width, height: info.height };
  } catch {
    throw invalid();
  }
}

/** The file name is kept only as a label: no path, no control characters, at most 255 characters. */
export const displayName = (originalName: string | undefined): string =>
  basename(String(originalName ?? "picture"))
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .slice(0, 255) || "picture";

/**
 * Validates, stores and attaches a new profile picture for `userId`. The object key is
 * `profile-pictures/<user id>/<uuid>.<ext>`, built here and never from the upload. If the
 * database update fails, the stored object is deleted again, so no orphan is left behind.
 */
export async function replaceProfilePicture(userId: number | string, file: Express.Multer.File) {
  if (!file?.buffer?.length) throw createError("Choose a picture to upload.", "INVALID_UPLOAD", 400);
  const image = await normalizeImage(file.buffer);
  const key = `profile-pictures/${userId}/${randomUUID()}.${image.ext}`;

  try {
    await putObject({
      key,
      body: image.data,
      contentType: image.contentType,
      // Opening the file's URL downloads it instead of rendering it; <img> still shows it.
      contentDisposition: `attachment; filename="profile-picture.${image.ext}"`,
    });
  } catch (error) {
    // Name only: S3 messages can carry bucket names and request ids.
    console.error(`[upload] storing a profile picture failed: ${(error as Error)?.name ?? "error"}`);
    throw createError("We couldn't save the picture. Try again in a moment.", "UPLOAD_FAILED", 503);
  }

  try {
    return await db.sequelize.transaction((transaction: Transaction) =>
      updateProfilePictureService(
        userId,
        { key: `/${key}`, originalName: displayName(file.originalname), mimeType: image.contentType, size: image.data.length },
        transaction
      )
    );
  } catch (error) {
    await deleteObject(key).catch(() => undefined);
    throw error;
  }
}
