import { describe, it, expect, vi, beforeEach } from "vitest";
import request from "supertest";

const mockPrisma = vi.hoisted(() => {
  process.env.JWT_SECRET = "test-secret-key-for-vitest";
  return {
    customerProfile: {
      findUnique: vi.fn(),
    },
    customerSubscription: {
      findFirst: vi.fn(),
    },
    customerAsset: {
      findUnique: vi.fn(),
    },
    serviceRequest: {
      findFirst: vi.fn(),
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

describe("Track A — Service Requests & Triage API", () => {
  const customerToken = signToken({
    userId: "user-cust-1",
    email: "cust1@test.com",
    role: "CUSTOMER",
  });

  const dispatcherToken = signToken({
    userId: "user-disp-1",
    email: "disp1@test.com",
    role: "DISPATCHER",
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns existing request cleanly when idempotencyKey already exists (200)", async () => {
    mockPrisma.customerProfile.findUnique.mockResolvedValue({ id: "cust-prof-1" });
    mockPrisma.serviceRequest.findFirst.mockResolvedValue({
      id: "sr-existing",
      trackingNumber: "SR-1001",
      idempotencyKey: "idem-key-1",
    });

    const res = await request(app)
      .post("/api/requests")
      .set("Authorization", `Bearer ${customerToken}`)
      .send({
        category: "Electrical and power systems",
        problemTitle: "Generator fault",
        problemDescription: "Voltage drops under load.",
        priority: "HIGH",
        facilityAddress: "Plot 42, Savar EPZ",
        idempotencyKey: "idem-key-1",
      });

    expect(res.status).toBe(200);
    expect(res.body.idempotent).toBe(true);
    expect(res.body.serviceRequest.id).toBe("sr-existing");
    expect(mockPrisma.serviceRequest.create).not.toHaveBeenCalled();
  });

  it("returns 403 when visit allowance is exhausted", async () => {
    mockPrisma.customerProfile.findUnique.mockResolvedValue({ id: "cust-prof-1" });
    mockPrisma.serviceRequest.findFirst.mockResolvedValue(null);
    mockPrisma.customerSubscription.findFirst.mockResolvedValue({
      id: "sub-1",
      plan: { code: "PLAN_B" },
      customIncludedVisits: null,
      visitAllowance: { remainingVisits: 0 },
    });

    const res = await request(app)
      .post("/api/requests")
      .set("Authorization", `Bearer ${customerToken}`)
      .send({
        category: "AC, HVAC, and cooling",
        problemTitle: "Chiller noisy",
        problemDescription: "Compressor rattling.",
        priority: "MEDIUM",
        facilityAddress: "Plot 42, Savar EPZ",
      });

    expect(res.status).toBe(403);
    expect(res.body.error).toContain("exhausted");
  });

  it("allows valid triage transition NEW -> REVIEWING (200)", async () => {
    mockPrisma.serviceRequest.findUnique.mockResolvedValue({
      id: "sr-1",
      status: "NEW",
    });
    mockPrisma.serviceRequest.update.mockResolvedValue({
      id: "sr-1",
      status: "REVIEWING",
    });

    const res = await request(app)
      .patch("/api/requests/sr-1/status")
      .set("Authorization", `Bearer ${dispatcherToken}`)
      .send({ status: "REVIEWING" });

    expect(res.status).toBe(200);
    expect(res.body.serviceRequest.status).toBe("REVIEWING");
  });

  it("rejects invalid triage transition CONVERTED -> REVIEWING (400)", async () => {
    mockPrisma.serviceRequest.findUnique.mockResolvedValue({
      id: "sr-1",
      status: "CONVERTED",
    });

    const res = await request(app)
      .patch("/api/requests/sr-1/status")
      .set("Authorization", `Bearer ${dispatcherToken}`)
      .send({ status: "REVIEWING" });

    expect(res.status).toBe(400);
    expect(res.body.error).toContain("Invalid triage transition");
  });
});
