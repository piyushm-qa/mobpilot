import express, { Router } from "express";
import validationMiddleware from "../middlewares/validations";
import { authMiddleware } from "@/middlewares/auth";
import {
  createUserController,
  getUsers,
  updateProfileAdmin,
  updateProfilePictureAdmin,
  deleteUserAccount,
  changeStatusUserAccount,
  changeSuspendStatusUserAccount,
  getUserDetailsAdmin,
} from "@/controllers/adminUsersController";
import {
  CreateUserSchema,
  GetUsersQuerySchema,
  UpdateUserSchema,
  UpdateUserStatus,
  UpdateUserSuspendStatus,
  UserByIdSchema,
} from "@/helpers/validationSchemas/adminUserValidation";
import { checkPermissions } from "@/middlewares/permission";
import { UpdateProfilePictureSchema } from "@/helpers/validationSchemas/userValidation";
import {
  IMAGE_TYPES,
  multerInterceptorConfigProfilePicture,
} from "@/utils/multerConfig";

const router: Router = express.Router();

router.get(
  "/all",
  authMiddleware,
  checkPermissions("user_management", ["read"]),
  validationMiddleware(GetUsersQuerySchema, "query"),
  getUsers
);

router.post(
  "/create-profile",
  authMiddleware,
  checkPermissions("user_management", ["create"]),
  validationMiddleware(CreateUserSchema),
  createUserController
);

router.get(
  "/get/:userId",
  authMiddleware,
  checkPermissions("user_management", ["read"]),
  validationMiddleware(UserByIdSchema, "params"),
  getUserDetailsAdmin
);

router.put(
  "/update-profile/:userId",
  authMiddleware,
  checkPermissions("user_management", ["update"]),
  validationMiddleware(UserByIdSchema, "params"),
  validationMiddleware(UpdateUserSchema),
  updateProfileAdmin
);

router.put(
  "/update-profile-picture/:userId",
  authMiddleware,
  multerInterceptorConfigProfilePicture(IMAGE_TYPES, 10), // 10MB max file size for profile pictures
  checkPermissions("user_management", ["update"]),
  validationMiddleware(UserByIdSchema, "params"),
  validationMiddleware(UpdateProfilePictureSchema),
  updateProfilePictureAdmin
);

router.delete(
  "/delete/:userId",
  authMiddleware,
  checkPermissions("user_management", ["delete"]),
  validationMiddleware(UserByIdSchema, "params"),
  deleteUserAccount
);

router.put(
  "/change-status/:userId",
  authMiddleware,
  checkPermissions("user_management", ["update"]),
  validationMiddleware(UserByIdSchema, "params"),
  validationMiddleware(UpdateUserStatus, "query"),
  changeStatusUserAccount
);

router.put(
  "/suspend/:userId",
  authMiddleware,
  checkPermissions("user_management", ["update"]),
  validationMiddleware(UserByIdSchema, "params"),
  validationMiddleware(UpdateUserSuspendStatus, "query"),
  changeSuspendStatusUserAccount
);

export default router;
