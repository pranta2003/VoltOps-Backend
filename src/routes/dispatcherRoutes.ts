import { Router } from "express";
import { requireAuth } from "../middleware/auth";
import { authorize } from "../middleware/authorize";
import {
  getDispatcherMetrics,
  getDispatcherWorkOrders,
  getDispatcherRequests,
  getDispatcherEvents,
} from "../controllers/dispatcherController";

const router = Router();

router.use(requireAuth, authorize("DISPATCHER", "ADMIN"));

router.get("/metrics", getDispatcherMetrics);
router.get("/work-orders", getDispatcherWorkOrders);
router.get("/requests", getDispatcherRequests);
router.get("/events", getDispatcherEvents);
router.get("/audit", getDispatcherEvents);

export default router;
