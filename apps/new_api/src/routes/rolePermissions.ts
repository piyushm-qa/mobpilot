import express, { Router } from "express";
import validationMiddleware from "../middlewares/validations";
import { authMiddleware } from "@/middlewares/auth";
import { checkPermissions } from "@/middlewares/permission";
import {
  getAllModuleWithPermission,
  getAllRolesController,
  getRoleByIdController,
  createRoleController,
  updateRoleController,
  deleteRoleController,
} from "@/controllers/roleAndPermissionController";
import {
  CreateRoleSchema,
  GetRolesQuerySchema,
  RoleByIdSchema,
  UpdateRoleSchema,
} from "@/helpers/validationSchemas/rolePermissionValidation";

const router: Router = express.Router();

router.get(
  "/all-modules-permissions",
  authMiddleware,
  checkPermissions("role_management", ["read"]),
  getAllModuleWithPermission
);

router.get(
  "/all",
  authMiddleware,
  checkPermissions("role_management", ["read"]),
  validationMiddleware(GetRolesQuerySchema, "query"),
  getAllRolesController
);

router.post(
  "/create",
  authMiddleware,
  checkPermissions("role_management", ["create"]),
  validationMiddleware(CreateRoleSchema),
  createRoleController
);

router.get(
  "/get/:roleId",
  authMiddleware,
  checkPermissions("role_management", ["read"]),
  validationMiddleware(RoleByIdSchema, "params"),
  getRoleByIdController
);

router.put(
  "/update/:roleId",
  authMiddleware,
  checkPermissions("role_management", ["update"]),
  validationMiddleware(RoleByIdSchema, "params"),
  validationMiddleware(UpdateRoleSchema),
  updateRoleController
);

router.delete(
  "/delete/:roleId",
  authMiddleware,
  checkPermissions("role_management", ["delete"]),
  validationMiddleware(RoleByIdSchema, "params"),
  deleteRoleController
);

export default router;
