import { Router } from "express";
import { requireAuth } from "../middleware/auth";
import { authorize } from "../middleware/authorize";
import {
  createStaffReport,
  listStaffReports,
  actionStaffReport,
} from "../controllers/reportController";

const router = Router();

router.post(
  "/",
  requireAuth,
  authorize("CUSTOMER", "DISPATCHER", "TECHNICIAN"),
  createStaffReport
);
router.get("/", requireAuth, authorize("ADMIN"), listStaffReports);
router.patch("/:id/action", requireAuth, authorize("ADMIN"), actionStaffReport);
router.patch("/:id", requireAuth, authorize("ADMIN"), actionStaffReport);

export default router;
