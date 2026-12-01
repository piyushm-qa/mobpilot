import express, { Router } from "express";
import generalResponse from "../helpers/generalResponse";
import authRoutes from "./auth";
import userRoutes from "./users";
import adminAuthRoutes from "./adminAuth";
import userManagementRoutes from "./adminUsers";
import rolePermissionManagementRoutes from "./rolePermissions";
import organizationRoutes from "./organizations";
const router: Router = express.Router();

router.use("/auth", authRoutes);
router.use("/user", userRoutes);
router.use("/organizations", organizationRoutes);

router.use("/admin/auth", adminAuthRoutes);
router.use("/admin/user-management", userManagementRoutes);
router.use("/admin/role-management", rolePermissionManagementRoutes);

// Health check route
router.get("/health", (req, res) => {
  return generalResponse(
    res,
    {
      status: "OK",
      timestamp: new Date().toISOString(),
      environment: process.env.NODE_ENV || "development",
    },
    "API is healthy",
    "success",
    200
  );
});

export const routes = router;
