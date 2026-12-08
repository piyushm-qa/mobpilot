import express, { Router } from "express";
import validationMiddleware from "../middlewares/validations";
import { memberAuth } from "@/middlewares/memberAuth";
import {
  IMAGE_TYPES,
  multerInterceptorConfigProfilePicture,
} from "@/utils/multerConfig";
import { PROFILE_PICTURE_MAX_MB, profilePictureLimiter, requireUploadSize } from "@/middlewares/uploadGuards";
import {
  deleteUserAccount,
  getUserDetails,
  updateProfile,
  updateProfilePicture,
} from "@/controllers/userController";
import {
  UpdateProfilePictureSchema,
  UpdateProfileSchema,
} from "@/helpers/validationSchemas/userValidation";

/** The signed-in MobPilot account, mounted at /api/user. Every route needs a member session. */
const router: Router = express.Router();
router.use(memberAuth);

router.get("/self", getUserDetails);

router.put(
  "/update-profile",
  validationMiddleware(UpdateProfileSchema),
  updateProfile
);

// Update profile picture. Order: member auth (router), rate limit, size check before buffering,
// multer, validation, handler; the handler decodes the image (.claude/docs/storage-and-uploads.md:307-317).
router.put(
  "/update-profile-picture",
  profilePictureLimiter(),
  requireUploadSize(PROFILE_PICTURE_MAX_MB * 1024 * 1024),
  multerInterceptorConfigProfilePicture(IMAGE_TYPES, PROFILE_PICTURE_MAX_MB),
  validationMiddleware(UpdateProfilePictureSchema),
  updateProfilePicture
);

router.delete("/delete", deleteUserAccount);

export default router;
