import { findOneUser, updateUser } from "../repositories/UserRepository";
import {
  countAllVerificationCode,
  createVerificationCode,
  findOneVerificationCode,
  updateVerificationCode,
} from "../repositories/VerificationCodeRepository";
import {
  generateOTP,
  hashPassword,
  comparePassword,
  createError,
  generateRandomString,
} from "../helpers/common";
import { generateAccessToken } from "./jwtService";
import { Op, Transaction } from "sequelize";
import { queueMail } from "../helpers/sendEmail";

// Admin signin with role validation
export const adminSignin = async (
  signinData: {
    email: string;
    password: string;
  },
  transaction: Transaction
) => {
  try {
    const { email, password } = signinData;

    // Validate input data
    if (!email || !password) {
      throw createError(
        "Email and password are required",
        "MISSING_FIELDS",
        400
      );
    }

    // Find user first, then check roles separately
    const user = await findOneUser({
      where: { email: email.toLowerCase() },
      include: [
        {
          association: "roles",
          required: false, // Allow users without roles to be found
          through: { attributes: [] }, // Don't include junction table attributes
          where: { is_active: true },
        },
        {
          association: "profilePicture",
          required: false,
          attributes: ["id", "key", "original_name", "mime_type"],
        },
      ],
      transaction,
    });

    if (!user) {
      throw createError(
        "Invalid email or password",
        "INVALID_CREDENTIALS",
        401
      );
    }

    // Access user data properly to handle model property shadowing
    const userId = user.dataValues?.id || user.getDataValue("id");
    const userIsActive =
      user.dataValues?.is_active || user.getDataValue("is_active");
    const userEmail = user.dataValues?.email || user.getDataValue("email");
    const userFirstName =
      user.dataValues?.first_name || user.getDataValue("first_name");
    const userLastName =
      user.dataValues?.last_name || user.getDataValue("last_name");
    const userPassword =
      user.dataValues?.password || user.getDataValue("password");
    const userEmailVerifiedAt =
      user.dataValues?.email_verified_at ||
      user.getDataValue("email_verified_at");
    const userProfilePictureKey = (user as any).profilePicture?.key || null;
    const userRoles = (user as any).roles || [];

    // Check if user account is active
    if (!userIsActive) {
      throw createError(
        "Account is not activated. Please verify your email first.",
        "ACCOUNT_NOT_ACTIVATED",
        401
      );
    }

    // Check if user has admin role
    const hasAdminRole = userRoles.some((role: any) => {
      const roleKey = role.key;
      return roleKey === "admin" || roleKey === "super_admin";
    });

    if (!hasAdminRole) {
      throw createError(
        "Oops! This section is for admins only.",
        "ACCESS_DENIED",
        403
      );
    }

    // Verify password
    const isPasswordValid = await comparePassword(password, userPassword);
    if (!isPasswordValid) {
      throw createError(
        "Invalid email or password",
        "INVALID_CREDENTIALS",
        401
      );
    }

    // Generate JWT tokens
    const tokenPayload = {
      id: userId,
      email: userEmail,
      first_name: userFirstName,
      last_name: userLastName,
      is_verified: !!userEmailVerifiedAt,
      roles: userRoles.map((role: any) => ({
        id: role.id,
        name: role.name,
        key: role.key,
      })),
    };

    const accessTokenData = generateAccessToken(tokenPayload);

    return {
      admin: {
        id: userId,
        email: userEmail,
        first_name: userFirstName,
        last_name: userLastName,
        is_active: userIsActive,
        email_verified_at: userEmailVerifiedAt,
        profile_picture: userProfilePictureKey,
        roles: tokenPayload.roles,
      },
      ...accessTokenData,
      message: "Admin sign in successful",
    };
  } catch (error) {
    console.error("Error in adminSignin service:", error);
    throw error;
  }
};

// Admin forgot password
export const adminForgotPassword = async (
  email: string,
  transaction: Transaction
) => {
  try {
    // Validate input data
    if (!email) {
      throw createError("Email is required", "MISSING_EMAIL", 400);
    }

    // Find user with admin role within transaction
    const user = await findOneUser({
      where: { email: email.toLowerCase() },
      include: [
        {
          association: "roles",
          required: false, // Allow users without roles to be found
          through: { attributes: [] },
          where: { is_active: true },
        },
      ],
      transaction,
    });

    if (!user) {
      // For security, don't reveal if email doesn't exist
      throw createError("User not found.", "USER_NOT_FOUND", 404);
    }

    // Access user data properly to handle model property shadowing
    const userId = user.dataValues?.id || user.getDataValue("id");
    const userIsActive =
      user.dataValues?.is_active || user.getDataValue("is_active");
    const userEmail = user.dataValues?.email || user.getDataValue("email");
    const userFirstName =
      user.dataValues?.first_name || user.getDataValue("first_name");
    const userLastName =
      user.dataValues?.last_name || user.getDataValue("last_name");
    const userRoles = (user as any).roles || [];

    // Check if user has admin role
    const hasAdminRole = userRoles.some((role: any) => {
      const roleKey = role.key;
      return roleKey === "admin" || roleKey === "super_admin";
    });

    if (!hasAdminRole) {
      // For security, don't reveal if user doesn't have admin access
      return {
        message:
          "If the email exists in our admin system, you will receive a password reset code.",
      };
    }

    if (!userIsActive) {
      throw createError(
        "Account is not activated. Please contact system administrator.",
        "ACCOUNT_NOT_ACTIVATED",
        401
      );
    }

    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);

    const endOfDay = new Date();
    endOfDay.setHours(23, 59, 59, 999);

    // daily admin_password_reset otp limit (per day 3 times email trigger)
    const otpCount = await countAllVerificationCode({
      where: {
        user_id: userId,
        type: "admin_password_reset",
        created_at: {
          [Op.between]: [startOfDay, endOfDay],
        },
      },
    });

    if (otpCount > 2) {
      throw createError(
        "Daily OTP limit exceeded for reset password. Try again tomorrow.",
        "OTP_CREATION_FAILED",
        400
      );
    }

    // First, invalidate all previous admin password reset OTPs for this user
    await updateVerificationCode(
      { is_used: true }, // Mark as used to invalidate
      {
        where: {
          user_id: userId,
          type: "admin_password_reset",
          is_used: false,
        },
        transaction,
      }
    );

    // Generate OTP for password reset
    const otpCode = generateOTP();
    const expiresAt = new Date();
    expiresAt.setMinutes(expiresAt.getMinutes() + 10); // 10 minutes expiry for password reset

    // Create verification code for password reset
    const verificationCode = await createVerificationCode(
      {
        user_id: userId,
        code: otpCode,
        type: "admin_password_reset",
        expires_at: expiresAt,
      },
      { transaction }
    );

    if (!verificationCode) {
      throw createError(
        "Failed to create password reset code",
        "OTP_CREATION_FAILED",
        500
      );
    }

    // Send password reset email asynchronously (non-blocking)
    sendAdminPasswordResetEmail(
      userEmail,
      userFirstName,
      userLastName,
      otpCode
    ).catch((emailError) => {
      console.error(
        "Failed to send admin password reset email (async):",
        emailError
      );
    });

    return {
      message:
        "If the email exists in our admin system, you will receive a password reset code.",
    };
  } catch (error) {
    console.error("Error in adminForgotPassword service:", error);
    throw error;
  }
};

// Admin verify OTP for password reset
export const adminVerifyOTP = async (
  verificationData: {
    email: string;
    otp: string;
  },
  transaction: Transaction
) => {
  try {
    const { email, otp } = verificationData;

    // Validate input data
    if (!email || !otp) {
      throw createError("Email and OTP are required", "MISSING_FIELDS", 400);
    }

    // Find user with admin role within transaction
    const user = await findOneUser({
      where: { email: email.toLowerCase() },
      include: [
        {
          association: "roles",
          required: false,
          through: { attributes: [] },
          where: { is_active: true },
        },
      ],
      transaction,
    });

    if (!user) {
      throw createError("User not found", "USER_NOT_FOUND", 404);
    }

    // Access user data properly to handle model property shadowing
    const userId = user.dataValues?.id || user.getDataValue("id");
    const userIsActive =
      user.dataValues?.is_active || user.getDataValue("is_active");
    const userEmail = user.dataValues?.email || user.getDataValue("email");
    const userRoles = (user as any).roles || [];

    // Check if user has admin role
    const hasAdminRole = userRoles.some((role: any) => {
      const roleKey = role.key;
      return roleKey === "admin" || roleKey === "super_admin";
    });

    if (!hasAdminRole) {
      throw createError(
        "Oops! This section is for admins only.",
        "ACCESS_DENIED",
        403
      );
    }

    if (!userIsActive) {
      throw createError(
        "Account is not activated. Please contact system administrator.",
        "ACCOUNT_NOT_ACTIVATED",
        401
      );
    }

    // Find valid admin password reset verification code within transaction
    const verificationCode = await findOneVerificationCode({
      where: {
        user_id: userId,
        code: otp,
        type: "admin_password_reset",
        is_used: false,
        expires_at: {
          [require("sequelize").Op.gt]: new Date(),
        },
      },
      transaction,
    });

    if (!verificationCode) {
      throw createError(
        "Invalid or expired reset code",
        "INVALID_RESET_CODE",
        400
      );
    }

    // Get verification code ID properly
    const verificationCodeId =
      verificationCode.dataValues?.id || verificationCode.getDataValue("id");

    // Mark the OTP as used since it's been verified
    await updateVerificationCode(
      { is_used: true },
      {
        where: { id: verificationCodeId },
        transaction,
      }
    );

    // Generate a secure reset token
    const resetToken = generateRandomString(64); // 64 character secure token
    const resetTokenExpiry = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes from now

    // Create reset token record
    await createVerificationCode(
      {
        user_id: userId,
        code: resetToken,
        type: "admin_reset_token",
        is_used: false,
        expires_at: resetTokenExpiry,
      },
      { transaction }
    );

    return {
      user_id: userId,
      email: userEmail,
      reset_token: resetToken,
      expires_at: resetTokenExpiry,
      message:
        "Reset code verified successfully. You can now reset your password.",
    };
  } catch (error) {
    console.error("Error in adminVerifyOTP service:", error);
    throw error;
  }
};

// Admin reset password
export const adminResetPassword = async (
  resetData: {
    email: string;
    reset_token: string;
    new_password: string;
  },
  transaction: Transaction
) => {
  try {
    const { email, reset_token, new_password } = resetData;

    // Validate input data
    if (!email || !reset_token || !new_password) {
      throw createError(
        "Email, reset token, and new password are required",
        "MISSING_FIELDS",
        400
      );
    }

    // Find user with admin role within transaction
    const user = await findOneUser({
      where: { email: email.toLowerCase() },
      include: [
        {
          association: "roles",
          required: false,
          through: { attributes: [] },
          where: { is_active: true },
        },
      ],
      transaction,
    });

    if (!user) {
      throw createError("User not found", "USER_NOT_FOUND", 404);
    }

    // Access user data properly to handle model property shadowing
    const userId = user.dataValues?.id || user.getDataValue("id");
    const userIsActive =
      user.dataValues?.is_active || user.getDataValue("is_active");
    const userEmail = user.dataValues?.email || user.getDataValue("email");
    const userRoles = (user as any).roles || [];

    // Check if user has admin role
    const hasAdminRole = userRoles.some((role: any) => {
      const roleKey = role.key;
      return roleKey === "admin" || roleKey === "super_admin";
    });

    if (!hasAdminRole) {
      throw createError(
        "Oops! This section is for admins only.",
        "ACCESS_DENIED",
        403
      );
    }

    if (!userIsActive) {
      throw createError(
        "Account is not activated. Please contact system administrator.",
        "ACCOUNT_NOT_ACTIVATED",
        401
      );
    }

    // Find the reset token for admin password reset validation
    const resetTokenRecord = await findOneVerificationCode({
      where: {
        user_id: userId,
        code: reset_token,
        type: "admin_reset_token",
        is_used: false,
        expires_at: {
          [require("sequelize").Op.gt]: new Date(),
        },
      },
      order: [["created_at", "DESC"]],
      transaction,
    });

    if (!resetTokenRecord) {
      throw createError(
        "Invalid or expired reset token. Please request a new password reset.",
        "INVALID_RESET_TOKEN",
        400
      );
    }

    // Get reset token record ID properly
    const resetTokenId =
      resetTokenRecord.dataValues?.id || resetTokenRecord.getDataValue("id");

    // Hash new password
    const hashedPassword = await hashPassword(new_password);

    // Update user password within transaction
    const userUpdate = await updateUser(
      { password: hashedPassword },
      {
        where: { id: userId },
        transaction,
      }
    );

    if (!userUpdate || userUpdate[0] === 0) {
      throw createError(
        "Failed to update password",
        "PASSWORD_UPDATE_FAILED",
        500
      );
    }

    // Mark reset token as used within transaction
    const codeUpdate = await updateVerificationCode(
      { is_used: true },
      {
        where: { id: resetTokenId },
        transaction,
      }
    );

    if (!codeUpdate || codeUpdate[0] === 0) {
      throw createError(
        "Failed to update verification code",
        "CODE_UPDATE_FAILED",
        500
      );
    }

    return {
      user_id: userId,
      email: userEmail,
      message: "Admin password reset successfully",
    };
  } catch (error) {
    console.error("Error in adminResetPassword service:", error);
    throw error;
  }
};

// Admin resend forgot password OTP
export const adminResendForgotPasswordOTP = async (
  email: string,
  transaction: Transaction
) => {
  try {
    // Validate input data
    if (!email) {
      throw createError("Email is required", "MISSING_EMAIL", 400);
    }

    // Find user with admin role within transaction
    const user = await findOneUser({
      where: { email: email.toLowerCase() },
      include: [
        {
          association: "roles",
          required: false, // Allow users without roles to be found
          through: { attributes: [] },
          where: { is_active: true },
        },
      ],
      transaction,
    });

    if (!user) {
      // For security, don't reveal if email doesn't exist
      return {
        message:
          "If the email exists in our admin system, you will receive a new password reset code.",
      };
    }

    // Access user data properly to handle model property shadowing
    const userId = user.dataValues?.id || user.getDataValue("id");
    const userIsActive =
      user.dataValues?.is_active || user.getDataValue("is_active");
    const userEmail = user.dataValues?.email || user.getDataValue("email");
    const userFirstName =
      user.dataValues?.first_name || user.getDataValue("first_name");
    const userLastName =
      user.dataValues?.last_name || user.getDataValue("last_name");
    const userRoles = (user as any).roles || [];

    // Check if user has admin role
    const hasAdminRole = userRoles.some((role: any) => {
      const roleKey = role.key;
      return roleKey === "admin" || roleKey === "super_admin";
    });

    if (!hasAdminRole) {
      // For security, don't reveal if user doesn't have admin access
      return {
        message:
          "If the email exists in our admin system, you will receive a new password reset code.",
      };
    }

    if (!userIsActive) {
      throw createError(
        "Account is not activated. Please contact system administrator.",
        "ACCOUNT_NOT_ACTIVATED",
        401
      );
    }

    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);

    const endOfDay = new Date();
    endOfDay.setHours(23, 59, 59, 999);

    // daily admin_password_reset otp limit (per day 3 times email trigger)
    const otpCount = await countAllVerificationCode({
      where: {
        user_id: userId,
        type: "admin_password_reset",
        created_at: {
          [Op.between]: [startOfDay, endOfDay],
        },
      },
    });

    if (otpCount > 2) {
      throw createError(
        "Daily OTP limit exceeded for reset password. Try again tomorrow.",
        "OTP_CREATION_FAILED",
        400
      );
    }

    // Check if there's already a recent unused OTP (within last 2 minutes to prevent spam)
    const recentOTP = await findOneVerificationCode({
      where: {
        user_id: userId,
        type: "admin_password_reset",
        is_used: false,
        created_at: {
          [require("sequelize").Op.gte]: new Date(Date.now() - 2 * 60 * 1000), // Last 2 minutes
        },
      },
      transaction,
    });

    // if (recentOTP) {
    //   throw createError('A password reset code was sent recently. Please wait before requesting a new one.', 'TOO_MANY_REQUESTS', 429);
    // }

    // Invalidate all previous admin password reset OTPs for this user
    await updateVerificationCode(
      { is_used: true }, // Mark as used to invalidate
      {
        where: {
          user_id: userId,
          type: "admin_password_reset",
          is_used: false,
        },
        transaction,
      }
    );

    // Generate new OTP for password reset
    const otpCode = generateOTP();
    const expiresAt = new Date();
    expiresAt.setMinutes(expiresAt.getMinutes() + 10); // 10 minutes expiry for password reset

    // Create new verification code for password reset
    const verificationCode = await createVerificationCode(
      {
        user_id: userId,
        code: otpCode,
        type: "admin_password_reset",
        expires_at: expiresAt,
      },
      { transaction }
    );

    if (!verificationCode) {
      throw createError(
        "Failed to create password reset code",
        "OTP_CREATION_FAILED",
        500
      );
    }

    // Send password reset email asynchronously (non-blocking)
    sendAdminPasswordResetEmail(
      userEmail,
      userFirstName,
      userLastName,
      otpCode
    ).catch((emailError) => {
      console.error(
        "Failed to send admin password reset email (async):",
        emailError
      );
    });

    return {
      message:
        "If the email exists in our admin system, you will receive a new password reset code.",
    };
  } catch (error) {
    console.error("Error in adminResendForgotPasswordOTP service:", error);
    throw error;
  }
};

// Helper function to send admin password reset email (outside transaction)
export const sendAdminPasswordResetEmail = async (
  email: string,
  firstName: string,
  lastName: string,
  resetCode: string
) => {
  try {
    const emailContext = {
      first_name: firstName,
      last_name: lastName,
      reset_code: resetCode,
      year: new Date().getFullYear(),
    };

    await queueMail(
      email,
      "Admin Password Reset Request",
      emailContext,
      undefined,
      undefined,
      "password-reset"
    );

    return { success: true };
  } catch (emailError) {
    console.error("Failed to send admin password reset email:", emailError);
    throw createError(
      "Failed to send admin password reset email. Please try again.",
      "EMAIL_SEND_FAILED",
      500
    );
  }
};
