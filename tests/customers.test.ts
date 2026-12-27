import { describe, it, expect, vi, beforeEach } from "vitest";
import request from "supertest";
import https from "https";
import { EventEmitter } from "events";

const mockPrisma = vi.hoisted(() => {
  process.env.JWT_SECRET = "test-secret-key-for-vitest";
  return {
    customerProfile: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    coveragePlan: {
      findUnique: vi.fn(),
      create: vi.fn(),
    },
    customerSubscription: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    invoice: {
      findMany: vi.fn(),
    },
    visitAllowance: {
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      upsert: vi.fn(),
    },
    user: {
      findUnique: vi.fn(),
    },
    auditLog: {
      findFirst: vi.fn(),
      create: vi.fn(),
    },
    $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(mockPrisma)),
    customerAsset: {
      findMany: vi.fn(),
      count: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
  };
});

vi.mock("@prisma/client", async () => {
  const actual = await vi.importActual<typeof import("@prisma/client")>("@prisma/client");
  return {
    ...actual,
    PrismaClient: function () {
      return mockPrisma;
    },
  };
});

import { createApp } from "../src/app";
import { signToken } from "../src/utils/jwt";

const app = createApp();

describe("Track A — Customer Assets API", () => {
  const customerToken = signToken({
    userId: "user-cust-1",
    email: "cust1@test.com",
    role: "CUSTOMER",
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("rejects asset creation with non-canonical trade category (400)", async () => {
    const res = await request(app)
      .post("/api/customers/assets")
      .set("Authorization", `Bearer ${customerToken}`)
      .send({
        name: "Backup Generator",
        tagNumber: "AST-999",
        category: "Invalid Trade Category",
        location: "Roof",
      });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe("Validation failed");
  });

  it("returns 409 on duplicate tagNumber", async () => {
    mockPrisma.customerProfile.findUnique.mockResolvedValue({ id: "cust-prof-1" });
    mockPrisma.customerAsset.findUnique.mockResolvedValue({ id: "existing-asset" });

    const res = await request(app)
      .post("/api/customers/assets")
      .set("Authorization", `Bearer ${customerToken}`)
      .send({
        name: "Backup Generator",
        tagNumber: "AST-101",
        category: "Electrical and power systems",
        location: "Roof",
      });

    expect(res.status).toBe(409);
  });

  it("returns 403 when customer tries to update another customer's asset", async () => {
    mockPrisma.customerAsset.findUnique.mockResolvedValue({
      id: "asset-2",
      customerId: "cust-prof-OTHER",
    });
    mockPrisma.customerProfile.findUnique.mockResolvedValue({ id: "cust-prof-1" });

    const res = await request(app)
      .patch("/api/customers/assets/asset-2")
      .set("Authorization", `Bearer ${customerToken}`)
      .send({ status: "DEACTIVATED" });

    expect(res.status).toBe(403);
  });

  it.each([
    { slug: "pay-as-you-go", expectedCode: "PLAN_A", expectedVisits: null, paymentMethod: "NONE" },
    { slug: "office-care", expectedCode: "PLAN_B", expectedVisits: 4, paymentMethod: "bkash" },
    { slug: "priority-sla", expectedCode: "PLAN_C", expectedVisits: 8, paymentMethod: "NAGAD" },
    { slug: "enterprise-custom", expectedCode: "PLAN_D", expectedVisits: null, paymentMethod: "CARD" },
    // Backward-compatible legacy slugs
    { slug: "8hr-daily", expectedCode: "PLAN_A", expectedVisits: null, paymentMethod: "sslcommerz" },
    { slug: "247-standard", expectedCode: "PLAN_B", expectedVisits: 4, paymentMethod: "bkash" },
    { slug: "247-priority", expectedCode: "PLAN_C", expectedVisits: 8, paymentMethod: "NAGAD" },
    { slug: "custom-coverage", expectedCode: "PLAN_D", expectedVisits: null, paymentMethod: "CARD" },
  ])(
    "activates subscription for plan slug '$slug' -> $expectedCode (201/200)",
    async ({ slug, expectedCode, expectedVisits, paymentMethod }) => {
      mockPrisma.customerProfile.findUnique.mockResolvedValue({
        id: "cust-prof-1",
        contactPerson: "Cust One",
      });
      mockPrisma.auditLog.findFirst.mockResolvedValue(null);
      mockPrisma.auditLog.create.mockResolvedValue({ id: "audit-1" });
      mockPrisma.coveragePlan.findUnique.mockResolvedValue({
        id: `plan-${expectedCode}`,
        code: expectedCode,
        name: expectedCode,
        coverageWindow: expectedCode === "PLAN_C" ? "24/7" : "08:00–17:00",
        includedVisits: expectedVisits,
        arrivalSlaMinutes: expectedCode === "PLAN_C" ? 40 : null,
      });
      mockPrisma.customerSubscription.updateMany.mockResolvedValue({ count: 0 });
      mockPrisma.customerSubscription.create.mockResolvedValue({
        id: "sub-1",
        customerId: "cust-prof-1",
        planId: `plan-${expectedCode}`,
        status: "ACTIVE",
        plan: { code: expectedCode },
      });

      const res = await request(app)
        .post("/api/customers/subscription/activate")
        .set("Authorization", `Bearer ${customerToken}`)
        .send({ plan: slug, paymentMethod });

      expect([200, 201]).toContain(res.status);
      expect(mockPrisma.coveragePlan.findUnique).toHaveBeenCalledWith({
        where: { code: expectedCode },
      });
      expect(mockPrisma.customerSubscription.create).toHaveBeenCalled();
    }
  );

  it("activates PLAN_A (৳0/mo Pay-As-You-Go) directly via mode: zero_fee_direct without calling SSLCommerz", async () => {
    process.env.FRONTEND_URL = "https://voltops-frontend.vercel.app";
    mockPrisma.customerProfile.findUnique.mockResolvedValue({
      id: "cust-prof-1",
      companyName: "Small Office Ltd",
      contactPerson: "Karim",
    });
    mockPrisma.auditLog.findFirst.mockResolvedValue(null);
    mockPrisma.auditLog.create.mockResolvedValue({ id: "audit-payg-1" });
    mockPrisma.coveragePlan.findUnique.mockResolvedValue({
      id: "plan-PLAN_A",
      code: "PLAN_A",
      name: "Pay-As-You-Go (On-Demand)",
      coverageWindow: "08:00–17:00",
      includedVisits: null,
      arrivalSlaMinutes: null,
      billingModel: "PAY_AS_YOU_GO",
      monthlyPriceBdt: 0,
    });
    mockPrisma.customerSubscription.updateMany.mockResolvedValue({ count: 0 });
    mockPrisma.customerSubscription.create.mockResolvedValue({
      id: "sub-payg-1",
      customerId: "cust-prof-1",
      planId: "plan-PLAN_A",
      status: "ACTIVE",
      plan: { code: "PLAN_A", name: "Pay-As-You-Go (On-Demand)" },
      visitAllowance: { includedVisits: 0, consumedVisits: 0, remainingVisits: 0 },
    });

    const httpsSpy = vi.spyOn(https, "request");

    const res = await request(app)
      .post("/api/customers/subscription/sslcommerz/init")
      .set("Authorization", `Bearer ${customerToken}`)
      .send({ plan: "PLAN_A", billingCycle: "monthly" });

    expect(res.status).toBe(200);
    expect(res.body.activated).toBe(true);
    expect(res.body.mode).toBe("zero_fee_direct");
    expect(res.body.planCode).toBe("PLAN_A");
    expect(res.body.tranId).toMatch(/^PAYG-/);
    expect(res.body.gatewayUrl).toContain(
      "https://voltops-frontend.vercel.app/customer?payment=success&plan=PLAN_A&mode=payg"
    );
    expect(httpsSpy).not.toHaveBeenCalled();
    expect(mockPrisma.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: "SUBSCRIPTION_ACTIVATED_PAYG",
          targetEntity: "CustomerSubscription",
        }),
      })
    );
    httpsSpy.mockRestore();
  });

  it("rejects PLAN_D (Enterprise Custom) on SSLCommerz init with 400 custom quote error", async () => {
    const httpsSpy = vi.spyOn(https, "request");

    const res = await request(app)
      .post("/api/customers/subscription/sslcommerz/init")
      .set("Authorization", `Bearer ${customerToken}`)
      .send({ plan: "PLAN_D", billingCycle: "monthly" });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/custom quote|tailored quote/i);
    expect(httpsSpy).not.toHaveBeenCalled();
    httpsSpy.mockRestore();
  });

  it("initiates SSLCommerz v4 sandbox session for PLAN_B (3675.00 BDT) and returns GatewayPageURL", async () => {
    process.env.SSLCOMMERZ_STORE_ID = "test_store";
    process.env.SSLCOMMERZ_STORE_PASSWD = "test_pass";
    mockPrisma.user.findUnique.mockResolvedValue({
      name: "Test User",
      email: "cust1@test.com",
    });

    let capturedBody = "";
    const httpsSpy = vi.spyOn(https, "request").mockImplementation(((_opts: unknown, cb?: (res: unknown) => void) => {
      const req = new EventEmitter() as EventEmitter & {
        write: (chunk: string) => void;
        end: () => void;
        destroy: () => void;
      };
      req.write = (chunk: string) => {
        capturedBody += chunk;
      };
      req.destroy = vi.fn();
      req.end = () => {
        const res = new EventEmitter() as EventEmitter & { statusCode: number };
        res.statusCode = 200;
        if (cb) cb(res);
        res.emit(
          "data",
          Buffer.from(
            JSON.stringify({
              status: "SUCCESS",
              GatewayPageURL: "https://sandbox.sslcommerz.com/EasyCheckOut/test-session",
            })
          )
        );
        res.emit("end");
      };
      return req as unknown as ReturnType<typeof https.request>;
    }) as typeof https.request);

    const res = await request(app)
      .post("/api/customers/subscription/sslcommerz/init")
      .set("Authorization", `Bearer ${customerToken}`)
      .send({ plan: "office-care", billingCycle: "monthly" });

    expect(res.status).toBe(200);
    expect(res.body.gatewayUrl).toBe(
      "https://sandbox.sslcommerz.com/EasyCheckOut/test-session"
    );
    expect(res.body.mode).toBe("live_sandbox");
    expect(res.body.tranId).toMatch(/^VOLT-/);
    const params = new URLSearchParams(capturedBody);
    expect(params.get("total_amount")).toBe("3675.00");
    httpsSpy.mockRestore();
  });

  it("falls back to hosted_sandbox_fallback when sandbox.sslcommerz.com times out (ETIMEDOUT)", async () => {
    process.env.FRONTEND_URL = "https://voltops-frontend.vercel.app";
    mockPrisma.user.findUnique.mockResolvedValue({
      name: "Test User",
      email: "cust1@test.com",
    });

    const httpsSpy = vi.spyOn(https, "request").mockImplementation((() => {
      const req = new EventEmitter() as EventEmitter & {
        write: () => void;
        end: () => void;
        destroy: () => void;
      };
      req.write = vi.fn();
      req.destroy = vi.fn();
      req.end = () => {
        req.emit(
          "error",
          Object.assign(new Error("Request timed out after 5000ms"), { code: "ETIMEDOUT" })
        );
      };
      return req as unknown as ReturnType<typeof https.request>;
    }) as typeof https.request);

    const res = await request(app)
      .post("/api/customers/subscription/sslcommerz/init")
      .set("Authorization", `Bearer ${customerToken}`)
      .send({ plan: "office-care", billingCycle: "monthly" });

    expect(res.status).toBe(200);
    expect(res.body.mode).toBe("hosted_sandbox_fallback");
    expect(res.body.gatewayUrl).toContain(
      "https://voltops-frontend.vercel.app/payment/sslcommerz-gateway?"
    );
    expect(res.body.gatewayUrl).toContain("plan=PLAN_B");
    expect(res.body.gatewayUrl).toContain("amount=3675");
    expect(res.body.tranId).toMatch(/^VOLT-/);
    httpsSpy.mockRestore();
  });

  it("activates subscription and redirects 302 to /customer on SSLCommerz success callback", async () => {
    process.env.FRONTEND_URL = "https://voltops.vercel.app";
    mockPrisma.customerProfile.findUnique.mockResolvedValue({
      id: "cust-prof-1",
      contactPerson: "Cust One",
    });
    mockPrisma.auditLog.findFirst.mockResolvedValue(null);
    mockPrisma.auditLog.create.mockResolvedValue({ id: "audit-ssl-1" });
    mockPrisma.coveragePlan.findUnique.mockResolvedValue({
      id: "plan-PLAN_B",
      code: "PLAN_B",
      name: "Office Care (Monthly AMC)",
      coverageWindow: "08:00–17:00",
      includedVisits: 4,
      arrivalSlaMinutes: null,
    });
    mockPrisma.customerSubscription.updateMany.mockResolvedValue({ count: 0 });
    mockPrisma.customerSubscription.create.mockResolvedValue({
      id: "sub-ssl-1",
      customerId: "cust-prof-1",
      planId: "plan-PLAN_B",
      status: "ACTIVE",
    });

    const res = await request(app)
      .post("/api/customers/subscription/sslcommerz/success")
      .query({
        tran_id: "VOLT-12345-st-1",
        userId: "user-cust-1",
        plan: "office-care",
        billingCycle: "monthly",
      });

    expect(res.status).toBe(302);
    expect(res.headers.location).toBe(
      "https://voltops.vercel.app/customer?payment=success&plan=PLAN_B&tran_id=VOLT-12345-st-1"
    );
    expect(mockPrisma.customerSubscription.create).toHaveBeenCalled();
  });

  it("GET /api/customers/invoices suppresses synthetic ৳0 receipt for PLAN_A and bills PLAN_B at ৳3,675 (+5% VAT)", async () => {
    mockPrisma.customerProfile.findUnique.mockResolvedValue({ id: "cust-prof-1" });
    mockPrisma.invoice.findMany.mockResolvedValue([]);
    const startDate = new Date("2026-12-12T05:00:00.000Z");

    // 1) PLAN_A (Pay-As-You-Go, ৳0/mo) -> no fake monthly subscription receipt
    mockPrisma.customerSubscription.findMany.mockResolvedValueOnce([
      {
        id: "sub-plan-a-1",
        customerId: "cust-prof-1",
        status: "ACTIVE",
        startDate,
        createdAt: startDate,
        plan: {
          code: "PLAN_A",
          name: "Pay-As-You-Go (On-Demand)",
          arrivalSlaMinutes: null,
          monthlyPriceBdt: 0,
          slaSummary: "On-Demand Scheduling (08:00–17:00)",
        },
      },
    ]);

    const resA = await request(app)
      .get("/api/customers/invoices")
      .set("Authorization", `Bearer ${customerToken}`);

    expect(resA.status).toBe(200);
    expect(resA.body.outstandingBalance).toBe(0);
    expect(resA.body.activePlan).toEqual({
      tier: "PLAN_A",
      name: "Pay-As-You-Go (On-Demand)",
      slaLabel: "On-Demand Scheduling (08:00–17:00)",
      status: "ACTIVE",
    });
    expect(resA.body.invoices).toHaveLength(0);

    // 2) PLAN_B (Office Care AMC, ৳3,500 + 5% VAT = ৳3,675)
    mockPrisma.customerSubscription.findMany.mockResolvedValueOnce([
      {
        id: "sub-plan-b-1",
        customerId: "cust-prof-1",
        status: "ACTIVE",
        startDate,
        createdAt: startDate,
        plan: {
          code: "PLAN_B",
          name: "Office Care (Monthly AMC)",
          arrivalSlaMinutes: null,
          monthlyPriceBdt: 3500,
          slaSummary: "08:00–17:00 Scheduled Window (1 Preventive Checkup/mo)",
        },
      },
    ]);

    const resB = await request(app)
      .get("/api/customers/invoices")
      .set("Authorization", `Bearer ${customerToken}`);

    expect(resB.status).toBe(200);
    expect(resB.body.invoices).toHaveLength(1);
    expect(resB.body.invoices[0]).toMatchObject({
      type: "SUBSCRIPTION",
      planCode: "PLAN_B",
      subtotal: 3500,
      vatAmount: 175,
      totalAmount: 3675,
      status: "PAID",
    });
  });
});
