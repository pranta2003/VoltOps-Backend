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
    { slug: "247-standard", expectedCode: "PLAN_B", expectedVisits: 25, paymentMethod: "bkash" },
    { slug: "247-priority", expectedCode: "PLAN_C", expectedVisits: 30, paymentMethod: "NAGAD" },
    { slug: "8hr-daily", expectedCode: "PLAN_A", expectedVisits: 15, paymentMethod: "sslcommerz" },
    { slug: "custom-coverage", expectedCode: "PLAN_D", expectedVisits: 30, paymentMethod: "CARD" },
  ])(
    "activates subscription for plan slug '$slug' -> $expectedCode (201/200)",
    async ({ slug, expectedCode, expectedVisits, paymentMethod }) => {
      mockPrisma.customerProfile.findUnique.mockResolvedValue({ id: "cust-prof-1" });
      mockPrisma.coveragePlan.findUnique.mockResolvedValue({
        id: `plan-${expectedCode}`,
        code: expectedCode,
        name: expectedCode,
        coverageWindow: "24/7",
        includedVisits: expectedVisits,
        arrivalSlaMinutes: expectedCode === "PLAN_B" ? 40 : expectedCode === "PLAN_C" ? 20 : null,
      });
      mockPrisma.customerSubscription.updateMany.mockResolvedValue({ count: 0 });
      mockPrisma.customerSubscription.create.mockResolvedValue({
        id: "sub-1",
        customerId: "cust-prof-1",
        planId: `plan-${expectedCode}`,
        status: "ACTIVE",
        plan: { code: expectedCode },
      });
      mockPrisma.visitAllowance.upsert.mockResolvedValue({
        id: "va-1",
        customerId: "cust-prof-1",
        totalVisits: expectedVisits,
        usedVisits: 0,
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

  it("initiates SSLCommerz v4 sandbox session and returns GatewayPageURL", async () => {
    process.env.SSLCOMMERZ_STORE_ID = "test_store";
    process.env.SSLCOMMERZ_STORE_PASSWD = "test_pass";
    mockPrisma.user.findUnique.mockResolvedValue({
      name: "Test User",
      email: "cust1@test.com",
    });

    const httpsSpy = vi.spyOn(https, "request").mockImplementation(((_opts: unknown, cb?: (res: unknown) => void) => {
      const req = new EventEmitter() as EventEmitter & {
        write: () => void;
        end: () => void;
        destroy: () => void;
      };
      req.write = vi.fn();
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
      .send({ plan: "247-standard", billingCycle: "monthly" });

    expect(res.status).toBe(200);
    expect(res.body.gatewayUrl).toBe(
      "https://sandbox.sslcommerz.com/EasyCheckOut/test-session"
    );
    expect(res.body.mode).toBe("live_sandbox");
    expect(res.body.tranId).toMatch(/^VOLT-/);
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
      .send({ plan: "247-standard", billingCycle: "monthly" });

    expect(res.status).toBe(200);
    expect(res.body.mode).toBe("hosted_sandbox_fallback");
    expect(res.body.gatewayUrl).toContain(
      "https://voltops-frontend.vercel.app/payment/sslcommerz-gateway?"
    );
    expect(res.body.gatewayUrl).toContain("plan=PLAN_B");
    expect(res.body.tranId).toMatch(/^VOLT-/);
    httpsSpy.mockRestore();
  });

  it("activates subscription and redirects 302 to /customer on SSLCommerz success callback", async () => {
    process.env.FRONTEND_URL = "https://voltops.vercel.app";
    mockPrisma.customerProfile.findUnique.mockResolvedValue({ id: "cust-prof-1" });
    mockPrisma.coveragePlan.findUnique.mockResolvedValue({
      id: "plan-PLAN_B",
      code: "PLAN_B",
      name: "Plan B — 24/7 Standard",
      coverageWindow: "24/7",
      includedVisits: 25,
      arrivalSlaMinutes: 40,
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
        plan: "247-standard",
        billingCycle: "monthly",
      });

    expect(res.status).toBe(302);
    expect(res.headers.location).toBe(
      "https://voltops.vercel.app/customer?payment=success&plan=PLAN_B&tran_id=VOLT-12345-st-1"
    );
    expect(mockPrisma.customerSubscription.create).toHaveBeenCalled();
  });

  it("GET /api/customers/invoices returns per-user invoices, 0 outstandingBalance, and real PLAN_A activePlan", async () => {
    mockPrisma.customerProfile.findUnique.mockResolvedValue({ id: "cust-prof-1" });
    mockPrisma.invoice.findMany.mockResolvedValue([]);
    const startDate = new Date("2026-12-12T05:00:00.000Z");
    mockPrisma.customerSubscription.findMany.mockResolvedValue([
      {
        id: "sub-plan-a-1",
        customerId: "cust-prof-1",
        status: "ACTIVE",
        startDate,
        createdAt: startDate,
        plan: {
          code: "PLAN_A",
          name: "Plan A — 8-Hour Daily",
          arrivalSlaMinutes: null,
        },
      },
    ]);

    const res = await request(app)
      .get("/api/customers/invoices")
      .set("Authorization", `Bearer ${customerToken}`);

    expect(res.status).toBe(200);
    expect(res.body.outstandingBalance).toBe(0);
    expect(res.body.activePlan).toEqual({
      tier: "PLAN_A",
      name: "Plan A — 8-Hour Daily",
      slaLabel: "Standard Operational Window",
      status: "ACTIVE",
    });
    expect(res.body.invoices).toHaveLength(1);
    expect(res.body.invoices[0]).toMatchObject({
      type: "SUBSCRIPTION",
      planCode: "PLAN_A",
      subtotal: 1200,
      vatAmount: 60,
      totalAmount: 1260,
      status: "PAID",
    });
    expect(mockPrisma.invoice.findMany).toHaveBeenCalledWith({
      where: { customerId: "cust-prof-1" },
      orderBy: { createdAt: "desc" },
    });
  });
});
