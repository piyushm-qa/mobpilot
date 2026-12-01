import { createError, escapeSQLWildcards } from "@/helpers/common";
import { findAllModule } from "@/repositories/ModuleRepository";
import { Op, Transaction } from "sequelize";
import { db } from "@/models";
import {
  roleFindAndCountAll,
  createRole as createRoleRepo,
  findOneRole,
  updateRole as updateRoleRepo,
} from "@/repositories/RoleRepository";

export const getAllModuleAndService = async () => {
  const modules = await findAllModule({
    where: {
      is_active: true,
      deleted_at: null,
    },
    attributes: ["id", "name", "description", "key"],
    include: [
      {
        association: "permissions",
        required: false,
        where: { is_active: true, deleted_at: null },
        attributes: ["id", "name", "description", "key"],
      },
    ],
    order: [["module_order", "asc"]],
  });

  return modules;
};

export const getRolesList = async (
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
        const tokenAnds = tokens.map((t) => {
          const conditions: any[] = [
            { name: like(t) },
            { description: like(t) },
            { key: like(t) },
          ];

          // Handle boolean search for is_active field
          const lowerToken = t.toLowerCase();
          if (lowerToken === "true" || lowerToken === "active") {
            conditions.push({ is_active: true });
          } else if (lowerToken === "false" || lowerToken === "inactive") {
            conditions.push({ is_active: false });
          }

          return { [Op.or]: conditions };
        });

        whereCondition[Op.and] = [
          ...(whereCondition[Op.and] || []),
          ...tokenAnds,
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
        "name",
        "description",
        "key",
        "is_active",
        "created_at",
        "updated_at",
      ], // Exclude password and sensitive fields

      ...(transaction ? { transaction } : {}),
    };

    // Execute query with pagination
    const result = await roleFindAndCountAll(queryOptions);

    // Calculate pagination metadata
    const totalRoles = result.count;
    const totalPages = Math.ceil(totalRoles / pageSize);

    return {
      roles: result.rows,
      pagination: {
        page: currentPage,
        total_pages: totalPages,
        total: totalRoles,
        limit: pageSize,
      },
    };
  } catch (error) {
    console.error("Error in getRolesList service:", error);
    throw error;
  }
};

export const createRole = async (
  roleData: {
    name: string;
    description: string;
    key: string;
    permissions: number[];
  },
  transaction?: Transaction
) => {
  try {
    const t = transaction || (await db.sequelize.transaction());

    try {
      const isExistRoleKey = await findOneRole({
        where: {
          key: roleData.key,
          deleted_at: null,
        },
      });

      if (isExistRoleKey) {
        throw createError("Role key already exists", "KEY_EXIST", 400);
      }

      // Create the role
      const newRole = await createRoleRepo(
        {
          name: roleData.name,
          description: roleData.description,
          key: roleData.key,
          is_active: true,
        },
        t
      );

      // Associate permissions with the role
      if (roleData.permissions && roleData.permissions.length > 0) {
        await db.RolePermission.bulkCreate(
          roleData.permissions.map((permissionId) => ({
            role_id: newRole.id,
            permission_id: permissionId,
          })),
          { transaction: t }
        );
      }

      // Fetch the complete role with modules and permissions
      const roleWithDetails = await findOneRole({
        where: {
          id: newRole.id,
        },
        include: [
          {
            association: "permissions",
            attributes: ["id", "name", "description", "key"],
            include: [
              {
                association: "module",
                attributes: ["id", "name", "description", "key"],
              },
            ],
          },
        ],
        transaction: t,
      });

      if (!transaction) {
        await t.commit();
      }

      // Format the response according to the required structure
      const modules =
        roleWithDetails?.permissions?.reduce((acc: any[], permission: any) => {
          const moduleId = permission.module?.id;
          if (!moduleId) return acc;

          let existingModule = acc.find((m) => m.id === moduleId);
          if (!existingModule) {
            existingModule = {
              id: permission.module.id,
              name: permission.module.name,
              description: permission.module.description,
              key: permission.module.key,
              permissions: [],
            };
            acc.push(existingModule);
          }

          existingModule.permissions.push({
            id: permission.id,
            name: permission.name,
            description: permission.description,
            key: permission.key,
          });

          return acc;
        }, []) || [];

      return {
        id: roleWithDetails?.id,
        name: roleWithDetails?.name,
        key: roleWithDetails?.key,
        description: roleWithDetails?.description,
        is_active: roleWithDetails?.is_active,
        created_at: roleWithDetails?.created_at,
        updated_at: roleWithDetails?.updated_at,
        modules,
      };
    } catch (error) {
      if (!transaction) {
        await t.rollback();
      }
      throw error;
    }
  } catch (error) {
    console.error("Error in createRole service:", error);
    throw error;
  }
};

export const updateRole = async (
  roleId: number,
  roleData: {
    name?: string;
    description?: string;
    key?: string;
    permissions?: number[];
  },
  transaction?: Transaction
) => {
  try {
    const t = transaction || (await db.sequelize.transaction());

    try {
      // Check if role exists
      const existingRole = await findOneRole({
        where: {
          id: roleId,
          deleted_at: null,
        },
      });

      if (!existingRole) {
        throw createError("Role not found", "NOT_FOUND", 404);
      }

      // Check if key already exists (if key is being updated)
      if (roleData.key && roleData.key !== existingRole.key) {
        const isExistRoleKey = await findOneRole({
          where: {
            key: roleData.key,
            deleted_at: null,
            id: { [Op.ne]: roleId },
          },
        });

        if (isExistRoleKey) {
          throw createError("Role key already exists", "KEY_EXIST", 400);
        }
      }

      // Update role basic info
      const updateData: any = {};
      if (roleData.name !== undefined) updateData.name = roleData.name;
      if (roleData.description !== undefined)
        updateData.description = roleData.description;
      if (roleData.key !== undefined) updateData.key = roleData.key;

      if (Object.keys(updateData).length > 0) {
        await updateRoleRepo(updateData, {
          where: { id: roleId },
          transaction: t,
        });
      }

      // Update permissions if provided
      if (roleData.permissions !== undefined) {
        // Remove existing permissions
        await db.RolePermission.destroy({
          where: { role_id: roleId },
          transaction: t,
        });

        // Add new permissions
        if (roleData.permissions.length > 0) {
          await db.RolePermission.bulkCreate(
            roleData.permissions.map((permissionId) => ({
              role_id: roleId,
              permission_id: permissionId,
            })),
            { transaction: t }
          );
        }
      }

      // Fetch updated role with modules and permissions
      const roleWithDetails = await findOneRole({
        where: {
          id: roleId,
        },
        include: [
          {
            association: "permissions",
            attributes: ["id", "name", "description", "key"],
            include: [
              {
                association: "module",
                attributes: ["id", "name", "description", "key"],
              },
            ],
          },
        ],
        transaction: t,
      });

      if (!transaction) {
        await t.commit();
      }

      // Format the response according to the required structure
      const modules =
        roleWithDetails?.permissions?.reduce((acc: any[], permission: any) => {
          const moduleId = permission.module?.id;
          if (!moduleId) return acc;

          let existingModule = acc.find((m) => m.id === moduleId);
          if (!existingModule) {
            existingModule = {
              id: permission.module.id,
              name: permission.module.name,
              description: permission.module.description,
              key: permission.module.key,
              permissions: [],
            };
            acc.push(existingModule);
          }

          existingModule.permissions.push({
            id: permission.id,
            name: permission.name,
            description: permission.description,
            key: permission.key,
          });

          return acc;
        }, []) || [];

      return {
        id: roleWithDetails?.id,
        name: roleWithDetails?.name,
        key: roleWithDetails?.key,
        description: roleWithDetails?.description,
        is_active: roleWithDetails?.is_active,
        created_at: roleWithDetails?.created_at,
        updated_at: roleWithDetails?.updated_at,
        modules,
      };
    } catch (error) {
      if (!transaction) {
        await t.rollback();
      }
      throw error;
    }
  } catch (error) {
    console.error("Error in updateRole service:", error);
    throw error;
  }
};

export const getRoleById = async (roleId: number, transaction?: Transaction) => {
  try {
    // Check if role exists
    const role = await findOneRole({
      where: {
        id: roleId,
        deleted_at: null,
      },
      include: [
        {
          association: "permissions",
          attributes: ["id", "name", "description", "key", "is_active", "created_at", "updated_at"],
          include: [
            {
              association: "module",
              attributes: ["id", "name", "description", "key", "is_active", "created_at", "updated_at"],
            },
          ],
        },
      ],
      transaction,
    });

    if (!role) {
      throw createError("Role not found", "NOT_FOUND", 404);
    }

    // Format the response according to the required structure
    const modules =
      role?.permissions?.reduce((acc: any[], permission: any) => {
        const moduleData = permission.module;
        if (!moduleData) return acc;

        let existingModule = acc.find((m) => m.id === moduleData.id);
        if (!existingModule) {
          existingModule = {
            id: moduleData.id,
            name: moduleData.name,
            key: moduleData.key,
            description: moduleData.description,
            is_active: moduleData.is_active,
            created_at: moduleData.created_at,
            updated_at: moduleData.updated_at,
            permissions: [],
          };
          acc.push(existingModule);
        }

        existingModule.permissions.push({
          id: permission.id,
          name: permission.name,
          key: permission.key,
          description: permission.description,
          is_active: permission.is_active,
          created_at: permission.created_at,
          updated_at: permission.updated_at,
        });

        return acc;
      }, []) || [];

    return {
      id: role.id,
      name: role.name,
      key: role.key,
      description: role.description,
      is_active: role.is_active,
      created_at: role.created_at,
      updated_at: role.updated_at,
      modules,
    };
  } catch (error) {
    console.error("Error in getRoleById service:", error);
    throw error;
  }
};

export const deleteRole = async (roleId: number, transaction?: Transaction) => {
  try {
    const t = transaction || (await db.sequelize.transaction());

    try {
      // Check if role exists
      const existingRole = await findOneRole({
        where: {
          id: roleId,
          deleted_at: null,
        },
      });

      if (!existingRole) {
        throw createError("Role not found", "NOT_FOUND", 404);
      }

      // Check if role is being used by any users
      const roleInUse = await db.UserRole.findOne({
        where: {
          role_id: roleId,
        },
        transaction: t,
      });

      if (roleInUse) {
        throw createError(
          "Cannot delete role that is assigned to users",
          "ROLE_IN_USE",
          400
        );
      }

      // Soft delete the role
      await updateRoleRepo(
        {
          deleted_at: new Date(),
          is_active: false,
        },
        {
          where: { id: roleId },
          transaction: t,
        }
      );

      // Remove role permissions
      await db.RolePermission.destroy({
        where: { role_id: roleId },
        transaction: t,
      });

      if (!transaction) {
        await t.commit();
      }

      return {
        id: roleId,
        message: "Role deleted successfully",
      };
    } catch (error) {
      if (!transaction) {
        await t.rollback();
      }
      throw error;
    }
  } catch (error) {
    console.error("Error in deleteRole service:", error);
    throw error;
  }
};
