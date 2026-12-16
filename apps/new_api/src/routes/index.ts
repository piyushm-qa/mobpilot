import express, { Router } from "express";
import generalResponse from "../helpers/generalResponse";
import authRoutes from "./auth";
import userRoutes from "./users";
import userManagementRoutes from "./adminUsers";
import adminSelfRoutes from "./adminSelf";
import adminReleaseRoutes from "./adminReleases";
import appRoutes from "./app";
import { localOnly } from "../middlewares/localOnly";
import rolePermissionManagementRoutes from "./rolePermissions";
import organizationRoutes from "./organizations";
const router: Router = express.Router();

router.use("/auth", authRoutes);
router.use("/user", userRoutes);
router.use("/organizations", organizationRoutes);

router.use("/app", appRoutes);

// Admin API: this PC only (a 404 elsewhere), before any route can answer.
router.use("/admin", localOnly);
router.use("/admin/me", adminSelfRoutes);
router.use("/admin/releases", adminReleaseRoutes);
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
