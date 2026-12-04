import { Router } from "express";
import { requireAuth } from "../middleware/auth";
import { authorize } from "../middleware/authorize";
import {
  createLeaveRequest,
  listLeaveRequests,
  reviewLeaveRequest,
} from "../controllers/leaveController";

const router = Router();

router.post("/", requireAuth, authorize("TECHNICIAN"), createLeaveRequest);
router.get(
  "/",
  requireAuth,
  authorize("TECHNICIAN", "DISPATCHER", "ADMIN"),
  listLeaveRequests
);
router.patch(
  "/:id/review",
  requireAuth,
  authorize("ADMIN", "DISPATCHER"),
  reviewLeaveRequest
);

export default router;
