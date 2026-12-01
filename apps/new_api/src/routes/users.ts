import express, { Router } from "express";
import validationMiddleware from "../middlewares/validations";
import { memberAuth } from "@/middlewares/memberAuth";
import {
  IMAGE_TYPES,
  multerInterceptorConfigProfilePicture,
} from "@/utils/multerConfig";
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

// // Update profile picture
router.put(
  "/update-profile-picture",
  multerInterceptorConfigProfilePicture(IMAGE_TYPES, 10), // 10MB max file size for profile pictures
  validationMiddleware(UpdateProfilePictureSchema),
  updateProfilePicture
);

router.delete("/delete", deleteUserAccount);

export default router;
