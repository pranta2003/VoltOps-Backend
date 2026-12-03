import { Router } from "express";
import { requireAuth } from "../middleware/auth";
import { authorize } from "../middleware/authorize";
import { getWorkOrderMatchCandidates } from "../controllers/dispatchController";

const router = Router();

router.get(
  "/match/:workOrderId",
  requireAuth,
  authorize("DISPATCHER", "ADMIN"),
  getWorkOrderMatchCandidates
);

export default router;
