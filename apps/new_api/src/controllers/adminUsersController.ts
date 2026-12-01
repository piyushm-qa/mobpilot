import { Request, Response } from "express";
import generalResponse from "@/helpers/generalResponse";
import { db } from "@/models";
import {
  createUserService,
  getUserByIDAlongWithRoleModulePermissionAdminService,
  getUsersList,
} from "@/services/adminUserService";
import {
  changeUserAccountStatusService,
  deleteUserAccountService,
  updateProfilePictureService,
  updateUserProfileService,
} from "@/services/userService";
import { s3Client } from "@/utils/multerConfig";
import envs from "@/utils/envConfig";
import { GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";

export const getUsers = async (req: Request, res: Response) => {
  const transaction = await db.sequelize.transaction();

  try {
    // Extract query parameters
    const {
      page = 1,
      limit = 10,
      search = "",
      sortBy = "created_at",
      sortOrder = "DESC",
    } = req.query;

    // Validate sortOrder
    const validSortOrder = ["ASC", "DESC"].includes(
      sortOrder.toString().toUpperCase()
    )
      ? (sortOrder.toString().toUpperCase() as "ASC" | "DESC")
      : "DESC";

    // Validate sortBy
    const validSortFields = [
      "created_at",
      "updated_at",
      "first_name",
      "last_name",
      "email",
      "is_active",
    ];
    const validSortBy = validSortFields.includes(sortBy.toString())
      ? sortBy.toString()
      : "created_at";

    const searchStr = Array.isArray(search)
      ? search.join(" ")
      : search?.toString() || "";
    const searching = searchStr.replace(/[%_\\]/g, (char) => `\\${char}`);
    const searchParams = {
      page: parseInt(page.toString()) || 1,
      limit: parseInt(limit.toString()) || 10,
      search: searching.toString() || "",
      sortBy: validSortBy,
      sortOrder: validSortOrder,
    };

    const result = await getUsersList(searchParams, transaction);

    await transaction.commit();

    return generalResponse(
      res,
      result,
      "Users retrieved successfully",
      "success",
      200
    );
  } catch (error: any) {
    await transaction.rollback();
    console.error("Error in getUsers controller:", error);

    const statusCode = error.statusCode || 500;
    const message = error.message || "Failed to retrieve users";

    return generalResponse(res, null, message, "error", statusCode);
  }
};

export const createUserController = async (req: Request, res: Response) => {
  const transaction = await db.sequelize.transaction();

  try {
    const { email, first_name, last_name } = req.body;

    const result = await createUserService(
      {
        email,
        first_name,
        last_name,
      },
      transaction
    );

    // Commit transaction after successful service call
    await transaction.commit();

    return generalResponse(
      res,
      {
        user_id: result.user.id,
        email: result.user.email,
        first_name: result.user.first_name,
        last_name: result.user.last_name,
      },
      "User created successfully.",
      "success",
      201
    );
  } catch (error: any) {
    await transaction.rollback();
    console.error("Error in registerUser controller:", error);

    const statusCode = error.statusCode || 400;
    const message = error.message || "Registration failed";

    return generalResponse(res, null, message, "error", statusCode);
  }
};

export const updateProfileAdmin = async (req: Request, res: Response) => {
  const transaction = await db.sequelize.transaction();

  try {
    const userId = (req as any).params?.userId;
    if (!userId) {
      await transaction.rollback();
      return generalResponse(res, null, "User id required", "error", 401);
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
export const updateProfilePictureAdmin = async (
  req: Request,
  res: Response
) => {
  const transaction = await db.sequelize.transaction();

  try {
    const userId = (req as any).params?.userId;
    if (!userId) {
      await transaction.rollback();
      return generalResponse(res, null, "User id required", "error", 401);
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
    const userId = (req as any).params?.userId;
    if (!userId) {
      await transaction.rollback();
      return generalResponse(res, null, "User id required", "error", 401);
    }

    const result = await deleteUserAccountService(userId, transaction);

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
    console.error("Error in deleteUserAccount:", error);

    const statusCode = error.statusCode || 500;
    const message = error.message || "Failed to delete user account";

    return generalResponse(res, null, message, "error", statusCode);
  }
};

export const changeStatusUserAccount = async (req: Request, res: Response) => {
  const transaction = await db.sequelize.transaction();

  try {
    const userId = (req as any).params?.userId;
    if (!userId) {
      await transaction.rollback();
      return generalResponse(res, null, "User id required", "error", 401);
    }

    const { is_active } = req.query;

    const result = await changeUserAccountStatusService(
      userId,
      is_active.toString().trim().toLowerCase() === "true" ? true : false,
      "status",
      transaction
    );

    await transaction.commit();
    return generalResponse(
      res,
      result,
      "Status has been successfully updated",
      "success",
      200
    );
  } catch (error: any) {
    await transaction.rollback();
    console.error("Error in deleteUserAccount:", error);

    const statusCode = error.statusCode || 500;
    const message = error.message || "Failed to delete user account";

    return generalResponse(res, null, message, "error", statusCode);
  }
};

export const changeSuspendStatusUserAccount = async (
  req: Request,
  res: Response
) => {
  const transaction = await db.sequelize.transaction();

  try {
    const userId = (req as any).params?.userId;
    if (!userId) {
      await transaction.rollback();
      return generalResponse(res, null, "User id required", "error", 401);
    }

    const { is_suspended } = req.query;

    const result = await changeUserAccountStatusService(
      userId,
      is_suspended.toString().trim().toLowerCase() === "true" ? true : false,
      "suspend",
      transaction
    );

    await transaction.commit();
    return generalResponse(
      res,
      result,
      "Status has been successfully updated",
      "success",
      200
    );
  } catch (error: any) {
    await transaction.rollback();
    console.error("Error in deleteUserAccount:", error);

    const statusCode = error.statusCode || 500;
    const message = error.message || "Failed to delete user account";

    return generalResponse(res, null, message, "error", statusCode);
  }
};

// Read-only: no transaction. (A transaction opened here was never committed, so every call
// used to keep one pooled connection busy until Postgres killed it.)
export const getUserDetailsAdmin = async (req: Request, res: Response) => {
  try {
    const userId = (req as any).params?.userId;
    if (!userId) {
      return generalResponse(res, null, "User id required", "error", 401);
    }
    const user = await getUserByIDAlongWithRoleModulePermissionAdminService(
      userId
    );

    return generalResponse(
      res,
      user,
      "User details retrieved successfully",
      "success",
      200
    );
  } catch (error: any) {
    console.error("Error in getUserDetails controller:", error);

    const statusCode = error.statusCode || 500;
    const message = error.message || "Failed to retrieve user details";

    return generalResponse(res, null, message, "error", statusCode);
  }
};
