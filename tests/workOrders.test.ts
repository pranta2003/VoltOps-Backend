import { describe, it, expect, vi, beforeEach } from "vitest";
import request from "supertest";

const mockPrisma = vi.hoisted(() => {
  process.env.JWT_SECRET = "test-secret-key-for-vitest";
  const tx = {
    serviceRequest: {
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    customerSubscription: {
      findFirst: vi.fn(),
    },
    visitAllowance: {
      update: vi.fn(),
    },
    visitUsageLedger: {
      findUnique: vi.fn(),
      create: vi.fn(),
    },
    workOrder: {
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    technicianProfile: {
      findUnique: vi.fn(),
    },
    workOrderAssignmentHistory: {
      create: vi.fn(),
    },
    notification: {
      create: vi.fn(),
    },
  };

  return {
    ...tx,
    customerProfile: {
      findUnique: vi.fn(),
    },
    workCompletionReport: {
      create: vi.fn(),
    },
    $transaction: vi.fn(async (cb: (client: typeof tx) => unknown) => cb(tx)),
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

describe("Track B — Work Orders, State Machine & Sign-Off API", () => {
  const dispatcherToken = signToken({
    userId: "user-disp-1",
    email: "disp1@test.com",
    role: "DISPATCHER",
  });

  const techToken = signToken({
    userId: "user-tech-1",
    email: "tech1@test.com",
    role: "TECHNICIAN",
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("atomically converts a ServiceRequest into a WorkOrder with SLA deadline and ledger entry (201)", async () => {
    mockPrisma.serviceRequest.findUnique.mockResolvedValue({
      id: "sr-1",
      trackingNumber: "SR-1001",
      customerId: "cust-1",
      category: "Electrical and power systems",
      priority: "HIGH",
      status: "NEW",
      workOrder: null,
    });
    mockPrisma.customerSubscription.findFirst.mockResolvedValue({
      id: "sub-1",
      plan: { code: "PLAN_C", arrivalSlaMinutes: 40 },
      customIncludedVisits: null,
      customArrivalSlaMinutes: null,
      visitAllowance: { id: "va-1", remainingVisits: 8 },
    });
    mockPrisma.visitAllowance.update.mockResolvedValue({ id: "va-1", remainingVisits: 7 });
    mockPrisma.visitUsageLedger.findUnique.mockResolvedValue(null);
    mockPrisma.workOrder.create.mockResolvedValue({
      id: "wo-1",
      orderNumber: "WO-2001",
      serviceRequestId: "sr-1",
      status: "UNASSIGNED",
      planCodeSnapshot: "PLAN_C",
      slaDeadline: new Date("2026-12-04T10:40:00.000Z"),
    });
    mockPrisma.visitUsageLedger.create.mockResolvedValue({ id: "led-1" });
    mockPrisma.serviceRequest.update.mockResolvedValue({ id: "sr-1", status: "CONVERTED" });

    const res = await request(app)
      .post("/api/work-orders")
      .set("Authorization", `Bearer ${dispatcherToken}`)
      .send({ serviceRequestId: "sr-1" });

    expect(res.status).toBe(201);
    expect(res.body.workOrder.id).toBe("wo-1");
    expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
    expect(mockPrisma.visitAllowance.update).toHaveBeenCalledWith({
      where: { id: "va-1" },
      data: {
        consumedVisits: { increment: 1 },
        remainingVisits: { decrement: 1 },
      },
    });
    expect(mockPrisma.visitUsageLedger.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          delta: -1,
          reason: "WORK_ORDER_CONVERSION",
        }),
      })
    );
    expect(mockPrisma.serviceRequest.update).toHaveBeenCalledWith({
      where: { id: "sr-1" },
      data: { status: "CONVERTED" },
    });
  });

  it("converts a PLAN_A (Pay-As-You-Go) ServiceRequest without visit exhaustion block (201)", async () => {
    mockPrisma.serviceRequest.findUnique.mockResolvedValue({
      id: "sr-payg",
      trackingNumber: "SR-1099",
      customerId: "cust-payg",
      category: "Electrical and power systems",
      priority: "MEDIUM",
      status: "NEW",
      workOrder: null,
    });
    mockPrisma.customerSubscription.findFirst.mockResolvedValue({
      id: "sub-payg",
      plan: { code: "PLAN_A", arrivalSlaMinutes: null },
      customIncludedVisits: null,
      customArrivalSlaMinutes: null,
      visitAllowance: { id: "va-payg", remainingVisits: 0 },
    });
    mockPrisma.visitAllowance.update.mockResolvedValue({ id: "va-payg", consumedVisits: 1, remainingVisits: 0 });
    mockPrisma.visitUsageLedger.findUnique.mockResolvedValue(null);
    mockPrisma.workOrder.create.mockResolvedValue({
      id: "wo-payg",
      orderNumber: "WO-2099",
      serviceRequestId: "sr-payg",
      status: "UNASSIGNED",
      planCodeSnapshot: "PLAN_A",
      slaDeadline: null,
    });
    mockPrisma.visitUsageLedger.create.mockResolvedValue({ id: "led-payg" });
    mockPrisma.serviceRequest.update.mockResolvedValue({ id: "sr-payg", status: "CONVERTED" });

    const res = await request(app)
      .post("/api/work-orders")
      .set("Authorization", `Bearer ${dispatcherToken}`)
      .send({ serviceRequestId: "sr-payg" });

    expect(res.status).toBe(201);
    expect(res.body.workOrder.planCodeSnapshot).toBe("PLAN_A");
    expect(mockPrisma.visitAllowance.update).toHaveBeenCalledWith({
      where: { id: "va-payg" },
      data: {
        consumedVisits: { increment: 1 },
      },
    });
  });

  it("blocks invalid state transition UNASSIGNED -> ON_SITE with 400", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue({
      id: "wo-1",
      status: "UNASSIGNED",
      assignedTechnicianId: null,
      customer: { userId: "user-cust-1" },
    });

    const res = await request(app)
      .patch("/api/work-orders/wo-1/status")
      .set("Authorization", `Bearer ${dispatcherToken}`)
      .send({ status: "ON_SITE" });

    expect(res.status).toBe(400);
    expect(res.body.error).toContain("Invalid work order status transition");
  });

  it("enforces technician ownership on status updates (403)", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue({
      id: "wo-1",
      status: "ASSIGNED",
      assignedTechnicianId: "other-tech-prof",
      customer: { userId: "user-cust-1" },
    });
    mockPrisma.technicianProfile.findUnique.mockResolvedValue({
      id: "my-tech-prof",
    });

    const res = await request(app)
      .patch("/api/work-orders/wo-1/status")
      .set("Authorization", `Bearer ${techToken}`)
      .send({ status: "TRAVELLING" });

    expect(res.status).toBe(403);
    expect(res.body.error).toContain("not assigned to you");
  });

  it("allows dispatcher sign-off when completion report exists and marks COMPLETED (200)", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue({
      id: "wo-1",
      orderNumber: "WO-2001",
      serviceRequestId: "sr-1",
      status: "WORK_COMPLETED_AWAITING_CONFIRMATION",
      completionReport: { id: "cr-1" },
      customer: { userId: "user-cust-1" },
    });
    mockPrisma.workOrder.update.mockResolvedValue({
      id: "wo-1",
      orderNumber: "WO-2001",
      status: "COMPLETED",
      dispatcherSignedOff: true,
    });
    mockPrisma.serviceRequest.update.mockResolvedValue({
      id: "sr-1",
      status: "RESOLVED",
    });
    mockPrisma.notification.create.mockResolvedValue({ id: "notif-1" });

    const res = await request(app)
      .post("/api/work-orders/wo-1/sign-off")
      .set("Authorization", `Bearer ${dispatcherToken}`);

    expect(res.status).toBe(200);
    expect(res.body.workOrder.status).toBe("COMPLETED");
    expect(res.body.workOrder.dispatcherSignedOff).toBe(true);
    expect(mockPrisma.serviceRequest.update).toHaveBeenCalledWith({
      where: { id: "sr-1" },
      data: { status: "RESOLVED" },
    });
    expect(mockPrisma.notification.create).toHaveBeenCalledTimes(1);
  });

  it("syncs linked ServiceRequest status when WorkOrder is cancelled (200)", async () => {
    mockPrisma.workOrder.findUnique.mockResolvedValue({
      id: "wo-1",
      orderNumber: "WO-2001",
      serviceRequestId: "sr-1",
      status: "ASSIGNED",
      assignedTechnicianId: "tech-1",
      slaDeadline: null,
      customer: { userId: "user-cust-1" },
    });
    mockPrisma.workOrder.update.mockResolvedValue({
      id: "wo-1",
      orderNumber: "WO-2001",
      status: "CANCELLED",
      slaMet: null,
    });
    mockPrisma.serviceRequest.update.mockResolvedValue({
      id: "sr-1",
      status: "CANCELLED",
    });

    const res = await request(app)
      .patch("/api/work-orders/wo-1/status")
      .set("Authorization", `Bearer ${dispatcherToken}`)
      .send({ status: "CANCELLED", cancellationReason: "Customer rescheduled" });

    expect(res.status).toBe(200);
    expect(mockPrisma.serviceRequest.update).toHaveBeenCalledWith({
      where: { id: "sr-1" },
      data: { status: "CANCELLED" },
    });
  });
});
