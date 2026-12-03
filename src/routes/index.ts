import { Router } from "express";
import authRoutes from "./authRoutes";
import technicianRoutes from "./technicianRoutes";
import customerRoutes from "./customerRoutes";
import requestRoutes from "./requestRoutes";
import workOrderRoutes from "./workOrderRoutes";
import dispatchRoutes from "./dispatchRoutes";
import notificationRoutes from "./notificationRoutes";

const router = Router();

// Every route file gets mounted here under its own path prefix.
router.use("/auth", authRoutes);
router.use("/technicians", technicianRoutes);
router.use("/customers", customerRoutes);
router.use("/requests", requestRoutes);
router.use("/work-orders", workOrderRoutes);
router.use("/dispatch", dispatchRoutes);
router.use("/notifications", notificationRoutes);

export default router;
