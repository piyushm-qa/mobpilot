import generalResponse, { fail } from "@/helpers/generalResponse";
import { getSelf } from "@/services/authService";
import { Request, Response } from "express";
import { db } from "../models";
import {
  deleteOwnAccountService,
  updateProfilePictureService,
  updateUserProfileService,
} from "@/services/userService";
import { s3Client } from "@/utils/multerConfig";
import envs from "@/utils/envConfig";
import { GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";

// The signed-in MobPilot account (replaces the template's role/permission dump).
export const getUserDetails = async (req: Request, res: Response) => {
  try {
    const user = await getSelf((req.user as any).id);
    return generalResponse(res, user, "", "success", 200);
  } catch (error: any) {
    return fail(res, error);
  }
};

export const updateProfile = async (req: Request, res: Response) => {
  const transaction = await db.sequelize.transaction();

  try {
    const userId = (req as any).user?.id;
    if (!userId) {
      await transaction.rollback();
      return generalResponse(
        res,
        null,
        "User authentication required",
        "error",
        401
      );
    }

    const { first_name, last_name } = req.body;

    const result = await updateUserProfileService(
      userId,
      { first_name: first_name, last_name: last_name },
      transaction
    );

    await transaction.commit();
    return generalResponse(
      res,
      result,
      "Profile updated successfully",
      "success",
      200
    );
  } catch (error: any) {
    await transaction.rollback();
    console.error("Error in updateFullName:", error);

    const statusCode = error.statusCode || 500;
    const message = error.message || "Failed to update full name";

    return generalResponse(res, null, message, "error", statusCode);
  }
};

// Update user profile picture
export const updateProfilePicture = async (req: Request, res: Response) => {
  const transaction = await db.sequelize.transaction();

  try {
    const userId = (req as any).user?.id;
    if (!userId) {
      await transaction.rollback();
      return generalResponse(
        res,
        null,
        "User authentication required",
        "error",
        401
      );
    }

    // Validate file upload
    if (!req.file || !req.file.buffer) {
      await transaction.rollback();
      return generalResponse(
        res,
        null,
        "Profile picture is required",
        "error",
        400
      );
    }

    const file = req.file as Express.Multer.File;

    // Upload to S3 first
    const s3Key = `profile-pictures/${userId}/${Date.now()}_${
      file.originalname
    }`;

    try {
      const bucketName = envs.AWS_S3_BUCKET;
      if (!bucketName) {
        throw new Error("S3 bucket not configured");
      }

      await s3Client.send(
        new PutObjectCommand({
          Bucket: bucketName,
          Key: s3Key,
          Body: file.buffer,
          ContentType: file.mimetype,
          ContentLength: file.size,
        })
      );

      console.log(`Profile picture uploaded to S3: ${s3Key}`);
    } catch (s3Error: any) {
      console.error("S3 upload failed:", s3Error);
      await transaction.rollback();
      return generalResponse(
        res,
        null,
        `S3 upload failed: ${s3Error.message}`,
        "error",
        500
      );
    }

    const result = await updateProfilePictureService(
      userId,
      file,
      s3Key ? "/" + s3Key : null,
      transaction
    );

    await transaction.commit();
    return generalResponse(
      res,
      result,
      "Profile picture updated successfully",
      "success",
      200
    );
  } catch (error: any) {
    await transaction.rollback();
    console.error("Error in updateProfilePicture:", error);

    const statusCode = error.statusCode || 500;
    const message = error.message || "Failed to update profile picture";

    return generalResponse(res, null, message, "error", statusCode);
  }
};

// Delete user account
export const deleteUserAccount = async (req: Request, res: Response) => {
  const transaction = await db.sequelize.transaction();

  try {
    const userId = (req as any).user?.id;
    if (!userId) {
      await transaction.rollback();
      return generalResponse(
        res,
        null,
        "User authentication required",
        "error",
        401
      );
    }

    const result = await deleteOwnAccountService(userId, transaction);

    await transaction.commit();
    return generalResponse(
      res,
      result,
      "User account deleted successfully",
      "success",
      200
    );
  } catch (error: any) {
    await transaction.rollback();
    return fail(res, error);
  }
};
