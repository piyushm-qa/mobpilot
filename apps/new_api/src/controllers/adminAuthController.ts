import { Request, Response } from "express";
import generalResponse from "../helpers/generalResponse";
import { db } from "../models";
import {
  adminSignin,
  adminForgotPassword,
  adminVerifyOTP,
  adminResetPassword,
  adminResendForgotPasswordOTP,
} from "../services/adminAuthService";

// Admin signin controller
export const adminLogin = async (req: Request, res: Response) => {
  const transaction = await db.sequelize.transaction();

  try {
    // Call admin signin service with transaction
    const result = await adminSignin(req.body, transaction);

    // Commit transaction after all operations succeed
    await transaction.commit();

    return generalResponse(
      res,
      result,
      "Admin sign in successful",
      "success",
      200
    );
  } catch (error: any) {
    // Rollback transaction on any error
    await transaction.rollback();
    console.error("Error in adminLogin controller:", error);

    const statusCode = error.statusCode || 401;
    const message = error.message || "Admin sign in failed";

    return generalResponse(res, null, message, "error", statusCode);
  }
};

// Admin forgot password controller
export const adminForgotPasswordController = async (
  req: Request,
  res: Response
) => {
  const transaction = await db.sequelize.transaction();

  try {
    const { email } = req.body;

    // Call admin forgot password service with transaction
    const result = await adminForgotPassword(email, transaction);

    // Commit transaction after all operations succeed
    await transaction.commit();

    return generalResponse(res, result, result.message, "success", 200);
  } catch (error: any) {
    // Rollback transaction on any error
    await transaction.rollback();
    console.error("Error in adminForgotPasswordController:", error);

    const statusCode = error.statusCode || 400;
    const message = error.message || "Admin forgot password failed";

    return generalResponse(res, null, message, "error", statusCode);
  }
};

// Admin verify OTP controller
export const adminVerifyOTPController = async (req: Request, res: Response) => {
  const transaction = await db.sequelize.transaction();

  try {
    // Call admin verify OTP service with transaction
    const result = await adminVerifyOTP(req.body, transaction);

    // Commit transaction after all operations succeed
    await transaction.commit();

    return generalResponse(
      res,
      result,
      "Admin OTP verified successfully",
      "success",
      200
    );
  } catch (error: any) {
    // Rollback transaction on any error
    await transaction.rollback();
    console.error("Error in adminVerifyOTPController:", error);

    const statusCode = error.statusCode || 400;
    const message = error.message || "Admin OTP verification failed";

    return generalResponse(res, null, message, "error", statusCode);
  }
};

// Admin reset password controller
export const adminResetPasswordController = async (
  req: Request,
  res: Response
) => {
  const transaction = await db.sequelize.transaction();

  try {
    // Call admin reset password service with transaction
    const result = await adminResetPassword(req.body, transaction);

    // Commit transaction after all operations succeed
    await transaction.commit();

    return generalResponse(
      res,
      result,
      "Admin password reset successfully",
      "success",
      200
    );
  } catch (error: any) {
    // Rollback transaction on any error
    await transaction.rollback();
    console.error("Error in adminResetPasswordController:", error);

    const statusCode = error.statusCode || 400;
    const message = error.message || "Admin password reset failed";

    return generalResponse(res, null, message, "error", statusCode);
  }
};

// Admin resend forgot password OTP controller
export const adminResendForgotPasswordOTPController = async (
  req: Request,
  res: Response
) => {
  const transaction = await db.sequelize.transaction();

  try {
    const { email } = req.body;

    // Call admin resend forgot password OTP service with transaction
    const result = await adminResendForgotPasswordOTP(email, transaction);

    // Commit transaction after all operations succeed
    await transaction.commit();

    return generalResponse(res, result, result.message, "success", 200);
  } catch (error: any) {
    // Rollback transaction on any error
    await transaction.rollback();
    console.error("Error in adminResendForgotPasswordOTPController:", error);

    const statusCode = error.statusCode || 400;
    const message = error.message || "Admin resend OTP failed";

    return generalResponse(res, null, message, "error", statusCode);
  }
};
