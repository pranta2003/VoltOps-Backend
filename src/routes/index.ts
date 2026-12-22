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
router.use("/admin", adminRoutes);
router.use("/notifications", notificationRoutes);
router.use("/reports", reportRoutes);
router.use("/invoices", invoiceRoutes);
router.use("/payments", paymentRoutes);
router.use("/chat", chatRoutes);
router.use("/messages", messageRoutes);

export default router;
