import { Router } from "express";
import healthRoutes from "./healthRoutes";
import authRoutes from "./authRoutes";
import technicianRoutes from "./technicianRoutes";
import customerRoutes from "./customerRoutes";
import requestRoutes from "./requestRoutes";
import workOrderRoutes from "./workOrderRoutes";
import dispatchRoutes from "./dispatchRoutes";
import dispatcherRoutes from "./dispatcherRoutes";
import leaveRoutes from "./leaveRoutes";
import adminRoutes from "./adminRoutes";
import notificationRoutes from "./notificationRoutes";
import reportRoutes from "./reportRoutes";
import { invoiceRoutes, paymentRoutes } from "./billingRoutes";
import chatRoutes from "./chatRoutes";
import messageRoutes from "./messageRoutes";
import pricingRoutes from "./pricingRoutes";
import { requireAuth } from "../middleware/auth";
import { authorize } from "../middleware/authorize";
import { listAuditLogs } from "../controllers/adminController";
import { getDispatcherEvents } from "../controllers/dispatcherController";

const router = Router();

// Every route file gets mounted here under its own path prefix.
router.use("/health", healthRoutes);
router.use("/auth", authRoutes);
router.use("/technicians", technicianRoutes);
router.use("/customers", customerRoutes);
router.use("/requests", requestRoutes);
router.use("/work-orders", workOrderRoutes);
router.use("/dispatch", dispatchRoutes);
router.use("/dispatcher", dispatcherRoutes);
router.use("/leave-requests", leaveRoutes);
router.use("/leaves", leaveRoutes);
router.use("/admin", adminRoutes);
router.get(
  "/audit",
  requireAuth,
  authorize("ADMIN", "DISPATCHER"),
  (req, res, next) =>
    req.user?.role === "ADMIN"
      ? listAuditLogs(req, res, next)
      : getDispatcherEvents(req, res, next)
);
router.use("/notifications", notificationRoutes);
router.use("/reports", reportRoutes);
router.use("/invoices", invoiceRoutes);
router.use("/payments", paymentRoutes);
router.use("/chat", chatRoutes);
router.use("/messages", messageRoutes);
router.use("/pricing", pricingRoutes);

export default router;
