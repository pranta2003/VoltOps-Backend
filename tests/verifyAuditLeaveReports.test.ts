import { describe, it, expect, vi, beforeEach } from "vitest";
import request from "supertest";

const { mockPrisma } = vi.hoisted(() => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret-key-for-vitest";

  const shared = {
    user: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
    },
    technicianProfile: {
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    technicianVerification: {
      updateMany: vi.fn(),
    },
    leaveRequest: {
      findFirst: vi.fn(),
      create: vi.fn(),
    },
    workOrderAssignmentHistory: {
      findMany: vi.fn(),
    },
    auditLog: {
      count: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
    },
    notification: {
      findMany: vi.fn(),
      create: vi.fn(),
    },
    staffReport: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
    },
  };

  return {
    mockPrisma: {
      ...shared,
      $transaction: vi.fn(async (cb: (tx: typeof shared) => Promise<unknown>) =>
        cb(shared)
      ),
    },
  };
});

vi.mock("../src/lib/prisma", () => ({
  prisma: mockPrisma,
}));

vi.mock("@prisma/client", async () => {
  const actual =
    await vi.importActual<typeof import("@prisma/client")>("@prisma/client");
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

describe("Final Bugfix Batch: Verify Route, Leave 409, Clean Audit Logs & Admin Reports", () => {
  const adminToken = signToken({
    userId: "u-admin-1",
    email: "admin@voltops.io",
    role: "ADMIN",
  });
  const dispatcherToken = signToken({
    userId: "u-disp-1",
    email: "disp@voltops.io",
    role: "DISPATCHER",
  });
  const techToken = signToken({
    userId: "u-tech-1",
    email: "tech@voltops.io",
    role: "TECHNICIAN",
  });
  const customerToken = signToken({
    userId: "u-cust-1",
    email: "cust@voltops.io",
    role: "CUSTOMER",
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.$transaction.mockImplementation(async (cb: any) => cb(mockPrisma));
    mockPrisma.user.findMany.mockResolvedValue([]);
    mockPrisma.auditLog.create.mockResolvedValue({ id: "aud-new-1" });
    mockPrisma.notification.create.mockResolvedValue({ id: "notif-new-1" });
    mockPrisma.technicianVerification.updateMany.mockResolvedValue({ count: 1 });
  });

  // --------------------------------------------------------------------------
  // 1. PATCH /api/technicians/:id/verify
  // --------------------------------------------------------------------------
  describe("PATCH /api/technicians/:id/verify", () => {
    it("approves a valid non-expired technician credential, emits notification and writes AuditLog (200)", async () => {
      const futureExpiry = new Date(Date.now() + 90 * 86_400_000);
      mockPrisma.technicianProfile.findUnique.mockResolvedValue({
        id: "tp-1",
        userId: "u-tech-1",
        employeeId: "TECH-101",
        licenseExpiryDate: futureExpiry,
        user: {
          id: "u-tech-1",
          name: "Sohel Technician",
          email: "sohel@voltops.io",
          role: "TECHNICIAN",
          isActive: true,
        },
        certifications: [],
      });
      mockPrisma.user.findUnique.mockResolvedValue({
        name: "Ayesha Admin",
        email: "admin@voltops.io",
      });
      mockPrisma.technicianProfile.update.mockResolvedValue({
        id: "tp-1",
        userId: "u-tech-1",
        employeeId: "TECH-101",
        verificationStatus: "VERIFIED",
        verificationNotes: "License verified against ELB registry",
        user: {
          id: "u-tech-1",
          name: "Sohel Technician",
          email: "sohel@voltops.io",
        },
      });

      const res = await request(app)
        .patch("/api/technicians/tp-1/verify")
        .set("Authorization", `Bearer ${adminToken}`)
        .send({
          status: "VERIFIED",
          notes: "License verified against ELB registry",
        });

      expect(res.status).toBe(200);
      expect(res.body.technician.verificationStatus).toBe("VERIFIED");
      expect(mockPrisma.technicianProfile.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "tp-1" },
          data: expect.objectContaining({
            verificationStatus: "VERIFIED",
            verificationNotes: "License verified against ELB registry",
          }),
        })
      );
      expect(mockPrisma.auditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          actorName: "Ayesha Admin",
          action: "TECHNICIAN_VERIFICATION_VERIFIED",
          targetEntity: "Sohel Technician",
          details: expect.stringContaining("Sohel Technician"),
        }),
      });
      expect(mockPrisma.notification.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          userId: "u-tech-1",
          type: "VERIFICATION_STATUS_CHANGED",
        }),
      });
    });

    it("rejects a technician credential using action/auditNote aliases (200)", async () => {
      mockPrisma.technicianProfile.findUnique.mockResolvedValue({
        id: "tp-2",
        userId: "u-tech-2",
        employeeId: "TECH-102",
        licenseExpiryDate: new Date(Date.now() - 10 * 86_400_000),
        user: {
          id: "u-tech-2",
          name: "Karim Technician",
          email: "karim@voltops.io",
          role: "TECHNICIAN",
          isActive: true,
        },
        certifications: [],
      });
      mockPrisma.user.findUnique.mockResolvedValue({
        name: "Ayesha Admin",
        email: "admin@voltops.io",
      });
      mockPrisma.technicianProfile.update.mockResolvedValue({
        id: "tp-2",
        verificationStatus: "REJECTED",
        verificationNotes: "License expired, please upload renewal",
      });

      const res = await request(app)
        .patch("/api/technicians/tp-2/verify")
        .set("Authorization", `Bearer ${adminToken}`)
        .send({
          action: "REJECT",
          auditNote: "License expired, please upload renewal",
        });

      expect(res.status).toBe(200);
      expect(res.body.technician.verificationStatus).toBe("REJECTED");
      expect(mockPrisma.auditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          action: "TECHNICIAN_VERIFICATION_REJECTED",
          targetEntity: "Karim Technician",
        }),
      });
      expect(mockPrisma.notification.create).toHaveBeenCalledTimes(1);
    });

    it("blocks approving an expired credential with 400 { error, message }", async () => {
      mockPrisma.technicianProfile.findUnique.mockResolvedValue({
        id: "tp-exp",
        userId: "u-tech-3",
        employeeId: "TECH-103",
        licenseExpiryDate: new Date("2024-01-15T00:00:00.000Z"),
        user: {
          id: "u-tech-3",
          name: "Expired Tech",
          email: "exp@voltops.io",
          role: "TECHNICIAN",
          isActive: true,
        },
        certifications: [],
      });

      const res = await request(app)
        .patch("/api/technicians/tp-exp/verify")
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ status: "VERIFIED", notes: "Try approve" });

      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/expired/i);
      expect(res.body.message).toMatch(/expired/i);
      expect(mockPrisma.technicianProfile.update).not.toHaveBeenCalled();
      expect(mockPrisma.auditLog.create).not.toHaveBeenCalled();
    });

    it("returns 403 for non-ADMIN callers (DISPATCHER, TECHNICIAN, CUSTOMER)", async () => {
      for (const token of [dispatcherToken, techToken, customerToken]) {
        const res = await request(app)
          .patch("/api/technicians/tp-1/verify")
          .set("Authorization", `Bearer ${token}`)
          .send({ status: "VERIFIED" });

        expect(res.status).toBe(403);
      }
    });
  });

  // --------------------------------------------------------------------------
  // 2. Leave Request 409 Clarity & Date Parsing
  // --------------------------------------------------------------------------
  describe("Leave Request 409 Clarity (POST /api/leaves & /api/leave-requests)", () => {
    it("returns 409 naming conflicting status and date range when APPROVED overlap exists", async () => {
      mockPrisma.technicianProfile.findUnique.mockResolvedValue({
        id: "tp-1",
        user: { name: "Sohel Technician" },
      });
      mockPrisma.leaveRequest.findFirst.mockResolvedValue({
        id: "lr-approved-1",
        status: "APPROVED",
        startDate: new Date("2026-11-25T00:00:00.000Z"),
        endDate: new Date("2026-11-27T00:00:00.000Z"),
      });

      const res = await request(app)
        .post("/api/leaves")
        .set("Authorization", `Bearer ${techToken}`)
        .send({
          leaveType: "ANNUAL",
          startDate: "2026-11-26",
          endDate: "2026-11-28",
          reason: "Family visit",
        });

      expect(res.status).toBe(409);
      expect(res.body.message).toBe(
        "You already have an approved leave overlapping 2026-11-25 to 2026-11-27."
      );
      expect(res.body.error).toBe(res.body.message);
      expect(mockPrisma.leaveRequest.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            status: { in: ["PENDING", "APPROVED"] },
            startDate: { lte: new Date("2026-11-28T23:59:59.999Z") },
            endDate: { gte: new Date("2026-11-26T00:00:00.000Z") },
          }),
        })
      );
    });

    it("excludes REJECTED/CANCELLED leaves from overlap and parses YYYY-MM-DD cleanly without off-by-one shift", async () => {
      mockPrisma.technicianProfile.findUnique.mockResolvedValue({
        id: "tp-1",
        user: { name: "Sohel Technician" },
      });
      mockPrisma.leaveRequest.findFirst.mockResolvedValue(null);
      mockPrisma.leaveRequest.create.mockImplementation(async ({ data }: any) => ({
        id: "lr-new-1",
        ...data,
      }));

      const res = await request(app)
        .post("/api/leave-requests")
        .set("Authorization", `Bearer ${techToken}`)
        .send({
          leaveType: "ANNUAL",
          startDate: "2026-11-25",
          endDate: "2026-11-27",
          reason: "Re-applying after rejected request",
        });

      expect(res.status).toBe(201);
      expect(res.body.leaveRequest.startDate).toBe("2026-11-25T00:00:00.000Z");
      expect(res.body.leaveRequest.endDate).toBe("2026-11-27T00:00:00.000Z");
      expect(mockPrisma.leaveRequest.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            status: { in: ["PENDING", "APPROVED"] },
          }),
        })
      );
    });
  });

  // --------------------------------------------------------------------------
  // 3. Clean Audit Log Endpoints & RBAC
  // --------------------------------------------------------------------------
  describe("Clean Audit Logs (/api/dispatcher/events, /api/dispatcher/audit, /api/admin/audit, /api/audit)", () => {
    it("suppresses MESSAGE_RECEIVED and duplicate notification spam, deduplicates same-second events, and populates clean fields", async () => {
      const ts = new Date("2026-12-22T12:00:00.000Z");

      mockPrisma.workOrderAssignmentHistory.findMany.mockResolvedValue([
        {
          id: "assign-1",
          workOrderId: "wo-1",
          technicianId: "tp-1",
          assignedByDispatcherId: "u-disp-1",
          action: "ASSIGNED",
          matchScoreSnapshot: 92,
          createdAt: ts,
          workOrder: { id: "wo-1", orderNumber: "WO-129530-170" },
          technician: {
            id: "tp-1",
            employeeId: "TECH-101",
            user: { name: "Sohel Technician" },
          },
        },
      ]);

      mockPrisma.auditLog.findMany.mockResolvedValue([
        {
          id: "aud-leave-1",
          actorId: "u-disp-1",
          actorName: "Tania Dispatcher",
          actorRole: "DISPATCHER",
          category: "ACCOUNT",
          action: "LEAVE_REQUEST_APPROVED",
          targetEntity: "Sohel Technician",
          targetId: "lr-1",
          severity: "INFO",
          details: "Tania Dispatcher approved leave request for Sohel Technician",
          timestamp: ts,
          createdAt: ts,
        },
        {
          id: "aud-sys-1",
          actorId: "SYSTEM",
          actorName: "",
          actorRole: "SYSTEM",
          category: "DISPATCH",
          action: "SLA_CHECK",
          targetEntity: "",
          targetId: null,
          severity: "INFO",
          details: "",
          timestamp: new Date("2026-12-22T11:55:00.000Z"),
          createdAt: new Date("2026-12-22T11:55:00.000Z"),
        },
      ]);

      // Simulate notification table returning MESSAGE_RECEIVED + duplicates that shouldn't leak
      // (When Prisma `where.type.notIn` isn't executed by mock, controller filters too!)
      mockPrisma.notification.findMany.mockResolvedValue([
        {
          id: "notif-msg-1",
          type: "MESSAGE_RECEIVED",
          title: "New message",
          message: "Private chat message",
          createdAt: ts,
        },
        {
          id: "notif-leave-1",
          type: "LEAVE_APPROVED",
          title: "Leave Request Approved",
          message: "Your leave was approved",
          createdAt: ts,
        },
        {
          id: "notif-assign-1",
          type: "WORK_ORDER_ASSIGNED",
          title: "New Work Order WO-129530-170 Assigned",
          message: "Assigned",
          createdAt: ts,
        },
        {
          id: "notif-assign-2",
          type: "TECHNICIAN_ASSIGNED",
          title: "Technician Assigned",
          message: "Sohel assigned",
          createdAt: ts,
        },
      ]);

      mockPrisma.user.findMany.mockResolvedValue([
        { id: "u-disp-1", name: "Tania Dispatcher" },
      ]);

      const res = await request(app)
        .get("/api/dispatcher/audit")
        .set("Authorization", `Bearer ${dispatcherToken}`);

      expect(res.status).toBe(200);
      const events = res.body.data;
      expect(Array.isArray(events)).toBe(true);
      expect(events.some((e: any) => e.action === "MESSAGE_RECEIVED")).toBe(false);
      expect(events.some((e: any) => String(e.id).startsWith("notification_"))).toBe(
        false
      );
      expect(events.length).toBe(3);

      for (const ev of events) {
        expect(ev.id).toBeTruthy();
        expect(ev.action).toBeTruthy();
        expect(typeof ev.actorName).toBe("string");
        expect(ev.actorName.trim().length).toBeGreaterThan(0);
        expect(ev.actorRole).toBeTruthy();
        expect(ev.targetLabel === null || (typeof ev.targetLabel === "string" && ev.targetLabel.length > 0)).toBe(true);
        expect(typeof ev.summary).toBe("string");
        expect(ev.summary.trim().length).toBeGreaterThan(0);
        expect(ev.severity).toBeTruthy();
        expect(ev.createdAt).toBeTruthy();
      }

      const sysEntry = events.find((e: any) => e.action === "SLA_CHECK");
      expect(sysEntry.actorName).toBe("System");
      expect(sysEntry.targetLabel).toBeNull();
    });

    it("enforces RBAC across /api/audit, /api/admin/audit, and /api/dispatcher/audit", async () => {
      mockPrisma.auditLog.count.mockResolvedValue(0);
      mockPrisma.auditLog.findMany.mockResolvedValue([]);
      mockPrisma.workOrderAssignmentHistory.findMany.mockResolvedValue([]);
      mockPrisma.notification.findMany.mockResolvedValue([]);

      expect(
        (
          await request(app)
            .get("/api/admin/audit")
            .set("Authorization", `Bearer ${dispatcherToken}`)
        ).status
      ).toBe(403);

      expect(
        (
          await request(app)
            .get("/api/audit")
            .set("Authorization", `Bearer ${techToken}`)
        ).status
      ).toBe(403);

      expect(
        (
          await request(app)
            .get("/api/audit")
            .set("Authorization", `Bearer ${customerToken}`)
        ).status
      ).toBe(403);

      expect(
        (
          await request(app)
            .get("/api/audit")
            .set("Authorization", `Bearer ${dispatcherToken}`)
        ).status
      ).toBe(200);

      expect(
        (
          await request(app)
            .get("/api/audit")
            .set("Authorization", `Bearer ${adminToken}`)
        ).status
      ).toBe(200);
    });
  });

  // --------------------------------------------------------------------------
  // 4. Admin Reports: Resolve, Dismiss, Deactivate (Technician & Customer)
  // --------------------------------------------------------------------------
  describe("Admin Reports Actions (PATCH /api/reports/:id/action)", () => {
    it("resolves a report, writes AuditLog, notifies reporter, and blocks duplicate action (409)", async () => {
      mockPrisma.staffReport.findUnique.mockResolvedValueOnce({
        id: "rep-1",
        reporterId: "u-cust-1",
        reporterRole: "CUSTOMER",
        targetUserId: "u-disp-1",
        targetName: "Rafiq Dispatcher",
        targetRole: "DISPATCHER",
        category: "DELAY",
        status: "OPEN",
      });
      mockPrisma.user.findUnique.mockResolvedValue({
        name: "Ayesha Admin",
        email: "admin@voltops.io",
      });
      mockPrisma.staffReport.update.mockResolvedValue({
        id: "rep-1",
        status: "RESOLVED",
        adminAction: "Reviewed SLA delay",
      });

      const res = await request(app)
        .patch("/api/reports/rep-1/action")
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ status: "RESOLVED", adminAction: "Reviewed SLA delay" });

      expect(res.status).toBe(200);
      expect(res.body.report.status).toBe("RESOLVED");
      expect(mockPrisma.auditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          action: "STAFF_REPORT_RESOLVED",
          targetEntity: "Rafiq Dispatcher",
        }),
      });
      expect(mockPrisma.notification.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          userId: "u-cust-1",
          type: "REPORT_RESPONSE",
        }),
      });

      // Second attempt on already-resolved report returns 409
      mockPrisma.staffReport.findUnique.mockResolvedValueOnce({
        id: "rep-1",
        status: "RESOLVED",
      });
      const dupRes = await request(app)
        .patch("/api/reports/rep-1/action")
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ status: "DISMISSED" });

      expect(dupRes.status).toBe(409);
      expect(dupRes.body.message).toMatch(/already resolved/i);
    });

    it("dismisses a report cleanly and writes AuditLog", async () => {
      mockPrisma.staffReport.findUnique.mockResolvedValue({
        id: "rep-2",
        reporterId: "u-tech-1",
        reporterRole: "TECHNICIAN",
        targetUserId: "u-disp-1",
        targetName: "Rafiq Dispatcher",
        targetRole: "DISPATCHER",
        category: "CONDUCT",
        status: "OPEN",
      });
      mockPrisma.user.findUnique.mockResolvedValue({
        name: "Ayesha Admin",
        email: "admin@voltops.io",
      });
      mockPrisma.staffReport.update.mockResolvedValue({
        id: "rep-2",
        status: "DISMISSED",
        adminAction: "Insufficient evidence",
      });

      const res = await request(app)
        .patch("/api/reports/rep-2/action")
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ status: "DISMISSED", adminAction: "Insufficient evidence" });

      expect(res.status).toBe(200);
      expect(res.body.report.status).toBe("DISMISSED");
      expect(mockPrisma.auditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          action: "STAFF_REPORT_DISMISSED",
        }),
      });
    });

    it("deactivates reported TECHNICIAN and CUSTOMER targets and logs AuditLog", async () => {
      // Technician target
      mockPrisma.staffReport.findUnique.mockResolvedValueOnce({
        id: "rep-tech",
        reporterId: "u-disp-1",
        reporterRole: "DISPATCHER",
        targetUserId: "u-tech-9",
        targetName: "Bad Technician",
        targetRole: "TECHNICIAN",
        category: "SAFETY",
        status: "OPEN",
      });
      mockPrisma.user.findUnique.mockResolvedValue({
        name: "Ayesha Admin",
        email: "admin@voltops.io",
      });
      mockPrisma.user.update.mockResolvedValue({ id: "u-tech-9", isActive: false });
      mockPrisma.staffReport.update.mockResolvedValue({
        id: "rep-tech",
        status: "RESOLVED",
      });

      const techRes = await request(app)
        .patch("/api/reports/rep-tech/action")
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ status: "RESOLVED", deactivateTarget: true });

      expect(techRes.status).toBe(200);
      expect(mockPrisma.user.update).toHaveBeenCalledWith({
        where: { id: "u-tech-9" },
        data: { isActive: false },
      });
      expect(mockPrisma.auditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          action: "STAFF_REPORT_RESOLVED_AND_DEACTIVATED",
          targetEntity: "Bad Technician",
        }),
      });

      // Customer target (even if targetUserId was null on report, resolves by name + role)
      mockPrisma.staffReport.findUnique.mockResolvedValueOnce({
        id: "rep-cust",
        reporterId: "u-disp-1",
        reporterRole: "DISPATCHER",
        targetUserId: null,
        targetName: "Abusive Customer",
        targetRole: "CUSTOMER",
        category: "CONDUCT",
        status: "OPEN",
      });
      mockPrisma.user.findFirst.mockResolvedValueOnce({ id: "u-cust-9" });
      mockPrisma.user.update.mockResolvedValue({ id: "u-cust-9", isActive: false });
      mockPrisma.staffReport.update.mockResolvedValue({
        id: "rep-cust",
        status: "RESOLVED",
      });

      const custRes = await request(app)
        .patch("/api/reports/rep-cust/action")
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ status: "RESOLVED", deactivateTarget: true });

      expect(custRes.status).toBe(200);
      expect(mockPrisma.user.update).toHaveBeenCalledWith({
        where: { id: "u-cust-9" },
        data: { isActive: false },
      });
    });
  });
});
