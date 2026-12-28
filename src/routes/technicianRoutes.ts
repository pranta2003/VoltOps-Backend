import { Router } from "express";
import {
  listTechnicians,
  getTechnicianAvailability,
  getMyTechnicianProfile,
  updateMyTechnicianStatus,
  createTechnicianPassport,
  updateTechnicianPassport,
  verifyTechnicianCredentials,
} from "../controllers/technicianController";
import { requireAuth } from "../middleware/auth";
import { authorize } from "../middleware/authorize";

const router = Router();

// Only staff who dispatch/manage jobs can see the full technician list & live availability.
router.get(
  "/availability",
  requireAuth,
  authorize("ADMIN", "DISPATCHER"),
  getTechnicianAvailability
);
router.get("/", requireAuth, authorize("ADMIN", "DISPATCHER"), listTechnicians);
router.post("/", requireAuth, authorize("ADMIN", "DISPATCHER"), createTechnicianPassport);
router.patch("/:id/passport", requireAuth, authorize("ADMIN", "DISPATCHER"), updateTechnicianPassport);
router.patch("/:id/verify", requireAuth, authorize("ADMIN"), verifyTechnicianCredentials);

// A technician can only ever see or toggle their OWN profile through these routes.
router.get("/me", requireAuth, authorize("TECHNICIAN"), getMyTechnicianProfile);
router.get("/passport", requireAuth, authorize("TECHNICIAN"), getMyTechnicianProfile);
router.patch("/me/status", requireAuth, authorize("TECHNICIAN"), updateMyTechnicianStatus);

export default router;
