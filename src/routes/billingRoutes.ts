import { Router } from "express";
import { requireAuth } from "../middleware/auth";
import { authorize } from "../middleware/authorize";
import {
  createInvoice,
  getInvoiceById,
  initiateInvoicePayment,
  listInvoices,
  patchInvoiceItems,
  processPaymentWebhook,
  refundInvoicePayment,
} from "../controllers/billingController";

export const invoiceRoutes = Router();

invoiceRoutes.get(
  "/",
  requireAuth,
  authorize("CUSTOMER", "ADMIN", "DISPATCHER"),
  listInvoices
);
invoiceRoutes.get(
  "/:id",
  requireAuth,
  authorize("CUSTOMER", "ADMIN", "DISPATCHER"),
  getInvoiceById
);
invoiceRoutes.post(
  "/",
  requireAuth,
  authorize("ADMIN", "DISPATCHER"),
  createInvoice
);
invoiceRoutes.patch(
  "/:id/items",
  requireAuth,
  authorize("ADMIN", "DISPATCHER"),
  patchInvoiceItems
);

export const paymentRoutes = Router();

paymentRoutes.post(
  "/initiate",
  requireAuth,
  authorize("CUSTOMER", "ADMIN"),
  initiateInvoicePayment
);
paymentRoutes.post("/webhooks/:provider", processPaymentWebhook);
paymentRoutes.post(
  "/:id/refund",
  requireAuth,
  authorize("ADMIN"),
  refundInvoicePayment
);
