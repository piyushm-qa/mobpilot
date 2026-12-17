import express, { Router } from "express";
import cookieParser from "cookie-parser";
import validationMiddleware from "../middlewares/validations";
import { authLimiter, changePasswordLimiter, refreshIpLimiter, refreshTokenLimiter, signinEmailLimiter } from "../middlewares/rateLimit";
import { memberAuthAllowTemporary } from "../middlewares/memberAuth";
import { requireAllowedOriginForCookie } from "../middlewares/requireAllowedOrigin";
import {
  ChangePasswordSchema,
  EmailSchema,
  LinkTokenSchema,
  RefreshTokenSchema,
  ResetPasswordSchema,
  SigninCodeResendSchema,
  SigninCodeSchema,
  SigninSchema,
  SignupSchema,
} from "@/helpers/validationSchemas/memberAuth";
import {
  changePassword,
  forgotPassword,
  logout,
  logoutAll,
  refreshToken,
  resendSigninCode,
  resendVerification,
  resetPassword,
  signin,
  signup,
  verifyEmail,
  verifySigninCode,
} from "@/controllers/authController";

/**
 * MobPilot account (member) authentication, mounted at /api/auth.
 * Every public route is rate limited per client IP (20 per 15 minutes). Sign-in also counts
 * failures per email; refresh is limited per token with a generous per-IP ceiling, so several
 * people on one office PC never lock each other out.
 */
const router: Router = express.Router();
router.use(cookieParser());

router.post("/signup", authLimiter(), validationMiddleware(SignupSchema), signup);
router.post("/verify-email", authLimiter(), validationMiddleware(LinkTokenSchema), verifyEmail);
router.post("/resend-verification", authLimiter(), validationMiddleware(EmailSchema), resendVerification);
router.post("/forgot-password", authLimiter(), validationMiddleware(EmailSchema), forgotPassword);
router.post("/reset-password", authLimiter(), validationMiddleware(ResetPasswordSchema), resetPassword);
router.post("/signin", authLimiter(), signinEmailLimiter(), validationMiddleware(SigninSchema), signin);
// Admin sign-in, second step (ADMIN_SIGNIN_CODE): the 6-digit code emailed after the password.
router.post("/signin/verify-code", authLimiter(), validationMiddleware(SigninCodeSchema), verifySigninCode);
router.post("/signin/resend-code", authLimiter(), validationMiddleware(SigninCodeResendSchema), resendSigninCode);
router.post(
  "/refresh-token",
  refreshIpLimiter(),
  refreshTokenLimiter(),
  validationMiddleware(RefreshTokenSchema),
  requireAllowedOriginForCookie,
  refreshToken
);
router.post("/logout", validationMiddleware(RefreshTokenSchema), requireAllowedOriginForCookie, logout);
router.post("/logout-all", memberAuthAllowTemporary, logoutAll);
router.post(
  "/change-password",
  memberAuthAllowTemporary,
  changePasswordLimiter(),
  validationMiddleware(ChangePasswordSchema),
  changePassword
);

export default router;
