import { Request, Response, NextFunction } from "express";
import multer from "multer";
import { S3Client } from "@aws-sdk/client-s3";
import multerS3 from "multer-s3";
import { extname } from "path";
import envs from "./envConfig";
import generalResponse from "../helpers/generalResponse";

// S3 client, created on first use (lazy singleton, .claude/docs/design-patterns.md:61-65):
// processes that never upload (tests, migrations, seeders, the tenant worker) need no AWS settings.
let realS3Client: S3Client | null = null;
const getS3Client = (): S3Client => {
  if (!realS3Client) {
    realS3Client = new S3Client({
      region: envs.AWS_REGION,
      credentials: {
        accessKeyId: envs.AWS_ACCESS_KEY_ID,
        secretAccessKey: envs.AWS_SECRET_ACCESS_KEY,
      },
    });
  }
  return realS3Client;
};
const s3Client = new Proxy({} as S3Client, {
  get(_target, prop) {
    const client = getS3Client() as any;
    const value = client[prop];
    return typeof value === "function" ? value.bind(client) : value;
  },
});

const BUCKET_NAME = envs.AWS_S3_BUCKET;

// Helper function to determine the appropriate S3 folder path
const getS3FolderPath = (fieldname: string): string => {
  if (fieldname.includes("profile_picture")) {
    return `profile_picture/`;
  } else {
    return `${fieldname}/`;
  }
};

// Configure storage
const s3Storage = multerS3({
  s3: s3Client,
  bucket: BUCKET_NAME,
  acl: "private",
  metadata: (req, file, cb) => {
    cb(null, { fieldName: file.fieldname });
  },
  key: (req: Request, file, cb) => {
    const folderPath = getS3FolderPath(file.fieldname);
    const filename = `${Date.now()}_${file.fieldname}_${
      req?.files?.length ?? 1
    }_${extname(file.originalname)}`;
    req.body[file.fieldname] = `${folderPath}${filename}`;
    cb(null, `${folderPath}${filename}`);
  },
});

// File type checker
const checkFileType = (
  file: Express.Multer.File,
  cb: multer.FileFilterCallback,
  fileType: string[]
) => {
  if (fileType.length > 0) {
    if (fileType.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(
        new Error(
          `Only${fileType.map(
            (type) => ` ${type.replace("image/", ".")}`
          )} file format allowed!`
        )
      );
    }
  } else {
    cb(null, true);
  }
};

// Export the multer configuration as middleware
// Common file type configurations
export const IMAGE_TYPES = [
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/gif",
  "image/webp",
  "image/svg+xml",
];
export const DOCUMENT_TYPES = [
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
];
export const VIDEO_TYPES = ["video/mp4", "video/avi", "video/mov", "video/wmv"];

// Pre-configured multer instances for common use cases
export const imageUploadConfig = () => multerInterceptorConfig(IMAGE_TYPES, 5); // 5MB limit
export const documentUploadConfig = () =>
  multerInterceptorConfig(DOCUMENT_TYPES, 10); // 10MB limit
export const videoUploadConfig = () =>
  multerInterceptorConfig(VIDEO_TYPES, 100); // 100MB limit

export const multerInterceptorConfig = (
  filetype: string[] = [],
  filesize: number | null = null
) => {
  const upload = multer({
    storage: s3Storage,
    limits: {
      fileSize: filesize ? filesize * 1024 * 1024 : undefined,
    },
    fileFilter: (req, file, cb) => {
      checkFileType(file, cb, filetype);
    },
  }).any();

  // Return middleware function
  return (req: Request, res: Response, next: NextFunction) => {
    upload(req, res, (err) => {
      if (err) {
        console.log("Multer error:", err);

        if (err instanceof multer.MulterError) {
          return generalResponse(res, null, err.message, "error", 400);
        }
        return generalResponse(res, null, err.message, "error", 500);
      }
      next();
    });
  };
};

// Simple multer config - just memory storage
export const multerInterceptorConfigSingleImageUpload = (
  filetype: string[] = [],
  filesize: number | null = null
) => {
  const upload = multer({
    storage: multer.memoryStorage(), // Just store in memory
    limits: {
      fileSize: filesize ? filesize * 1024 * 1024 : undefined,
    },
    fileFilter: (req, file, cb) => {
      checkFileType(file, cb, filetype);
    },
  }).single("image");

  return (req: Request, res: Response, next: NextFunction) => {
    upload(req, res, (err) => {
      if (err) {
        console.log("Multer error:", err);
        if (err instanceof multer.MulterError) {
          return generalResponse(res, null, err.message, "error", 400);
        }
        return generalResponse(res, null, err.message, "error", 500);
      }
      next();
    });
  };
};

// Profile picture specific multer config
export const multerInterceptorConfigProfilePicture = (
  filetype: string[] = [],
  filesize: number | null = null
) => {
  const upload = multer({
    storage: multer.memoryStorage(), // Just store in memory
    limits: {
      fileSize: filesize ? filesize * 1024 * 1024 : undefined,
    },
    fileFilter: (req, file, cb) => {
      checkFileType(file, cb, filetype);
    },
  }).single("profile_picture");

  return (req: Request, res: Response, next: NextFunction) => {
    upload(req, res, (err) => {
      if (err) {
        console.log("Multer error:", err);
        if (err instanceof multer.MulterError) {
          return generalResponse(res, null, err.message, "error", 400);
        }
        return generalResponse(res, null, err.message, "error", 500);
      }
      next();
    });
  };
};

// Mask file upload config - for manual mask files
export const multerMaskUploadConfig = (
  filetype: string[] = [],
  filesize: number | null = null
) => {
  const upload = multer({
    storage: multer.memoryStorage(), // Just store in memory
    limits: {
      fileSize: filesize ? filesize * 1024 * 1024 : undefined,
    },
    fileFilter: (req, file, cb) => {
      checkFileType(file, cb, filetype);
    },
  }).single("mask");

  return (req: Request, res: Response, next: NextFunction) => {
    upload(req, res, (err) => {
      if (err) {
        console.log("Multer error:", err);
        if (err instanceof multer.MulterError) {
          return generalResponse(res, null, err.message, "error", 400);
        }
        return generalResponse(res, null, err.message, "error", 500);
      }
      next();
    });
  };
};
// Export S3 client and bucket name for direct usage
export { s3Client, BUCKET_NAME };
