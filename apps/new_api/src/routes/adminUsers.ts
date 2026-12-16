import express, { Router } from "express";
import validationMiddleware from "../middlewares/validations";
import { authMiddleware } from "@/middlewares/auth";
import { checkPermissions } from "@/middlewares/permission";
import { createRateLimiter } from "@/middlewares/rateLimit";
import { add, desktopAccess, details, disabled, edit, list, remove, sendPassword, signOut } from "@/controllers/adminUsersController";
import {
  AddUserSchema,
  DesktopAccessSchema,
  DisabledSchema,
  EditUserSchema,
  ListUsersQuerySchema,
  UserUuidSchema,
} from "@/helpers/validationSchemas/adminUserValidation";

/**
 * People in the admin panel, mounted at /api/admin/user-management. This PC only, admin session
 * only (middlewares/auth.ts), then the permission on every route. Mail-sending actions are
 * limited per admin so a stuck button cannot flood an inbox.
 */
const router: Router = express.Router();
router.use(authMiddleware);

const mailLimiter = createRateLimiter({ max: 30, windowMs: 15 * 60 * 1000, perUser: true });
const uuidParam = validationMiddleware(UserUuidSchema, "params");

router.get("/users", checkPermissions("user_management", ["read"]), validationMiddleware(ListUsersQuerySchema, "query"), list);
router.post("/users", checkPermissions("user_management", ["create"]), mailLimiter, validationMiddleware(AddUserSchema), add);
router.get("/users/:uuid", checkPermissions("user_management", ["read"]), uuidParam, details);
router.patch("/users/:uuid", checkPermissions("user_management", ["update"]), uuidParam, mailLimiter, validationMiddleware(EditUserSchema), edit);
router.post("/users/:uuid/send-password", checkPermissions("user_management", ["update"]), uuidParam, mailLimiter, sendPassword);
router.put(
  "/users/:uuid/desktop-access",
  checkPermissions("user_management", ["update"]),
  uuidParam,
  mailLimiter,
  validationMiddleware(DesktopAccessSchema),
  desktopAccess
);
router.post("/users/:uuid/sign-out", checkPermissions("user_management", ["update"]), uuidParam, signOut);
router.put("/users/:uuid/disabled", checkPermissions("user_management", ["update"]), uuidParam, validationMiddleware(DisabledSchema), disabled);
router.delete("/users/:uuid", checkPermissions("user_management", ["delete"]), uuidParam, remove);

export default router;
