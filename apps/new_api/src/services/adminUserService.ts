import {
  createError,
  escapeSQLWildcards,
  generateOTP,
  generateRandomString,
  hashPassword,
} from "@/helpers/common";
import {
  findOneUser,
  userFindAndCountAll,
} from "@/repositories/UserRepository";
import { Transaction } from "sequelize";
import { Op } from "sequelize";
import { db } from "@/models";
import { findOneRole } from "@/repositories/RoleRepository";
import { createUserRole } from "@/repositories/UserRoleRepository";
import { queueMail } from "@/helpers/sendEmail";

const { User, Role, Permission, Module } = db;

export const getUsersList = async (
  searchParams: {
    page?: number;
    limit?: number;
    search?: string;
    sortBy?: string;
    sortOrder?: "ASC" | "DESC";
  },
  transaction?: Transaction
) => {
  try {
    const {
      page = 1,
      limit = 10,
      search = "",
      sortBy = "created_at",
      sortOrder = "DESC",
    } = searchParams;

    // Validate pagination parameters
    const currentPage = Math.max(1, parseInt(page.toString()));
    const pageSize = Math.min(100, Math.max(1, parseInt(limit.toString()))); // Max 100 per page
    const offset = (currentPage - 1) * pageSize;

    // Build search conditions
    const whereCondition: any = {};

    if (search && search.trim()) {
      // Normalize spaces and escape wildcards
      const normalized = search.trim().replace(/\s+/g, " ");
      const escapedSearch = escapeSQLWildcards(normalized);

      if (escapedSearch) {
        const like = (v: string) => ({ [Op.iLike]: `%${v}%` });
        const tokens = escapedSearch.split(" ");

        // Build token-wise AND: every token must match something
        const tokenAnds = tokens.map((t) => ({
          [Op.or]: [
            { email: like(t) },
            { first_name: like(t) },
            { last_name: like(t) },
            // match token within the full name too
            db.sequelize.where(
              db.sequelize.fn(
                "concat_ws",
                " ",
                db.sequelize.col("first_name"),
                db.sequelize.col("last_name")
              ),
              {
                [Op.iLike]: `%${t}%`,
              }
            ),
          ],
        }));

        // Also match the entire phrase against full name (e.g., "john doe")
        const fullNamePhrase = db.sequelize.where(
          db.sequelize.fn(
            "concat_ws",
            " ",
            db.sequelize.col("first_name"),
            db.sequelize.col("last_name")
          ),
          { [Op.iLike]: `%${escapedSearch}%` }
        );

        whereCondition[Op.and] = [
          ...(whereCondition[Op.and] || []),
          ...tokenAnds,
          fullNamePhrase,
        ];
      }
    }

    // Build query options
    const queryOptions: any = {
      where: whereCondition,
      limit: pageSize,
      offset: offset,
      order: [[sortBy, sortOrder]],
      attributes: [
        "id",
        "first_name",
        "last_name",
        "email",
        "is_active",
        "is_suspended",
        "is_verified",
        "created_at",
        "updated_at",
      ], // Exclude password and sensitive fields
      include: [
        {
          association: "roles",
          required: true,
          through: { attributes: [] }, // Don't include junction table attributes
          where: {
            is_active: true,
            key: { [Op.notIn]: ["super_admin", "admin"] },
          }, // Exclude super admin and admin roles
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

    // Execute query with pagination
    const result = await userFindAndCountAll(queryOptions);

    // Calculate pagination metadata
    const totalUsers = result.count;
    const totalPages = Math.ceil(totalUsers / pageSize);

    // Format user data
    const users = result.rows.map((user: any) => ({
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
    }));

    return {
      users,
      pagination: {
        page: currentPage,
        total_pages: totalPages,
        total: totalUsers,
        limit: pageSize,
      },
    };
  } catch (error) {
    console.error("Error in getUsersList service:", error);
    throw error;
  }
};

export const createUserService = async (
  userData: {
    email: string;
    first_name: string;
    last_name: string;
  },
  transaction: Transaction
) => {
  try {
    const { email, first_name, last_name } = userData;

    // Validate input data
    if (!email || !first_name || !last_name) {
      throw createError(
        "Email, First Name and Last Name are required",
        "MISSING_FIELDS",
        400
      );
    }

    // Check if user already exists
    const existingUser = await findOneUser({
      where: { email: email.toLowerCase(), deleted_at: null },
      transaction,
    });

    if (existingUser) {
      throw createError(
        "User with this email already exists",
        "USER_EXISTS",
        409
      );
    }

    const password = generateRandomString(12) + "@" + generateOTP();

    // Hash password
    const hashedPassword = await hashPassword(password);

    // Create user within transaction
    const newUser = await User.create(
      {
        email: email.toLowerCase(),
        first_name,
        last_name,
        password: hashedPassword,
        is_active: true,
        is_verified: true,
      },
      { transaction }
    );

    // Access the actual data values instead of the shadowed properties
    const userId = newUser.dataValues?.id || newUser.getDataValue("id");

    if (!newUser || !userId) {
      throw createError(
        "Failed to create user account",
        "USER_CREATION_FAILED",
        500
      );
    }

    // Assign default 'user' role to the new user
    const userRole = await findOneRole({
      where: { key: "user", is_active: true },
      transaction,
    });

    if (!userRole) {
      throw createError(
        "Default user role not found. Please contact administrator.",
        "ROLE_NOT_FOUND",
        500
      );
    }

    // Create user-role relationship
    await createUserRole(
      {
        user_id: userId,
        role_id: userRole.id,
      },
      { transaction }
    );

    // Send email asynchronously (non-blocking)
    const userEmail =
      newUser.dataValues?.email || newUser.getDataValue("email");
    const userFirstName =
      newUser.dataValues?.first_name || newUser.getDataValue("first_name");
    const userLastName =
      newUser.dataValues?.last_name || newUser.getDataValue("last_name");

    sendInvitationEmail(userEmail, userFirstName, userLastName, password).catch(
      (emailError) => {
        console.error("Failed to send invitation email (async):", emailError);
      }
    );

    return {
      user: {
        id: userId,
        email: newUser.dataValues?.email || newUser.getDataValue("email"),
        first_name:
          newUser.dataValues?.first_name || newUser.getDataValue("first_name"),
        last_name:
          newUser.dataValues?.last_name || newUser.getDataValue("last_name"),
      },
      message:
        "User registered successfully. Please check your email for verification code.",
    };
  } catch (error) {
    console.error("Error in signupUser service:", error);
    throw error;
  }
};

export const sendInvitationEmail = async (
  email: string,
  first_name: string,
  last_name: string,
  password: string
) => {
  try {
    const emailContext = {
      email: email,
      first_name: first_name,
      last_name: last_name,
      password: password,
      year: new Date().getFullYear(),
    };

    await queueMail(
      email,
      "Welcome! Your account has been created",
      emailContext,
      undefined,
      undefined,
      "user-invite"
    );

    return { success: true };
  } catch (emailError) {
    console.error("Failed to send verification email:", emailError);
    throw createError(
      "Failed to send verification email. Please try again.",
      "EMAIL_SEND_FAILED",
      500
    );
  }
};

export const getUserByIDAlongWithRoleModulePermissionAdminService = async (
  userId: number
) => {
  try {
    const userData = await findOneUser({
      where: {
        id: userId,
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
