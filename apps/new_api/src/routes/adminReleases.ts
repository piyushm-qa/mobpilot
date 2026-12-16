import express, { Router } from "express";
import validationMiddleware from "../middlewares/validations";
import { authMiddleware } from "@/middlewares/auth";
import { checkPermissions } from "@/middlewares/permission";
import { create, details, edit, list, publish, remove, upload, withdraw } from "@/controllers/releaseController";
import { CreateReleaseSchema, EditReleaseSchema, ReleaseUuidSchema } from "@/helpers/validationSchemas/releaseValidation";

/**
 * Desktop releases in the admin panel, mounted at /api/admin/releases. This PC only, admin
 * session only. The installer arrives as one raw PUT (application/octet-stream) after the draft.
 */
const router: Router = express.Router();
router.use(authMiddleware);

const uuidParam = validationMiddleware(ReleaseUuidSchema, "params");

router.get("/", checkPermissions("releases", ["read"]), list);
router.post("/", checkPermissions("releases", ["create"]), validationMiddleware(CreateReleaseSchema), create);
router.get("/:uuid", checkPermissions("releases", ["read"]), uuidParam, details);
router.put("/:uuid/file", checkPermissions("releases", ["create"]), uuidParam, upload);
router.patch("/:uuid", checkPermissions("releases", ["update"]), uuidParam, validationMiddleware(EditReleaseSchema), edit);
router.post("/:uuid/publish", checkPermissions("releases", ["update"]), uuidParam, publish);
router.post("/:uuid/withdraw", checkPermissions("releases", ["update"]), uuidParam, withdraw);
router.delete("/:uuid", checkPermissions("releases", ["delete"]), uuidParam, remove);

export default router;
