import { describe, it, expect, vi, beforeEach } from "vitest";
import request from "supertest";

const mockPrisma = vi.hoisted(() => {
  process.env.JWT_SECRET = "test-secret-key-for-vitest";
  return {
    customerProfile: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
    },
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
});
