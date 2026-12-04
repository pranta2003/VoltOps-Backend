import { Router } from "express";
import {
  listTechnicians,
  getMyTechnicianProfile,
  updateMyTechnicianStatus,
} from "../controllers/technicianController";
import { requireAuth } from "../middleware/auth";
import { authorize } from "../middleware/authorize";

const router = Router();

// Only staff who dispatch/manage jobs can see the full technician list.
router.get("/", requireAuth, authorize("ADMIN", "DISPATCHER"), listTechnicians);

// A technician can only ever see or toggle their OWN profile through these routes.
router.get("/me", requireAuth, authorize("TECHNICIAN"), getMyTechnicianProfile);
router.patch("/me/status", requireAuth, authorize("TECHNICIAN"), updateMyTechnicianStatus);

export default router;
