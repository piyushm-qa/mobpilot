import generalResponse from "@/helpers/generalResponse";
import {
  getAllModuleAndService,
  getRolesList,
  getRoleById,
  createRole,
  updateRole,
  deleteRole,
} from "@/services/roleAndPermissionService";
import { Request, Response } from "express";
import { db } from "@/models";

export const getAllModuleWithPermission = async (
  req: Request,
  res: Response
) => {
  try {
    const allModulePermissions = await getAllModuleAndService();

    return generalResponse(
      res,
      allModulePermissions,
      "Modules and Permissions details retrieved successfully",
      "success",
      200
    );
  } catch (error) {
    console.error("Error in getAllModuleWithPermission controller:", error);

    const statusCode = error.statusCode || 500;
    const message =
      error.message || "Failed to retrieve modules and permissions details";

    return generalResponse(res, null, message, "error", statusCode);
  }
};

export const getAllRolesController = async (req: Request, res: Response) => {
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
      "name",
      "description",
      "key",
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

    const result = await getRolesList(searchParams, transaction);

    await transaction.commit();

    return generalResponse(
      res,
      result,
      "Roles retrieved successfully",
      "success",
      200
    );
  } catch (error: any) {
    await transaction.rollback();
    console.error("Error in getAllRolesController controller:", error);

    const statusCode = error.statusCode || 500;
    const message = error.message || "Failed to retrieve users";

    return generalResponse(res, null, message, "error", statusCode);
  }
};

export const getRoleByIdController = async (req: Request, res: Response) => {
  const transaction = await db.sequelize.transaction();

  try {
    const { roleId } = req.params;

    // Validate roleId
    const roleIdNum = parseInt(roleId);
    if (isNaN(roleIdNum)) {
      await transaction.rollback();
      return generalResponse(
        res,
        null,
        "Invalid role ID",
        "error",
        400
      );
    }

    const role = await getRoleById(roleIdNum, transaction);

    await transaction.commit();

    return generalResponse(
      res,
      role,
      "Role retrieved successfully",
      "success",
      200
    );
  } catch (error: any) {
    await transaction.rollback();
    console.error("Error in getRoleByIdController controller:", error);

    const statusCode = error.statusCode || 500;
    const message = error.message || "Failed to retrieve role";

    return generalResponse(res, null, message, "error", statusCode);
  }
};

export const createRoleController = async (req: Request, res: Response) => {
  const transaction = await db.sequelize.transaction();

  try {
    const { name, description, key, permissions } = req.body;

    // Validate required fields
    if (!name || !description || !key) {
      await transaction.rollback();
      return generalResponse(
        res,
        null,
        "Name, description, and key are required fields",
        "error",
        400
      );
    }

    // Validate permissions array
    if (permissions && !Array.isArray(permissions)) {
      await transaction.rollback();
      return generalResponse(
        res,
        null,
        "Permissions must be an array of permission IDs",
        "error",
        400
      );
    }

    const roleData = {
      name,
      description,
      key: key.trim(),
      permissions: permissions || [],
    };

    const newRole = await createRole(roleData, transaction);

    await transaction.commit();

    return generalResponse(
      res,
      newRole,
      "Role created successfully",
      "success",
      201
    );
  } catch (error: any) {
    await transaction.rollback();
    console.error("Error in createRoleController controller:", error);

    const statusCode = error.statusCode || 500;
    const message = error.message || "Failed to create role";

    return generalResponse(res, null, message, "error", statusCode);
  }
};

export const updateRoleController = async (req: Request, res: Response) => {
  const transaction = await db.sequelize.transaction();

  try {
    const { roleId } = req.params;
    const { name, description, key, permissions } = req.body;

    // Validate roleId
    const roleIdNum = parseInt(roleId);
    if (isNaN(roleIdNum)) {
      await transaction.rollback();
      return generalResponse(
        res,
        null,
        "Invalid role ID",
        "error",
        400
      );
    }

    // Validate permissions array if provided
    if (permissions !== undefined && !Array.isArray(permissions)) {
      await transaction.rollback();
      return generalResponse(
        res,
        null,
        "Permissions must be an array of permission IDs",
        "error",
        400
      );
    }

    const roleData: any = {};
    if (name !== undefined) roleData.name = name;
    if (description !== undefined) roleData.description = description;
    if (key !== undefined) roleData.key = key.trim();
    if (permissions !== undefined) roleData.permissions = permissions;

    const updatedRole = await updateRole(roleIdNum, roleData, transaction);

    await transaction.commit();

    return generalResponse(
      res,
      updatedRole,
      "Role updated successfully",
      "success",
      200
    );
  } catch (error: any) {
    await transaction.rollback();
    console.error("Error in updateRoleController controller:", error);

    const statusCode = error.statusCode || 500;
    const message = error.message || "Failed to update role";

    return generalResponse(res, null, message, "error", statusCode);
  }
};

export const deleteRoleController = async (req: Request, res: Response) => {
  const transaction = await db.sequelize.transaction();

  try {
    const { roleId } = req.params;

    // Validate roleId
    const roleIdNum = parseInt(roleId);
    if (isNaN(roleIdNum)) {
      await transaction.rollback();
      return generalResponse(
        res,
        null,
        "Invalid role ID",
        "error",
        400
      );
    }

    const result = await deleteRole(roleIdNum, transaction);

    await transaction.commit();

    return generalResponse(
      res,
      result,
      "Role deleted successfully",
      "success",
      200
    );
  } catch (error: any) {
    await transaction.rollback();
    console.error("Error in deleteRoleController controller:", error);

    const statusCode = error.statusCode || 500;
    const message = error.message || "Failed to delete role";

    return generalResponse(res, null, message, "error", statusCode);
  }
};
