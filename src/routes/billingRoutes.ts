import { Router } from "express";
import { requireAuth } from "../middleware/auth";
import { authorize } from "../middleware/authorize";
import {
  createInvoice,
  getInvoiceById,
  initiateInvoicePayment,
  listInvoices,
  patchInvoiceItems,
  payInvoice,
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
invoiceRoutes.post(
  "/:id/pay",
  requireAuth,
  authorize("CUSTOMER"),
  payInvoice
);
invoiceRoutes.patch(
  "/:id/pay",
  requireAuth,
  authorize("CUSTOMER"),
  payInvoice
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
