import { Router } from "express";
import { requireAuth } from "../middleware/auth";
import { authorize } from "../middleware/authorize";
import {
  listAdminUsers,
  updateUserRoleOrStatus,
  listVerifications,
  reviewVerification,
  listAuditLogs,
} from "../controllers/adminController";

const router = Router();

router.use(requireAuth, authorize("ADMIN"));

router.get("/users", listAdminUsers);
router.patch("/users/:id/role", updateUserRoleOrStatus);
router.get("/verifications", listVerifications);
router.patch("/verifications/:id", reviewVerification);
router.get("/audit-logs", listAuditLogs);
router.get("/audit", listAuditLogs);

export default router;
