import { DeleteObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import envs from "./envConfig";
import { s3Client } from "./multerConfig";

/**
 * The one place that writes user files to S3. Callers pass the stored type and disposition
 * explicitly: never the client's claimed MIME type (.claude/docs/storage-and-uploads.md:107-121).
 */
export type StoredObject = {
  key: string;
  body: Buffer;
  /** From the decoded format, never from the upload. */
  contentType: string;
  contentDisposition: string;
};

const bucket = (): string => {
  if (!envs.AWS_S3_BUCKET) throw new Error("S3 bucket not configured");
  return envs.AWS_S3_BUCKET;
};

export async function putObject(object: StoredObject): Promise<void> {
  await s3Client.send(
    new PutObjectCommand({
      Bucket: bucket(),
      Key: object.key,
      Body: object.body,
      ContentLength: object.body.length,
      ContentType: object.contentType,
      ContentDisposition: object.contentDisposition,
    })
  );
}

/** Best effort: a missing object counts as deleted. */
export async function deleteObject(key: string): Promise<void> {
  await s3Client.send(new DeleteObjectCommand({ Bucket: bucket(), Key: key }));
}
