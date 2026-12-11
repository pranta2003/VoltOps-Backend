import { describe, it, expect, vi, beforeEach } from "vitest";
import request from "supertest";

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
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    visitAllowance: {
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      upsert: vi.fn(),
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
});
