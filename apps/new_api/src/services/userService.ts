import {
  findOneUser,
  userFindAndCountAll,
  updateUser,
} from "../repositories/UserRepository";
import { createFile } from "../repositories/FileRepository";

import { createError, escapeSQLWildcards } from "../helpers/common";
import { Op, Transaction } from "sequelize";
import { db } from "../models";
import { revokeSessions } from "./sessionService";

const { Role, Permission, Module, User, UserRole } = db;

// Get basic user by ID with roles
export const getUserByIdAlongWithRoleService = async (
  userId: number,
  transaction?: Transaction
) => {
  try {
    if (!userId || userId <= 0) {
      throw createError("Valid user ID is required", "INVALID_USER_ID", 400);
    }

    const queryOptions: any = {
      where: { id: userId },
      attributes: [
        "id",
        "first_name",
        "last_name",
        "email",
        "is_active",
        "is_verified",
        "is_suspended",
        "created_at",
        "updated_at",
      ],
      include: [
        {
          association: "roles",
          required: false,
          through: { attributes: [] },
          where: { is_active: true },
          attributes: ["id", "name", "key"],
        },
        {
          association: "profilePicture",
          required: false,
          attributes: ["id", "key", "original_name", "mime_type"],
        },
      ],
      ...(transaction ? { transaction } : {}),
    };

    const result = await userFindAndCountAll({
      ...queryOptions,
      limit: 1,
      offset: 0,
    });

    if (!result.rows.length) {
      throw createError("User not found", "USER_NOT_FOUND", 404);
    }

    const user = result.rows[0];

    return {
      id: user.dataValues?.id || user.getDataValue("id"),
      first_name:
        user.dataValues?.first_name || user.getDataValue("first_name"),
      last_name: user.dataValues?.last_name || user.getDataValue("last_name"),
      email: user.dataValues?.email || user.getDataValue("email"),
      is_active: user.dataValues?.is_active || user.getDataValue("is_active"),
      is_verified:
        user.dataValues?.is_verified || user.getDataValue("is_verified"),
      is_suspended:
        user.dataValues?.is_suspended || user.getDataValue("is_suspended"),
      created_at:
        user.dataValues?.created_at || user.getDataValue("created_at"),
      updated_at:
        user.dataValues?.updated_at || user.getDataValue("updated_at"),
      profile_picture: (user as any).profilePicture?.key || null,
      roles:
        (user as any).roles?.map((role: any) => ({
          id: role.id,
          name: role.name,
          key: role.key,
        })) || [],
    };
  } catch (error) {
    console.error("Error in getUserById service:", error);
    throw error;
  }
};

export const getUserByIDAlongWithRoleModulePermissionService = async (
  user: any
) => {
  try {
    const userData = await findOneUser({
      where: {
        id: user.id,
      },
      attributes: [
        "id",
        "first_name",
        "last_name",
        "email",
        "password",
        "profile_picture",
        "is_active",
        "is_suspended",
        "is_verified",
        "created_at",
        "updated_at",
      ],
      include: [
        {
          association: "profilePicture",
          required: false,
          attributes: ["id", "key", "original_name", "mime_type"],
        },
        {
          model: Role,
          as: "roles",
          attributes: ["id", "name", "is_active", "key", "description"],
          where: {
            is_active: true,
            deleted_at: null,
          },
          through: { attributes: [] },
          required: false,
          include: [
            {
              model: Permission,
              as: "permissions",
              attributes: ["id", "name", "key", "description"],
              through: { attributes: [] },
              where: {
                is_active: true,
                deleted_at: null,
              },
              include: [
                {
                  model: Module,
                  as: "module",
                  attributes: ["id", "name", "key", "description"],
                  where: {
                    is_active: true,
                    deleted_at: null,
                  },
                  required: false,
                },
              ],
              required: false,
            },
          ],
        },
      ],
    });

    if (!userData) {
      throw new Error("User not found");
    }
    const userProfilePictureKey = (userData as any).profilePicture?.key || null;
    const transformedData = {
      id: userData.id,
      first_name: userData.first_name,
      last_name: userData.last_name,
      email: userData.email,
      is_active: userData.is_active,
      is_suspended: userData.is_suspended,
      is_verified: userData.is_verified,
      created_at: userData.created_at,
      updated_at: userData.updated_at,
      profile_picture: userProfilePictureKey,
      roles: ((userData as any)?.roles || []).map((role: any) => {
        // Filter permissions that have modules
        const permissionsWithModules = (role.permissions || []).filter(
          (p: any) => p.module
        );

        // Group permissions by module ID
        const moduleGroups = permissionsWithModules.reduce(
          (acc: any, permission: any) => {
            const moduleId = permission.module.id;
            if (!acc[moduleId]) {
              acc[moduleId] = [];
            }
            acc[moduleId].push(permission);
            return acc;
          },
          {}
        );

        // Transform grouped permissions into modules
        const groupedModules = Object.entries(moduleGroups).map(
          ([moduleId, permissions]: [string, any]) => {
            const module = permissions[0].module;
            return {
              id: module.id,
              name: module.name,
              key: module.key,
              description: module.description,
              permissions: permissions.map((p: any) => ({
                id: p.id,
                name: p.name,
                key: p.key,
                description: p.description,
              })),
            };
          }
        );

        return {
          id: role.id,
          name: role.name,
          key: role.key,
          description: role.description,
          is_active: role.is_active,
          modules: groupedModules,
        };
      }),
    };

    return transformedData;
  } catch (error) {
    console.error("Error in getUserByIDService:", error);
    throw error;
  }
};

// Edit user profile
export const updateUserProfileService = async (
  userId: number,
  profileData: {
    first_name: string;
    last_name: string;
  },
  transaction: Transaction
) => {
  try {
    // Validate user ID
    if (!userId || userId <= 0) {
      throw createError("Valid user ID is required", "INVALID_USER_ID", 400);
    }

    // Check if user exists
    const existingUser = await findOneUser({
      where: { id: userId },
      attributes: ["id", "first_name", "last_name", "email", "is_active"],
      transaction,
    });

    if (!existingUser) {
      throw createError("User not found", "USER_NOT_FOUND", 404);
    }

    // Check if user is active
    if (!existingUser.is_active) {
      throw createError("User account is not active", "USER_INACTIVE", 403);
    }

    // Validate
    if (!profileData.first_name || profileData.first_name.trim().length < 2) {
      throw createError(
        "First name must be at least 2 characters long",
        "INVALID_FIRST_NAME",
        400
      );
    }

    if (!profileData.last_name || profileData.last_name.trim().length < 2) {
      throw createError(
        "Last name must be at least 2 characters long",
        "INVALID_LAST_NAME",
        400
      );
    }

    // Update user profile
    const [updatedRowsCount] = await updateUser(
      {
        first_name: profileData.first_name.trim(),
        last_name: profileData.last_name.trim(),
      },
      {
        where: { id: userId },
        transaction,
      }
    );

    if (updatedRowsCount === 0) {
      throw createError("Failed to update user profile", "UPDATE_FAILED", 500);
    }

    // Get updated user data with file association
    const updatedUser = await findOneUser({
      where: { id: userId },
      attributes: [
        "id",
        "first_name",
        "last_name",
        "email",
        "is_active",
        "profile_picture",
        "updated_at",
      ],
      include: [
        {
          association: "profilePicture",
          required: false,
          attributes: ["id", "key", "original_name", "mime_type"],
        },
      ],
      transaction,
    });

    // Get profile picture key from associated file
    const profilePictureKey = (updatedUser as any).profilePicture?.key || null;

    return {
      id: updatedUser.id,
      first_name: updatedUser.first_name,
      last_name: updatedUser.last_name,
      email: updatedUser.email,
      is_active: updatedUser.is_active,
      profile_picture: profilePictureKey, // Return the S3 key from files table
      updated_at: updatedUser.updated_at,
    };
  } catch (error) {
    console.error("Error in editUserProfile service:", error);
    throw error;
  }
};

/** A file already validated and stored by profilePictureService (never the raw upload). */
export type StoredFileRecord = { key: string; originalName: string; mimeType: string; size: number };

// Update profile picture service
export const updateProfilePictureService = async (
  userId: number | string,
  stored: StoredFileRecord,
  transaction: Transaction
) => {
  const s3Key = stored.key;
  try {
    // Validate user ID
    if (!userId || Number(userId) <= 0) {
      throw createError("Valid user ID is required", "INVALID_USER_ID", 400);
    }

    // Check if user exists and is active
    const existingUser = await findOneUser({
      where: { id: userId },
      attributes: [
        "id",
        "first_name",
        "last_name",
        "email",
        "is_active",
        "profile_picture",
      ],
      transaction,
    });

    if (!existingUser) {
      throw createError("User not found", "USER_NOT_FOUND", 404);
    }

    if (!existingUser.is_active) {
      throw createError("User account is not active", "USER_INACTIVE", 403);
    }

    // Create file record first
    const fileRecord = await createFile(
      {
        key: s3Key,
        original_name: stored.originalName,
        mime_type: stored.mimeType,
        file_size: stored.size,
        type: "users",
        reference: `${userId}`,
        created_by: userId,
        updated_by: userId,
      },
      { transaction }
    );

    if (!fileRecord) {
      throw createError(
        "Failed to create file record",
        "FILE_CREATION_FAILED",
        500
      );
    }

    // Update user profile picture field in database (store the file ID, not the S3 key)
    const [updatedRowsCount] = await updateUser(
      {
        profile_picture: fileRecord.id.toString(), // Store the file ID, not the S3 key
        updated_at: new Date(),
      },
      {
        where: { id: userId },
        transaction,
      }
    );

    if (updatedRowsCount === 0) {
      throw createError(
        "Failed to update profile picture",
        "UPDATE_FAILED",
        500
      );
    }

    // Get updated user data with file association
    const updatedUser = await findOneUser({
      where: { id: userId },
      attributes: [
        "id",
        "first_name",
        "last_name",
        "email",
        "profile_picture",
        "updated_at",
      ],
      include: [
        {
          association: "profilePicture",
          required: false,
          attributes: ["id", "key", "original_name", "mime_type"],
        },
      ],
      transaction,
    });

    // Get profile picture key from associated file
    const profilePictureKey = (updatedUser as any).profilePicture?.key || null;

    return {
      id: updatedUser.id,
      first_name: updatedUser.first_name,
      last_name: updatedUser.last_name,
      email: updatedUser.email,
      profile_picture: profilePictureKey, // Return the S3 key from files table
      file_id: fileRecord.id,
      s3_key: s3Key,
      updated_at: updatedUser.updated_at,
    };
  } catch (error) {
    console.error("Error in updateProfilePictureService:", error);
    throw error;
  }
};

// Delete user account service
export const deleteUserService = async (
  userId: number,
  transaction: Transaction
) => {
  try {
    // Validate user ID
    if (!userId || userId <= 0) {
      throw createError("Valid user ID is required", "INVALID_USER_ID", 400);
    }

    // Check if user exists
    const existingUser = await findOneUser({
      where: { id: userId },
      attributes: ["id", "first_name", "last_name", "email", "is_active"],
      transaction,
    });

    if (!existingUser) {
      throw createError("User not found", "USER_NOT_FOUND", 404);
    }

    // Soft delete user account (set is_active to false instead of hard delete)
    const [updatedRowsCount] = await updateUser(
      {
        is_active: false,
        deleted_at: new Date(),
        updated_at: new Date(),
      },
      {
        where: { id: userId },
        transaction,
      }
    );

    if (updatedRowsCount === 0) {
      throw createError("Failed to delete user account", "DELETE_FAILED", 500);
    }

    // Set the flag first, then end every session (.claude/docs/sessions-and-tokens.md:150).
    await revokeSessions({ userId: String(userId) }, "account_deleted", transaction);

    return {
      id: userId,
      message: "User account has been successfully deleted",
      deleted_at: new Date(),
    };
  } catch (error) {
    console.error("Error in deleteUserAccountService:", error);
    throw error;
  }
};

export const getAllUsersBasicService = async () => {
  const users = await User.findAll({
    attributes: ["id", "first_name", "last_name", "email"],
    required: false,
    include: [
      {
        model: UserRole,
        as: "userRoles",
        attributes: ["role_id"],
        required: false,
        include: [
          {
            model: Role,
            as: "role",
            attributes: ["name", "key"],
          },
        ],
      },
      {
        association: "profilePicture",
        attributes: ["id", "key", "original_name", "mime_type"],
      },
    ],
  });

  // Only return users with a user role (should be filtered at DB level)
  return users
    .filter((u) => u.userRoles?.[0]?.role?.key === "user")
    .map((u) => ({
      id: u.id,
      first_name: u.first_name,
      last_name: u.last_name,
      email: u.email,
      profile_picture: (u as any).profilePicture?.key || null,
    }));
};

export const deleteUserAccountService = async (
  userId: number,
  transaction: Transaction
) => {
  try {
    // Validate user ID
    if (!userId || userId <= 0) {
      throw createError("Valid user ID is required", "INVALID_USER_ID", 400);
    }

    // Check if user exists
    const existingUser = await findOneUser({
      where: { id: userId },
      attributes: ["id", "first_name", "last_name", "email", "is_active"],
      transaction,
    });

    if (!existingUser) {
      throw createError("User not found", "USER_NOT_FOUND", 404);
    }

    // Soft delete user account (set is_active to false instead of hard delete)
    const [updatedRowsCount] = await updateUser(
      {
        is_active: false,
        deleted_at: new Date(),
        updated_at: new Date(),
      },
      {
        where: { id: userId },
        transaction,
      }
    );

    if (updatedRowsCount === 0) {
      throw createError("Failed to delete user account", "DELETE_FAILED", 500);
    }
    // A deleted account keeps no session (the app is told ACCOUNT_DELETED at its next refresh).
    await revokeSessions({ userId: String(userId) }, "account_deleted", transaction);

    return {
      id: userId,
      message: "User account has been successfully deleted",
      deleted_at: new Date(),
    };
  } catch (error) {
    console.error("Error in deleteUserAccountService:", error);
    throw error;
  }
};

export const changeUserAccountStatusService = async (
  userId: number,
  value: boolean,
  type: "status" | "suspend",
  transaction: Transaction
) => {
  try {
    // Validate user ID
    if (!userId || userId <= 0) {
      throw createError("Valid user ID is required", "INVALID_USER_ID", 400);
    }

    // Check if user exists
    const existingUser = await findOneUser({
      where: { id: userId, deleted_at: null },
      attributes: ["id", "first_name", "last_name", "email", "is_active"],
      transaction,
    });

    if (!existingUser) {
      throw createError("User not found", "USER_NOT_FOUND", 404);
    }

    // Soft delete user account (set is_active to false instead of hard delete)
    const [updatedRowsCount] = await updateUser(
      {
        ...(type === "status" ? { is_active: value } : { is_suspended: value }),
        updated_at: new Date(),
      },
      {
        where: { id: userId },
        transaction,
      }
    );

    if (updatedRowsCount === 0) {
      throw createError(
        "Failed to update user account status",
        "UPDATE_FAILED",
        500
      );
    }

    // Blocking ends every session; unblocking never brings sessions back.
    const blocks = (type === "status" && value === false) || (type === "suspend" && value === true);
    if (blocks) {
      await revokeSessions({ userId: String(userId) }, type === "suspend" ? "account_suspended" : "account_deactivated", transaction);
    }

    return {
      id: userId,
      message: "Status has been successfully updated",
      deleted_at: new Date(),
    };
  } catch (error) {
    console.error("Error in deleteUserAccountService:", error);
    throw error;
  }
};

/**
 * A MobPilot account deleting itself. Refused while it owns an active organization, so no
 * organization is left without an Owner: transfer ownership or delete the organization first.
 */
export const deleteOwnAccountService = async (userId: string, transaction: Transaction) => {
  const owned = await db.Membership.count({
    where: { user_id: userId, role: "owner", status: "active" },
    include: [{ model: db.Organization, as: "organization", required: true, where: { status: { [Op.ne]: "deleted" } } }],
    transaction,
  });
  if (owned > 0) {
    throw createError(
      "You own an organization. Transfer ownership or delete the organization before deleting your account.",
      "OWNS_ORGANIZATION",
      409
    );
  }
  return deleteUserAccountService(Number(userId), transaction);
};
