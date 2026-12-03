import { Router } from "express";
import { requireAuth } from "../middleware/auth";
import { authorize } from "../middleware/authorize";
import { validate } from "../middleware/validate";
import {
  confirmWorkOrder,
  confirmWorkOrderSchema,
} from "../controllers/confirmationController";

const router = Router();

router.post(
  "/:id/confirm",
  requireAuth,
  authorize("CUSTOMER"),
  validate({ body: confirmWorkOrderSchema }),
  confirmWorkOrder
);

export default router;
