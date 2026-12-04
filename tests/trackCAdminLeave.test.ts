import { describe, it, expect, vi, beforeEach } from "vitest";
import request from "supertest";

const mockPrisma = vi.hoisted(() => {
  process.env.JWT_SECRET = "test-secret-key-for-vitest";

  const tx = {
    user: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    technicianProfile: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      update: vi.fn(),
    },
    leaveRequest: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    technicianVerification: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      update: vi.fn(),
    },
    workOrder: {
      count: vi.fn(),
      findMany: vi.fn(),
    },
    serviceRequest: {
      count: vi.fn(),
      findMany: vi.fn(),
    },
    workOrderAssignmentHistory: {
      findMany: vi.fn(),
    },
    notification: {
      findMany: vi.fn(),
    },
    auditLog: {
      create: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
    },
  };

  return {
    ...tx,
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

function makeToken(role: string, userId = "user_1", email = "user@voltops.io") {
  return signToken({ userId, role, email });
}

describe("Google Auth, Dispatcher Dashboard, Leave & Admin Governance", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // --------------------------------------------------------------------------
  // 1. POST /api/auth/google
  // --------------------------------------------------------------------------
  describe("POST /api/auth/google", () => {
    it("returns 400 when both idToken and credential are missing", async () => {
      const res = await request(app).post("/api/auth/google").send({});
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/idToken or credential/i);
    });

    it("returns 401 when token is malformed / invalid", async () => {
      const res = await request(app)
        .post("/api/auth/google")
        .send({ idToken: "not-a-valid-jwt" });
      expect(res.status).toBe(401);
      expect(res.body.error).toMatch(/invalid/i);
    });
  });

  // --------------------------------------------------------------------------
  // 2. GET /api/dispatcher/metrics
  // --------------------------------------------------------------------------
  describe("GET /api/dispatcher/metrics", () => {
    it("returns 200 with live counts for DISPATCHER", async () => {
      mockPrisma.workOrder.count
        .mockResolvedValueOnce(12) // activeWorkOrders
        .mockResolvedValueOnce(3) // unassignedWorkOrders
        .mockResolvedValueOnce(10) // slaEvaluatedCount
        .mockResolvedValueOnce(9); // slaMetCount
      mockPrisma.serviceRequest.count.mockResolvedValueOnce(5);
      mockPrisma.technicianProfile.count.mockResolvedValueOnce(4);

      const token = makeToken("DISPATCHER", "disp_1", "disp@voltops.io");
      const res = await request(app)
        .get("/api/dispatcher/metrics")
        .set("Authorization", `Bearer ${token}`);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        activeWorkOrders: 12,
        unassignedWorkOrders: 3,
        pendingRequests: 5,
        availableTechnicians: 4,
        slaComplianceRate: 90,
      });
    });

    it("returns 403 for CUSTOMER", async () => {
      const token = makeToken("CUSTOMER", "cust_1", "cust@voltops.io");
      const res = await request(app)
        .get("/api/dispatcher/metrics")
        .set("Authorization", `Bearer ${token}`);

      expect(res.status).toBe(403);
    });
  });

  // --------------------------------------------------------------------------
  // 3. Leave Management
  // --------------------------------------------------------------------------
  describe("Leave Management", () => {
    it("returns 400 when endDate is before startDate", async () => {
      const token = makeToken("TECHNICIAN", "tech_user_1", "tech@voltops.io");
      const res = await request(app)
        .post("/api/leave-requests")
        .set("Authorization", `Bearer ${token}`)
        .send({
          startDate: "2026-12-10T00:00:00.000Z",
          endDate: "2026-12-08T00:00:00.000Z",
          reason: "Family event",
        });

      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/endDate/i);
    });

    it("returns 409 when overlapping PENDING/APPROVED leave exists", async () => {
      mockPrisma.technicianProfile.findUnique.mockResolvedValueOnce({ id: "tech_prof_1" });
      mockPrisma.leaveRequest.findFirst.mockResolvedValueOnce({ id: "leave_existing" });

      const token = makeToken("TECHNICIAN", "tech_user_1", "tech@voltops.io");
      const res = await request(app)
        .post("/api/leave-requests")
        .set("Authorization", `Bearer ${token}`)
        .send({
          startDate: "2026-12-10T00:00:00.000Z",
          endDate: "2026-12-12T00:00:00.000Z",
          reason: "Medical leave",
        });

      expect(res.status).toBe(409);
      expect(res.body.error).toMatch(/overlapping/i);
    });

    it("updates technician status to ON_LEAVE and writes AuditLog when approved leave covers today", async () => {
      const yesterday = new Date(Date.now() - 86400_000);
      const tomorrow = new Date(Date.now() + 86400_000);

      mockPrisma.leaveRequest.findUnique.mockResolvedValueOnce({
        id: "leave_1",
        technicianId: "tech_prof_1",
        startDate: yesterday,
        endDate: tomorrow,
        status: "PENDING",
      });
      mockPrisma.leaveRequest.update.mockResolvedValueOnce({
        id: "leave_1",
        technicianId: "tech_prof_1",
        status: "APPROVED",
      });
      mockPrisma.technicianProfile.update.mockResolvedValueOnce({
        id: "tech_prof_1",
        status: "ON_LEAVE",
      });
      mockPrisma.user.findUnique.mockResolvedValueOnce({ name: "Admin User" });
      mockPrisma.auditLog.create.mockResolvedValueOnce({ id: "audit_1" });

      const token = makeToken("ADMIN", "admin_1", "admin@voltops.io");
      const res = await request(app)
        .patch("/api/leave-requests/leave_1/review")
        .set("Authorization", `Bearer ${token}`)
        .send({ status: "APPROVED", reviewNotes: "Approved for medical leave" });

      expect(res.status).toBe(200);
      expect(res.body.leaveRequest.status).toBe("APPROVED");
      expect(mockPrisma.technicianProfile.update).toHaveBeenCalledWith({
        where: { id: "tech_prof_1" },
        data: { status: "ON_LEAVE" },
      });
      expect(mockPrisma.auditLog.create).toHaveBeenCalledTimes(1);
    });
  });

  // --------------------------------------------------------------------------
  // 4. Admin Governance & RBAC
  // --------------------------------------------------------------------------
  describe("Admin Governance", () => {
    it("blocks admin self-demotion with 400", async () => {
      const token = makeToken("ADMIN", "admin_1", "admin@voltops.io");
      const res = await request(app)
        .patch("/api/admin/users/admin_1/role")
        .set("Authorization", `Bearer ${token}`)
        .send({ role: "DISPATCHER" });

      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/demote/i);
    });

    it("blocks admin self-deactivation with 400", async () => {
      const token = makeToken("ADMIN", "admin_1", "admin@voltops.io");
      const res = await request(app)
        .patch("/api/admin/users/admin_1/role")
        .set("Authorization", `Bearer ${token}`)
        .send({ isActive: false });

      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/deactivate/i);
    });

    it("returns 403 for non-ADMIN on /api/admin/users", async () => {
      const token = makeToken("DISPATCHER", "disp_1", "disp@voltops.io");
      const res = await request(app)
        .get("/api/admin/users")
        .set("Authorization", `Bearer ${token}`);

      expect(res.status).toBe(403);
    });
  });
});
