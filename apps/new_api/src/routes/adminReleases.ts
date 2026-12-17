import express, { Router } from "express";
import validationMiddleware from "../middlewares/validations";
import { authMiddleware } from "@/middlewares/auth";
import { checkPermissions } from "@/middlewares/permission";
import { completeUpload, create, details, edit, list, publish, remove, upload, uploadToken, withdraw } from "@/controllers/releaseController";
import {
  CompleteUploadSchema,
  CreateReleaseSchema,
  EditReleaseSchema,
  ReleaseUuidSchema,
} from "@/helpers/validationSchemas/releaseValidation";

/**
 * Desktop releases in the admin panel, mounted at /api/admin/releases, admin session only. On disk
 * (RELEASE_STORAGE=disk) the installer arrives as one raw PUT (application/octet-stream) after the
 * draft. In Blob mode the panel asks for an upload token, puts the file into Blob itself and then
 * calls file/complete, where the server checks it.
 */
const router: Router = express.Router();
router.use(authMiddleware);

const uuidParam = validationMiddleware(ReleaseUuidSchema, "params");

router.get("/", checkPermissions("releases", ["read"]), list);
router.post("/", checkPermissions("releases", ["create"]), validationMiddleware(CreateReleaseSchema), create);
router.get("/:uuid", checkPermissions("releases", ["read"]), uuidParam, details);
router.put("/:uuid/file", checkPermissions("releases", ["create"]), uuidParam, upload);
router.post("/:uuid/upload-token", checkPermissions("releases", ["create"]), uuidParam, uploadToken);
router.post("/:uuid/file/complete", checkPermissions("releases", ["create"]), uuidParam, validationMiddleware(CompleteUploadSchema), completeUpload);
router.patch("/:uuid", checkPermissions("releases", ["update"]), uuidParam, validationMiddleware(EditReleaseSchema), edit);
router.post("/:uuid/publish", checkPermissions("releases", ["update"]), uuidParam, publish);
router.post("/:uuid/withdraw", checkPermissions("releases", ["update"]), uuidParam, withdraw);
router.delete("/:uuid", checkPermissions("releases", ["delete"]), uuidParam, remove);

export default router;
