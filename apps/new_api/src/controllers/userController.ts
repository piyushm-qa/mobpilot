import generalResponse, { fail } from "@/helpers/generalResponse";
import { getSelf } from "@/services/authService";
import { Request, Response } from "express";
import { db } from "../models";
import { deleteOwnAccountService, updateUserProfileService } from "@/services/userService";
import { replaceProfilePicture } from "@/services/profilePictureService";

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

// Update user profile picture: validated by decoding and stored by profilePictureService.
export const updateProfilePicture = async (req: Request, res: Response) => {
  try {
    const result = await replaceProfilePicture((req.user as any).id, req.file as Express.Multer.File);
    return generalResponse(res, result, "Profile picture updated", "success", 200);
  } catch (error: any) {
    return fail(res, error);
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
