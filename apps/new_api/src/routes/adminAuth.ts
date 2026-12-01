import express, { Router } from "express";
import validationMiddleware from "../middlewares/validations";
import {
  ForgotPasswordSchema,
  ResendForgotPasswordOtpSchema,
  ResetPasswordSchema,
  SigninSchema,
  VerifyForgotOtpSchema,
} from "@/helpers/validationSchemas/auth";
import {
  adminForgotPasswordController,
  adminLogin,
  adminResendForgotPasswordOTPController,
  adminResetPasswordController,
  adminVerifyOTPController,
} from "@/controllers/adminAuthController";

const router: Router = express.Router();

router.post("/signin", validationMiddleware(SigninSchema), adminLogin);

router.post(
  "/forgot-password",
  validationMiddleware(ForgotPasswordSchema),
  adminForgotPasswordController
);

router.post(
  "/resend-forgot-password-otp",
  validationMiddleware(ResendForgotPasswordOtpSchema),
  adminResendForgotPasswordOTPController
);

router.post(
  "/verify-forgot-otp",
  validationMiddleware(VerifyForgotOtpSchema),
  adminVerifyOTPController
);

router.post(
  "/reset-password",
  validationMiddleware(ResetPasswordSchema),
  adminResetPasswordController
);

export default router;
