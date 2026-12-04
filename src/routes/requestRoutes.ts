import { Router } from "express";
import { requireAuth } from "../middleware/auth";
import { authorize } from "../middleware/authorize";
import { validate } from "../middleware/validate";
import {
  createServiceRequest,
  listServiceRequests,
  getServiceRequestById,
  updateServiceRequestStatus,
  createServiceRequestSchema,
  updateRequestStatusSchema,
} from "../controllers/requestController";

const router = Router();

router.get(
  "/",
  requireAuth,
  authorize("CUSTOMER", "DISPATCHER", "ADMIN"),
  listServiceRequests
);

router.post(
  "/",
  requireAuth,
  authorize("CUSTOMER", "DISPATCHER"),
  validate({ body: createServiceRequestSchema }),
  createServiceRequest
);

router.get("/:id", requireAuth, getServiceRequestById);

router.patch(
  "/:id/status",
  requireAuth,
  authorize("DISPATCHER", "ADMIN"),
  validate({ body: updateRequestStatusSchema }),
  updateServiceRequestStatus
);

export default router;
