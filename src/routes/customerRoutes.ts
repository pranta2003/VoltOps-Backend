import { Router } from "express";
import { requireAuth } from "../middleware/auth";
import { authorize } from "../middleware/authorize";
import { validate } from "../middleware/validate";
import {
  getCustomerSubscription,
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
