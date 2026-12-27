import { describe, it, expect, vi, beforeEach } from "vitest";
import request from "supertest";
import https from "https";
import { EventEmitter } from "events";

const mockPrisma = vi.hoisted(() => {
  process.env.JWT_SECRET = "test-secret-key-for-vitest";
  const shared = {
    user: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    technicianProfile: {
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    customerProfile: {
      findUnique: vi.fn(),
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
      updateMany: vi.fn(),
    },
    serviceRequest: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      findUnique: vi.fn(),
      count: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    workOrder: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      update: vi.fn(),
    },
    workOrderAssignmentHistory: {
      create: vi.fn(),
    },
    workCompletionReport: {
      create: vi.fn(),
    },
    notification: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    auditLog: {
      findFirst: vi.fn(),
      create: vi.fn(),
    },
  };

  return {
    ...shared,
    $transaction: vi.fn(async (cb: (tx: typeof shared) => Promise<unknown>) =>
      cb(shared)
    ),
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
import { createNotificationIfNotSelf } from "../src/services/notificationService";

const app = createApp();

describe("Pre-Defense Batch Fixes", () => {
  const dispatcherToken = signToken({
    userId: "disp-user-1",
    email: "disp@voltops.io",
    role: "DISPATCHER",
  });
  const customerToken = signToken({
    userId: "cust-user-1",
    email: "cust@voltops.io",
    role: "CUSTOMER",
  });
  const techToken = signToken({
    userId: "tech-user-1",
    email: "tech@voltops.io",
    role: "TECHNICIAN",
  });
  const adminToken = signToken({
    userId: "admin-user-1",
    email: "admin@voltops.io",
    role: "ADMIN",
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.user.findMany.mockResolvedValue([]);
    mockPrisma.auditLog.findFirst.mockResolvedValue(null);
    mockPrisma.auditLog.create.mockResolvedValue({ id: "audit-1" });
    mockPrisma.notification.create.mockResolvedValue({ id: "notif-1" });
  });

  // --------------------------------------------------------------------------
  // 1. Add Technician Normalization & Error Format
  // --------------------------------------------------------------------------
  describe("Add Technician (POST /api/technicians)", () => {
    it("accepts UI payload with fullName, zone, availabilityStatus='Available', and date string", async () => {
      mockPrisma.user.findUnique.mockResolvedValue(null);
      mockPrisma.user.create.mockResolvedValue({
        id: "u-raa",
        name: "raa",
        email: "raa@gmail.com",
        role: "TECHNICIAN",
        isActive: true,
      });
      mockPrisma.technicianProfile.create.mockResolvedValue({
        id: "tp-raa",
        userId: "u-raa",
        employeeId: "TECH-999999",
        branch: "EPZ Industrial Core",
        department: "Facility maintenance",
        status: "AVAILABLE",
      });

      const res = await request(app)
        .post("/api/technicians")
        .set("Authorization", `Bearer ${dispatcherToken}`)
        .send({
          fullName: "raa",
          email: "raa@gmail.com",
          phone: "01793725875",
          zone: "EPZ Industrial Core",
          primaryTrade: "Facility maintenance",
          availabilityStatus: "Available",
          certificationName: "MIT",
          certificationTier: "Certified",
          licenseExpiryDate: "2027-10-20",
          skills: ["special"],
        });

      expect(res.status).toBe(201);
      expect(mockPrisma.technicianProfile.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            branch: "EPZ Industrial Core",
            department: "Facility maintenance",
            status: "AVAILABLE",
            licenseNumber: "MIT",
            issuingAuthority: "Certified",
          }),
        })
      );
    });

    it("returns 400 with field-level { message, errors } on invalid payload", async () => {
      const res = await request(app)
        .post("/api/technicians")
        .set("Authorization", `Bearer ${dispatcherToken}`)
        .send({
          fullName: "r",
          email: "not-an-email",
          primaryTrade: "",
          availabilityStatus: "InvalidStatus",
        });

      expect(res.status).toBe(400);
      expect(typeof res.body.message).toBe("string");
      expect(res.body.errors).toBeDefined();
      expect(res.body.errors.name).toBeDefined();
      expect(res.body.errors.email).toBeDefined();
    });

    it("returns clear human-readable 409 message on duplicate email", async () => {
      mockPrisma.user.findUnique.mockResolvedValue({
        id: "existing-user",
        email: "raa@gmail.com",
      });

      const res = await request(app)
        .post("/api/technicians")
        .set("Authorization", `Bearer ${dispatcherToken}`)
        .send({
          fullName: "raa",
          email: "raa@gmail.com",
          phone: "01793725875",
          zone: "EPZ Industrial Core",
          primaryTrade: "Facility maintenance",
          availabilityStatus: "Available",
        });

      expect(res.status).toBe(409);
      expect(res.body.message).toMatch(/already registered/i);
    });
  });

  // --------------------------------------------------------------------------
  // 2. Optional preferredTimeWindow on Customer Service Request
  // --------------------------------------------------------------------------
  describe("POST /api/requests optional preferredTimeWindow", () => {
    it.each([
      { label: "omitted", extra: {} },
      { label: "null", extra: { preferredTimeWindow: null } },
      { label: "empty string", extra: { preferredTimeWindow: "" } },
      { label: "valid string", extra: { preferredTimeWindow: "Morning 9am-12pm" } },
    ])("accepts service request when preferredTimeWindow is $label", async ({ extra }) => {
      mockPrisma.customerProfile.findUnique.mockResolvedValue({ id: "cust-1" });
      mockPrisma.customerSubscription.findFirst.mockResolvedValue({
        id: "sub-1",
        plan: { code: "PLAN_A" },
        customIncludedVisits: null,
        visitAllowance: { remainingVisits: 10 },
      });
      mockPrisma.serviceRequest.create.mockResolvedValue({
        id: "sr-new",
        trackingNumber: "SR-101",
        category: "Facility maintenance",
        priority: "MEDIUM",
        facilityAddress: "Plot 10, Savar EPZ",
      });

      const res = await request(app)
        .post("/api/requests")
        .set("Authorization", `Bearer ${customerToken}`)
        .send({
          category: "Facility maintenance",
          problemTitle: "Lighting panel check",
          problemDescription: "Main breaker panel flickers periodically.",
          priority: "MEDIUM",
          facilityAddress: "Plot 10, Savar EPZ",
          ...extra,
        });

      expect(res.status).toBe(201);
      expect(res.body.serviceRequest.trackingNumber).toBe("SR-101");
    });
  });

  // --------------------------------------------------------------------------
  // 3. SSLCommerz Amount, ipn_url & Idempotent Card/Mobile Banking Callbacks
  // --------------------------------------------------------------------------
  describe("SSLCommerz Sandbox & Idempotency", () => {
    it.each([
      { plan: "PLAN_B", expectedTotal: "3675.00" },
      { plan: "PLAN_C", expectedTotal: "8400.00" },
    ])(
      "sends $expectedTotal BDT (+5% VAT), currency=BDT, and ipn_url for $plan",
      async ({ plan, expectedTotal }) => {
        process.env.BACKEND_URL = "https://api.voltops.test";
        mockPrisma.user.findUnique.mockResolvedValue({
          name: "Cust One",
          email: "cust@voltops.io",
        });

        let capturedBody = "";
        const httpsSpy = vi
          .spyOn(https, "request")
          .mockImplementation(((_opts: unknown, cb?: (res: unknown) => void) => {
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
                    GatewayPageURL: "https://sandbox.sslcommerz.com/EasyCheckOut/abc",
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
          .send({ plan, billingCycle: "monthly" });

        expect(res.status).toBe(200);
        const sentParams = new URLSearchParams(capturedBody);
        expect(sentParams.get("total_amount")).toBe(expectedTotal);
        expect(sentParams.get("currency")).toBe("BDT");
        expect(sentParams.get("ipn_url")).toContain(
          "/api/customers/subscription/sslcommerz/ipn"
        );
        expect(sentParams.get("success_url")).toContain(
          "/api/customers/subscription/sslcommerz/success"
        );
        expect(sentParams.get("value_a")).toBe("cust-user-1");
        expect(sentParams.get("value_b")).toBe(plan);
        httpsSpy.mockRestore();
      }
    );

    it("activates subscription once when both success (Card) and IPN (Mobile Banking) fire for same tran_id", async () => {
      process.env.FRONTEND_URL = "https://voltops-frontend.vercel.app";
      mockPrisma.customerProfile.findUnique.mockResolvedValue({
        id: "cust-prof-1",
        contactPerson: "Cust One",
      });
      mockPrisma.coveragePlan.findUnique.mockResolvedValue({
        id: "plan-b",
        code: "PLAN_B",
        name: "Office Care (Monthly AMC)",
        coverageWindow: "08:00–17:00",
        includedVisits: 4,
        arrivalSlaMinutes: null,
      });
      mockPrisma.customerSubscription.updateMany.mockResolvedValue({ count: 0 });
      mockPrisma.customerSubscription.create.mockResolvedValue({
        id: "sub-new-1",
        status: "ACTIVE",
        plan: { code: "PLAN_B" },
      });

      // First callback: browser success POST (Card)
      mockPrisma.auditLog.findFirst.mockResolvedValueOnce(null);
      const successRes = await request(app)
        .post("/api/customers/subscription/sslcommerz/success")
        .type("form")
        .send({
          tran_id: "VOLT-IDEM-001",
          val_id: "SANDBOX_VALIDATED",
          status: "VALID",
          card_type: "VISA-Dutch Bangla",
          value_a: "cust-user-1",
          value_b: "PLAN_B",
          value_c: "monthly",
        });

      expect(successRes.status).toBe(302);
      expect(successRes.headers.location).toBe(
        "https://voltops-frontend.vercel.app/customer?payment=success&plan=PLAN_B&tran_id=VOLT-IDEM-001"
      );
      expect(mockPrisma.customerSubscription.create).toHaveBeenCalledTimes(1);

      // Second callback: server IPN POST (Mobile Banking bKash) with same tran_id
      mockPrisma.auditLog.findFirst.mockResolvedValueOnce({ id: "audit-1" });
      mockPrisma.customerSubscription.findFirst.mockResolvedValueOnce({
        id: "sub-new-1",
        status: "ACTIVE",
      });

      const ipnRes = await request(app)
        .post("/api/customers/subscription/sslcommerz/ipn")
        .type("form")
        .send({
          tran_id: "VOLT-IDEM-001",
          val_id: "SANDBOX_VALIDATED",
          status: "VALIDATED",
          card_type: "BKASH-BKash",
          value_a: "cust-user-1",
          value_b: "PLAN_B",
          value_c: "monthly",
        });

      expect(ipnRes.status).toBe(200);
      expect(ipnRes.body.activated).toBe(true);
      expect(ipnRes.body.duplicate).toBe(true);
      // Still only created ONCE!
      expect(mockPrisma.customerSubscription.create).toHaveBeenCalledTimes(1);
    });
  });

  // --------------------------------------------------------------------------
  // 4. Role-Based Notifications & Self-Action Suppression
  // --------------------------------------------------------------------------
  describe("Notifications Redesign (No Self-Action Noise)", () => {
    it("never creates a notification when recipientId === actorId", async () => {
      const result = await createNotificationIfNotSelf(mockPrisma, {
        recipientId: "disp-user-1",
        actorId: "disp-user-1",
        title: "Self Echo",
        message: "Should be suppressed",
        type: "WORK_ORDER_ASSIGNED",
      });

      expect(result).toBeNull();
      expect(mockPrisma.notification.create).not.toHaveBeenCalled();
    });

    it("does NOT notify dispatcher on assignWorkOrder, notifies technician & customer", async () => {
      mockPrisma.workOrder.findUnique.mockResolvedValue({
        id: "wo-1",
        orderNumber: "WO-5001",
        category: "Electrical and power systems",
        priority: "URGENT",
        status: "UNASSIGNED",
        assignedTechnicianId: null,
        serviceRequestId: "sr-1",
        serviceRequest: { facilityAddress: "EPZ Plot 7" },
        customer: { userId: "cust-user-1" },
        assignedTechnician: null,
      });
      mockPrisma.technicianProfile.findUnique.mockResolvedValue({
        id: "tp-1",
        status: "AVAILABLE",
        user: { id: "tech-user-1", name: "Kamrul", isActive: true },
      });
      mockPrisma.workOrder.update.mockResolvedValue({
        id: "wo-1",
        orderNumber: "WO-5001",
        status: "ASSIGNED",
        assignedTechnicianId: "tp-1",
      });

      const res = await request(app)
        .patch("/api/work-orders/wo-1/assign")
        .set("Authorization", `Bearer ${dispatcherToken}`)
        .send({ technicianId: "tp-1" });

      expect(res.status).toBe(200);
      const calls = mockPrisma.notification.create.mock.calls.map(
        (c) => c[0].data
      );
      expect(calls.some((n) => n.userId === "disp-user-1")).toBe(false);
      expect(
        calls.some(
          (n) =>
            n.userId === "tech-user-1" &&
            n.type === "WORK_ORDER_ASSIGNED" &&
            n.message.includes("EPZ Plot 7")
        )
      ).toBe(true);
      expect(
        calls.some(
          (n) =>
            n.userId === "cust-user-1" &&
            n.type === "TECHNICIAN_ASSIGNED" &&
            !n.message.includes("@")
        )
      ).toBe(true);
    });

    it("suppresses legacy 'Work Order ... Assigned' spam for DISPATCHER and enforces role filtering", async () => {
      mockPrisma.notification.findMany.mockResolvedValue([
        {
          id: "n-legacy-spam",
          userId: "disp-user-1",
          title: "Work Order WO-1001 Assigned",
          message: "Legacy echo",
          type: "WORK_ORDER_ASSIGNED",
          read: false,
          createdAt: new Date(),
        },
        {
          id: "n-actionable",
          userId: "disp-user-1",
          title: "New Service Request SR-1002",
          message: "Facility maintenance (URGENT) at Savar EPZ",
          type: "SERVICE_REQUEST_NEW",
          read: false,
          createdAt: new Date(),
        },
      ]);

      const dispRes = await request(app)
        .get("/api/notifications")
        .set("Authorization", `Bearer ${dispatcherToken}`);

      expect(dispRes.status).toBe(200);
      expect(dispRes.body.data).toHaveLength(1);
      expect(dispRes.body.data[0].id).toBe("n-actionable");
      expect(dispRes.body.unreadCount).toBe(1);

      mockPrisma.notification.findMany.mockResolvedValue([
        {
          id: "n-admin-noise",
          userId: "admin-user-1",
          title: "Work Order WO-1001 Assigned",
          message: "Routine noise",
          type: "WORK_ORDER_ASSIGNED",
          read: false,
          createdAt: new Date(),
        },
        {
          id: "n-admin-report",
          userId: "admin-user-1",
          title: "New PAYROLL Report (TECHNICIAN)",
          message: "Increment inquiry submitted.",
          type: "STAFF_REPORT_SUBMITTED",
          read: false,
          createdAt: new Date(),
        },
      ]);

      const adminRes = await request(app)
        .get("/api/notifications")
        .set("Authorization", `Bearer ${adminToken}`);

      expect(adminRes.status).toBe(200);
      expect(adminRes.body.data).toHaveLength(1);
      expect(adminRes.body.data[0].id).toBe("n-admin-report");
    });

    it("notifies DISPATCHER when technician submits completion report with extra parts", async () => {
      mockPrisma.technicianProfile.findUnique.mockResolvedValue({ id: "tp-1" });
      mockPrisma.workOrder.findUnique.mockResolvedValue({
        id: "wo-1",
        orderNumber: "WO-777",
        assignedTechnicianId: "tp-1",
        completionReport: null,
      });
      mockPrisma.workCompletionReport.create.mockResolvedValue({ id: "cr-1" });
      mockPrisma.workOrder.update.mockResolvedValue({ id: "wo-1" });
      mockPrisma.user.findMany.mockResolvedValue([
        { id: "disp-user-1" },
        { id: "tech-user-1" },
      ]);

      const res = await request(app)
        .post("/api/work-orders/wo-1/completion-report")
        .set("Authorization", `Bearer ${techToken}`)
        .send({
          diagnosticFindings: "Burnt contactor",
          workPerformed: "Replaced contactor",
          extraPartsCost: 850,
          extraPartsDescription: "32A Contactor",
        });

      expect(res.status).toBe(201);
      const created = mockPrisma.notification.create.mock.calls.map(
        (c) => c[0].data
      );
      expect(created).toHaveLength(1);
      expect(created[0].userId).toBe("disp-user-1");
      expect(created[0].type).toBe("EXTRA_PARTS_SUBMITTED");
    });
  });

  // --------------------------------------------------------------------------
  // 5. Customer -> Dispatcher-Only Contact Privacy & Masking
  // --------------------------------------------------------------------------
  describe("Customer -> Dispatcher-Only Contact", () => {
    it("masks technician phone/email and attaches dispatcher contact on GET /api/work-orders for CUSTOMER", async () => {
      mockPrisma.customerProfile.findUnique.mockResolvedValue({ id: "cust-prof-1" });
      mockPrisma.workOrder.count.mockResolvedValue(1);
      mockPrisma.workOrder.findMany.mockResolvedValue([
        {
          id: "wo-1",
          orderNumber: "WO-9001",
          category: "Facility maintenance",
          status: "ASSIGNED",
          assignedByDispatcherId: "disp-user-1",
          assignedTechnician: {
            id: "tp-1",
            employeeId: "TECH-001",
            branch: "EPZ Industrial Core",
            department: "Facility maintenance",
            designation: "Senior Tech",
            status: "ON_JOB",
            phone: "01799999999",
            user: {
              id: "tech-user-1",
              name: "Kamrul Hasan",
              email: "kamrul@secret-personal.com",
            },
          },
        },
      ]);
      mockPrisma.user.findMany.mockResolvedValue([
        { id: "disp-user-1", name: "Dispatcher Rahim", email: "rahim@voltops.io" },
      ]);

      const res = await request(app)
        .get("/api/work-orders")
        .set("Authorization", `Bearer ${customerToken}`);

      expect(res.status).toBe(200);
      const wo = res.body.data[0];
      expect(wo.assignedTechnician.name).toBe("Kamrul Hasan");
      expect(wo.assignedTechnician.trade).toBe("Facility maintenance");
      expect(wo.assignedTechnician.status).toBe("ON_JOB");
      expect(wo.assignedTechnician.initials).toBe("KH");
      expect(wo.assignedTechnician.phone).toBeUndefined();
      expect(wo.assignedTechnician.email).toBeUndefined();
      expect(wo.assignedTechnician.user.email).toBeUndefined();
      expect(wo.dispatcher).toEqual(
        expect.objectContaining({
          id: "disp-user-1",
          name: "Dispatcher Rahim",
          role: "DISPATCHER",
          email: "rahim@voltops.io",
          channel: "ASSIGNED_DISPATCHER",
        })
      );
      expect(wo.dispatcher.phone).toBeTruthy();
    });

    it("provides Support Dispatch Desk fallback on GET /api/requests/:id when dispatcher not yet assigned", async () => {
      mockPrisma.customerProfile.findUnique.mockResolvedValue({ id: "cust-prof-1" });
      mockPrisma.serviceRequest.findUnique.mockResolvedValue({
        id: "sr-1",
        trackingNumber: "SR-9001",
        customerId: "cust-prof-1",
        status: "CONVERTED",
        workOrder: {
          id: "wo-1",
          orderNumber: "WO-9001",
          category: "Electrical and power systems",
          status: "UNASSIGNED",
          assignedByDispatcherId: null,
          assignedTechnician: null,
          completionReport: null,
        },
      });

      const res = await request(app)
        .get("/api/requests/sr-1")
        .set("Authorization", `Bearer ${customerToken}`);

      expect(res.status).toBe(200);
      expect(res.body.serviceRequest.workOrder.dispatcher).toEqual(
        expect.objectContaining({
          id: null,
          name: "VoltOps Dispatch Desk",
          role: "DISPATCHER",
          channel: "DISPATCH_DESK",
        })
      );
    });
  });
});
