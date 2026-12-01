import { Request, Response } from "express";
import generalResponse, { fail } from "@/helpers/generalResponse";
import { createError } from "@/helpers/common";
import {
  createOrganizationService,
  getOrganizationForUser,
  listOrganizationsForUser,
  retryProvisioningService,
} from "@/services/organizationService";

const meta = (req: Request) => ({ ip: req.ip, userAgent: req.headers["user-agent"] });
const IDEMPOTENCY_KEY = /^[A-Za-z0-9_.:-]{1,100}$/;

export const createOrganization = async (req: Request, res: Response) => {
  try {
    const key = req.header("Idempotency-Key") ?? undefined;
    if (key !== undefined && !IDEMPOTENCY_KEY.test(key)) {
      throw createError("Idempotency-Key must be 1-100 letters, digits or _ . : -", "VALIDATION_FAILED", 400, {
        errors: [{ field: "Idempotency-Key", message: "Invalid Idempotency-Key" }],
      });
    }
    const user = req.user as any;
    const { organization, created } = await createOrganizationService(user, req.body, key, meta(req));
    res.setHeader("Location", `/api/organizations/get/${organization.uuid}`);
    return generalResponse(
      res,
      { organization },
      created ? "Organization created. Setting it up now." : "Organization already created.",
      "success",
      202
    );
  } catch (error) {
    return fail(res, error);
  }
};

export const listOrganizations = async (req: Request, res: Response) => {
  try {
    const organizations = await listOrganizationsForUser((req.user as any).id);
    return generalResponse(res, { organizations }, "", "success", 200);
  } catch (error) {
    return fail(res, error);
  }
};

export const getOrganization = async (req: Request, res: Response) => {
  try {
    const organization = await getOrganizationForUser((req.user as any).id, req.params.organizationUuid as string);
    return generalResponse(res, { organization }, "", "success", 200);
  } catch (error) {
    return fail(res, error);
  }
};

export const retryProvisioning = async (req: Request, res: Response) => {
  try {
    const organization = await retryProvisioningService(req.user as any, req.params.organizationUuid as string, meta(req));
    return generalResponse(res, { organization }, "", "success", 202);
  } catch (error) {
    return fail(res, error);
  }
};
