import express, { Router } from "express";
import validationMiddleware from "../middlewares/validations";
import { authMiddlewareAllowTemporary } from "@/middlewares/auth";
import { changePasswordLimiter } from "@/middlewares/rateLimit";
import { ChangePasswordSchema } from "@/helpers/validationSchemas/memberAuth";
import { changeMyPassword, me } from "@/controllers/adminUsersController";

/** The signed-in admin, mounted at /api/admin/me. Works while the password is temporary. */
const router: Router = express.Router();
router.use(authMiddlewareAllowTemporary);

router.get("/", me);
router.post("/password", changePasswordLimiter(), validationMiddleware(ChangePasswordSchema), changeMyPassword);

export default router;
