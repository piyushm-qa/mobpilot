import express, { Router } from "express";
import validationMiddleware from "../middlewares/validations";
import { memberAuth } from "../middlewares/memberAuth";
import { createRateLimiter } from "../middlewares/rateLimit";
import { CreateOrganizationSchema, OrganizationUuidSchema } from "@/helpers/validationSchemas/organizations";
import {
  createOrganization,
  getOrganization,
  listOrganizations,
  retryProvisioning,
} from "@/controllers/organizationController";

/** Organizations of the signed-in MobPilot account, mounted at /api/organizations. */
const router: Router = express.Router();
router.use(memberAuth);

router.post(
  "/create",
  createRateLimiter({ max: 20, windowMs: 60 * 60 * 1000, perUser: true }),
  validationMiddleware(CreateOrganizationSchema),
  createOrganization
);
router.get("/all", listOrganizations);
router.get("/get/:organizationUuid", validationMiddleware(OrganizationUuidSchema, "params"), getOrganization);
router.post(
  "/retry-provisioning/:organizationUuid",
  createRateLimiter({ max: 30, windowMs: 60 * 60 * 1000, perUser: true }),
  validationMiddleware(OrganizationUuidSchema, "params"),
  retryProvisioning
);

export default router;
