import { Router } from "express";
import { requireAuth } from "../middleware/auth";
import { authorize } from "../middleware/authorize";
import { validate } from "../middleware/validate";
import {
  getCustomerSubscription,
  activateCustomerSubscription,
  activateSubscriptionSchema,
  initSslcommerzSession,
  initSslcommerzSchema,
  sslcommerzSuccess,
  sslcommerzFail,
  sslcommerzCancel,
  sslcommerzIpn,
  getCustomerInvoices,
  payCustomerInvoice,
  initInvoiceSslcommerz,
  handleInvoiceSslcommerzSuccess,
  getCustomerAssets,
  createCustomerAsset,
  updateCustomerAsset,
  createAssetSchema,
  updateAssetSchema,
} from "../controllers/customerController";

const router = Router();

router.get(
  "/subscription",
  requireAuth,
  authorize("CUSTOMER", "ADMIN", "DISPATCHER"),
  getCustomerSubscription
);

router.post(
  "/subscription/activate",
  requireAuth,
  authorize("CUSTOMER"),
  validate({ body: activateSubscriptionSchema }),
  activateCustomerSubscription
);

router.post(
  "/subscription/sslcommerz/init",
  requireAuth,
  authorize("CUSTOMER"),
  validate({ body: initSslcommerzSchema }),
  initSslcommerzSession
);

router.post("/subscription/sslcommerz/success", sslcommerzSuccess);
router.get("/subscription/sslcommerz/success", sslcommerzSuccess);

router.post("/subscription/sslcommerz/fail", sslcommerzFail);
router.get("/subscription/sslcommerz/fail", sslcommerzFail);

router.post("/subscription/sslcommerz/cancel", sslcommerzCancel);
router.get("/subscription/sslcommerz/cancel", sslcommerzCancel);

router.post("/subscription/sslcommerz/ipn", sslcommerzIpn);
router.get("/subscription/sslcommerz/ipn", sslcommerzIpn);

router.get(
  "/invoices",
  requireAuth,
  authorize("CUSTOMER"),
  getCustomerInvoices
);

router.get(
  "/assets",
  requireAuth,
  authorize("CUSTOMER", "ADMIN", "DISPATCHER"),
  getCustomerAssets
);

router.post(
  "/assets",
  requireAuth,
  authorize("CUSTOMER", "ADMIN"),
  validate({ body: createAssetSchema }),
  createCustomerAsset
);

router.patch(
  "/assets/:id",
  requireAuth,
  authorize("CUSTOMER", "ADMIN"),
  validate({ body: updateAssetSchema }),
  updateCustomerAsset
);

export default router;

router.post(
  "/invoices/:id/pay",
  requireAuth,
  authorize("CUSTOMER"),
  payCustomerInvoice
);
router.post(
  "/invoices/:id/sslcommerz/init",
  requireAuth,
  authorize("CUSTOMER"),
  initInvoiceSslcommerz
);
router.get("/invoices/sslcommerz/success", handleInvoiceSslcommerzSuccess);
router.post("/invoices/sslcommerz/success", handleInvoiceSslcommerzSuccess);
