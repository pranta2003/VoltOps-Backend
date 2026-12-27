import { Router } from "express";
import {
  getFlatRatePriceBook,
  getPricingCatalog,
} from "../controllers/pricingController";

const router = Router();

router.get("/catalog", getPricingCatalog);
router.get("/price-book", getFlatRatePriceBook);

export default router;
