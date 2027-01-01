import { Router } from "express";
import { requireAuth } from "../middleware/auth";
import { authorize } from "../middleware/authorize";
import { validate } from "../middleware/validate";
import {
  confirmWorkOrder,
  confirmWorkOrderSchema,
} from "../controllers/confirmationController";
import {
  assignWorkOrder,
  assignWorkOrderSchema,
  completionReportSchema,
  createWorkOrderFromRequest,
  createWorkOrderSchema,
  listWorkOrders,
  signOffWorkOrder,
  signOffWorkOrderSchema,
  submitCompletionReport,
  updateWorkOrderStatus,
  updateWorkOrderStatusSchema,
} from "../controllers/workOrderController";

const router = Router();

router.get("/", requireAuth, listWorkOrders);

router.post(
  "/",
  requireAuth,
  authorize("DISPATCHER", "ADMIN"),
  validate({ body: createWorkOrderSchema }),
  createWorkOrderFromRequest
);

router.patch(
  "/:id/assign",
  requireAuth,
  authorize("DISPATCHER", "ADMIN"),
  validate({ body: assignWorkOrderSchema }),
  assignWorkOrder
);

router.patch(
  "/:id/status",
  requireAuth,
  authorize("TECHNICIAN", "DISPATCHER", "ADMIN"),
  validate({ body: updateWorkOrderStatusSchema }),
  updateWorkOrderStatus
);

router.post(
  "/:id/completion-report",
  requireAuth,
  authorize("TECHNICIAN"),
  validate({ body: completionReportSchema }),
  submitCompletionReport
);

router.post(
  "/:id/sign-off",
  requireAuth,
  authorize("DISPATCHER", "ADMIN"),
  validate({ body: signOffWorkOrderSchema }),
  signOffWorkOrder
);

router.post(
  "/:id/confirm",
  requireAuth,
  authorize("CUSTOMER"),
  validate({ body: confirmWorkOrderSchema }),
  confirmWorkOrder
);

export default router;
