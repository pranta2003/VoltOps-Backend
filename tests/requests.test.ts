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
      findMany: vi.fn(),
      findUnique: vi.fn(),
      count: vi.fn(),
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

  it("allows unbounded on-demand requests for PLAN_A (Pay-As-You-Go) even when remainingVisits is 0 (201)", async () => {
    mockPrisma.customerProfile.findUnique.mockResolvedValue({ id: "cust-prof-1" });
    mockPrisma.serviceRequest.findFirst.mockResolvedValue(null);
    mockPrisma.customerSubscription.findFirst.mockResolvedValue({
      id: "sub-payg",
      plan: { code: "PLAN_A" },
      customIncludedVisits: null,
      visitAllowance: { remainingVisits: 0 },
    });
    mockPrisma.serviceRequest.create.mockResolvedValue({
      id: "sr-payg-1",
      trackingNumber: "SR-2001",
      category: "Electrical and power systems",
      priority: "MEDIUM",
      facilityAddress: "House 12, Banani, Dhaka",
    });

    const res = await request(app)
      .post("/api/requests")
      .set("Authorization", `Bearer ${customerToken}`)
      .send({
        category: "Electrical and power systems",
        problemTitle: "MCB breaker tripped",
        problemDescription: "Office DB breaker trips under AC load.",
        priority: "MEDIUM",
        facilityAddress: "House 12, Banani, Dhaka",
      });

    expect(res.status).toBe(201);
    expect(res.body.serviceRequest.id).toBe("sr-payg-1");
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

  it("includes linked workOrder technician and completionReport on GET /api/requests/:id (200)", async () => {
    mockPrisma.customerProfile.findUnique.mockResolvedValue({ id: "cust-prof-1" });
    mockPrisma.serviceRequest.findUnique.mockResolvedValue({
      id: "sr-1",
      trackingNumber: "SR-1001",
      customerId: "cust-prof-1",
      status: "RESOLVED",
      workOrder: {
        id: "wo-1",
        orderNumber: "WO-2001",
        status: "COMPLETED",
        completedAt: "2026-12-06T10:00:00.000Z",
        assignedTechnician: {
          id: "tech-1",
          department: "Electrical and power systems",
          designation: "Senior Technician",
          user: { id: "u-tech-1", name: "Kamrul Hasan" },
        },
        completionReport: {
          id: "cr-1",
          diagnosticFindings: "Faulty AVR",
          workPerformed: "Replaced AVR and tested under load.",
          submittedAt: "2026-12-06T09:55:00.000Z",
        },
      },
    });

    const res = await request(app)
      .get("/api/requests/sr-1")
      .set("Authorization", `Bearer ${customerToken}`);

    expect(res.status).toBe(200);
    expect(res.body.serviceRequest.workOrder.assignedTechnician.user.name).toBe("Kamrul Hasan");
    expect(res.body.serviceRequest.workOrder.completionReport.workPerformed).toBe(
      "Replaced AVR and tested under load."
    );
    expect(res.body.serviceRequest.workOrder.resolutionSummary).toBe(
      "Replaced AVR and tested under load."
    );
  });

  it("includes linked workOrder details on GET /api/requests (200)", async () => {
    mockPrisma.customerProfile.findUnique.mockResolvedValue({ id: "cust-prof-1" });
    mockPrisma.serviceRequest.findMany.mockResolvedValue([
      {
        id: "sr-1",
        trackingNumber: "SR-1001",
        customerId: "cust-prof-1",
        status: "RESOLVED",
        workOrder: {
          id: "wo-1",
          orderNumber: "WO-2001",
          status: "COMPLETED",
          completedAt: "2026-12-06T10:00:00.000Z",
          assignedTechnician: {
            id: "tech-1",
            department: "Electrical and power systems",
            designation: "Senior Technician",
            user: { id: "u-tech-1", name: "Kamrul Hasan" },
          },
          completionReport: {
            id: "cr-1",
            diagnosticFindings: "Faulty AVR",
            workPerformed: "Replaced AVR and tested under load.",
            submittedAt: "2026-12-06T09:55:00.000Z",
          },
        },
      },
    ]);
    mockPrisma.serviceRequest.count.mockResolvedValue(1);

    const res = await request(app)
      .get("/api/requests")
      .set("Authorization", `Bearer ${customerToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].workOrder.assignedTechnician.user.name).toBe("Kamrul Hasan");
    expect(res.body.data[0].workOrder.resolutionSummary).toBe(
      "Replaced AVR and tested under load."
    );
  });

  it("persists explicit zone on POST /api/requests (201)", async () => {
    mockPrisma.customerProfile.findUnique.mockResolvedValue({ id: "cust-prof-1" });
    mockPrisma.serviceRequest.findFirst.mockResolvedValue(null);
    mockPrisma.customerSubscription.findFirst.mockResolvedValue({
      id: "sub-payg",
      plan: { code: "PLAN_A" },
      customIncludedVisits: null,
      visitAllowance: { remainingVisits: 0 },
    });
    mockPrisma.serviceRequest.create.mockResolvedValue({
      id: "sr-zone-1",
      trackingNumber: "SR-3001",
      category: "CCTV and security",
      priority: "HIGH",
      facilityAddress: "Plot 12, Sony Square, Dhaka",
      zone: "Mirpur 1",
    });

    const res = await request(app)
      .post("/api/requests")
      .set("Authorization", `Bearer ${customerToken}`)
      .send({
        category: "CCTV and security",
        problemTitle: "Lobby camera offline",
        problemDescription: "Entrance dome camera lost PoE link.",
        priority: "HIGH",
        facilityAddress: "Plot 12, Sony Square, Dhaka",
        zone: "mirpur-1",
      });

    expect(res.status).toBe(201);
    expect(mockPrisma.serviceRequest.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          zone: "Mirpur 1",
        }),
      })
    );
  });

  it("infers zone from facilityAddress when zone is omitted on POST /api/requests (201)", async () => {
    mockPrisma.customerProfile.findUnique.mockResolvedValue({ id: "cust-prof-1" });
    mockPrisma.serviceRequest.findFirst.mockResolvedValue(null);
    mockPrisma.customerSubscription.findFirst.mockResolvedValue({
      id: "sub-payg",
      plan: { code: "PLAN_A" },
      customIncludedVisits: null,
      visitAllowance: { remainingVisits: 0 },
    });
    mockPrisma.serviceRequest.create.mockResolvedValue({
      id: "sr-zone-2",
      trackingNumber: "SR-3002",
      category: "AC, HVAC, and cooling",
      priority: "MEDIUM",
      facilityAddress: "House 18, Stadium Area, Mirpur 2, Dhaka",
      zone: "Mirpur 2",
    });

    const res = await request(app)
      .post("/api/requests")
      .set("Authorization", `Bearer ${customerToken}`)
      .send({
        category: "AC, HVAC, and cooling",
        problemTitle: "Split AC not cooling",
        problemDescription: "Office floor 2 split AC blowing warm air.",
        priority: "MEDIUM",
        facilityAddress: "House 18, Stadium Area, Mirpur 2, Dhaka",
      });

    expect(res.status).toBe(201);
    expect(mockPrisma.serviceRequest.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          zone: "Mirpur 2",
        }),
      })
    );
  });
});
