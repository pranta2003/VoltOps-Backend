import { Request, Response } from "express";
import {
  FAIR_BILLING_POLICY,
  FLAT_RATE_PRICE_BOOK,
  HYBRID_PLANS,
  INSPECTION_FEE_BDT,
  PRICING_CURRENCY,
  PRICING_VAT_RATE,
  REWORK_WARRANTY_DAYS,
} from "../constants/pricingCatalog";
import { CANONICAL_TRADES } from "../constants/trades";

const SERVICE_GROUPS = Array.from(
  new Set(FLAT_RATE_PRICE_BOOK.map((item) => item.serviceGroup))
);

/**
 * GET /api/pricing/catalog
 * Public read-only endpoint returning all 4 hybrid coverage plans,
 * the 3-pillar Fair Billing Policy, and Flat-Rate Price Book summary.
 */
export function getPricingCatalog(_req: Request, res: Response) {
  return res.status(200).json({
    currency: PRICING_CURRENCY,
    vatRate: PRICING_VAT_RATE,
    inspectionFeeBdt: INSPECTION_FEE_BDT,
    reworkWarrantyDays: REWORK_WARRANTY_DAYS,
    plans: HYBRID_PLANS,
    fairBillingPolicy: FAIR_BILLING_POLICY,
    priceBookSummary: {
      totalTasks: FLAT_RATE_PRICE_BOOK.length,
      serviceGroups: SERVICE_GROUPS,
      tradesCovered: CANONICAL_TRADES,
      priceBookEndpoint: "/api/pricing/price-book",
    },
  });
}

/**
 * GET /api/pricing/price-book
 * Public read-only endpoint returning standard flat-rate tasks.
 * Optional query filters: ?trade=<CanonicalTrade> and ?group=<ServiceGroup>.
 */
export function getFlatRatePriceBook(req: Request, res: Response) {
  const tradeFilter =
    typeof req.query.trade === "string" && req.query.trade.trim()
      ? req.query.trade.trim()
      : null;
  const groupFilter =
    typeof req.query.group === "string" && req.query.group.trim()
      ? req.query.group.trim()
      : null;

  let items = [...FLAT_RATE_PRICE_BOOK];

  if (tradeFilter) {
    const normalized = tradeFilter.toLowerCase();
    items = items.filter((item) => item.trade.toLowerCase() === normalized);
  }

  if (groupFilter) {
    const normalized = groupFilter.toLowerCase();
    items = items.filter((item) => item.serviceGroup.toLowerCase() === normalized);
  }

  return res.status(200).json({
    currency: PRICING_CURRENCY,
    vatRate: PRICING_VAT_RATE,
    inspectionFeeBdt: INSPECTION_FEE_BDT,
    reworkWarrantyDays: REWORK_WARRANTY_DAYS,
    fairBillingPolicy: FAIR_BILLING_POLICY,
    filters: {
      trade: tradeFilter,
      group: groupFilter,
    },
    total: items.length,
    items,
  });
}
