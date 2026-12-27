import { describe, it, expect } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";
import { CANONICAL_TRADES } from "../src/constants/trades";
import { applyFlatRateDiscount } from "../src/services/billingService";

const app = createApp();

describe("Hybrid Pricing & Fair Billing Public API", () => {
  it("GET /api/pricing/catalog returns all 4 plans, 3 Fair Billing rules, and public cache headers", async () => {
    const res = await request(app).get("/api/pricing/catalog");

    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("public, max-age=60, s-maxage=300");
    expect(res.body.currency).toBe("BDT");
    expect(res.body.vatRate).toBe(0.05);
    expect(res.body.inspectionFeeBdt).toBe(350);
    expect(res.body.reworkWarrantyDays).toBe(7);

    expect(res.body.plans).toHaveLength(4);
    const byCode = Object.fromEntries(
      res.body.plans.map((p: { code: string }) => [p.code, p])
    );

    expect(byCode.PLAN_A).toMatchObject({
      code: "PLAN_A",
      billingModel: "PAY_AS_YOU_GO",
      monthlyPriceBdt: 0,
      monthlyTotalWithVatBdt: 0,
      inspectionFeeBdt: 350,
      includedVisits: null,
      arrivalSlaMinutes: null,
      requiresPaymentGateway: false,
    });
    expect(byCode.PLAN_B).toMatchObject({
      code: "PLAN_B",
      billingModel: "AMC_SUBSCRIPTION",
      monthlyPriceBdt: 3500,
      monthlyTotalWithVatBdt: 3675,
      includedVisits: 4,
      preventiveCheckupsPerMonth: 1,
      flatRateDiscountPercent: 10,
      arrivalSlaMinutes: null,
      requiresPaymentGateway: true,
    });
    expect(byCode.PLAN_C).toMatchObject({
      code: "PLAN_C",
      billingModel: "PRIORITY_SLA",
      monthlyPriceBdt: 8000,
      monthlyTotalWithVatBdt: 8400,
      includedVisits: 8,
      preventiveCheckupsPerMonth: 2,
      arrivalSlaMinutes: 40,
      requiresPaymentGateway: true,
    });
    expect(byCode.PLAN_D).toMatchObject({
      code: "PLAN_D",
      billingModel: "ENTERPRISE_CUSTOM",
      monthlyPriceBdt: null,
      supportsSelfCheckout: false,
    });

    expect(res.body.fairBillingPolicy).toHaveLength(3);
    expect(res.body.priceBookSummary.totalTasks).toBe(15);
    expect(res.body.priceBookSummary.tradesCovered).toEqual(CANONICAL_TRADES);
  });

  it("GET /api/pricing/price-book returns 15 flat-rate tasks covering all 7 trades and supports filters", async () => {
    const allRes = await request(app).get("/api/pricing/price-book");

    expect(allRes.status).toBe(200);
    expect(allRes.headers["cache-control"]).toBe("public, max-age=60, s-maxage=300");
    expect(allRes.body.total).toBe(15);
    expect(allRes.body.items).toHaveLength(15);

    const coveredTrades = new Set(allRes.body.items.map((i: { trade: string }) => i.trade));
    for (const trade of CANONICAL_TRADES) {
      expect(coveredTrades.has(trade)).toBe(true);
    }

    for (const item of allRes.body.items) {
      expect(item.amcDiscountedBdt).toBe(Math.round(item.flatRateBdt * 0.9));
      expect(item.warrantyDays).toBe(7);
    }

    const tradeRes = await request(app)
      .get("/api/pricing/price-book")
      .query({ trade: "Electrical and power systems" });
    expect(tradeRes.status).toBe(200);
    expect(tradeRes.body.total).toBe(4);
    expect(
      tradeRes.body.items.every(
        (i: { trade: string }) => i.trade === "Electrical and power systems"
      )
    ).toBe(true);

    const groupRes = await request(app)
      .get("/api/pricing/price-book")
      .query({ group: "HVAC/AC" });
    expect(groupRes.status).toBe(200);
    expect(groupRes.body.total).toBe(2);
    expect(
      groupRes.body.items.every((i: { serviceGroup: string }) => i.serviceGroup === "HVAC/AC")
    ).toBe(true);
  });

  it("applyFlatRateDiscount computes deterministic Decimal 10% discount for PLAN_B only", () => {
    expect(applyFlatRateDiscount(900, "PLAN_B").toFixed(2)).toBe("810.00");
    expect(applyFlatRateDiscount(900, "PLAN_A").toFixed(2)).toBe("900.00");
    expect(applyFlatRateDiscount(900, "PLAN_C").toFixed(2)).toBe("900.00");
    expect(applyFlatRateDiscount("850.00", "PLAN_B").toFixed(2)).toBe("765.00");
  });
});
