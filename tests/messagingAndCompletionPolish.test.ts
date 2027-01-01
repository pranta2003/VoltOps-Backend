import { describe, it, expect, vi, beforeEach } from "vitest";
import request from "supertest";

const { mockPrisma, mockEmitToUser } = vi.hoisted(() => {
  process.env.JWT_SECRET = "test-secret-key-for-vitest";

  const tx = {
    user: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
    },
    directMessage: {
      findMany: vi.fn(),
      create: vi.fn(),
      count: vi.fn(),
      updateMany: vi.fn(),
    },
    customerProfile: {
      findUnique: vi.fn(),
    },
    technicianProfile: {
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    serviceRequest: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      count: vi.fn(),
      update: vi.fn(),
    },
    workOrder: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      count: vi.fn(),
      update: vi.fn(),
    },
    workCompletionReport: {
      create: vi.fn(),
      update: vi.fn(),
    },
    invoice: {
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    auditLog: {
      create: vi.fn(),
    },
    notification: {
      create: vi.fn(),
      findMany: vi.fn(),
    },
  };

  return {
    mockPrisma: {
      ...tx,
      $transaction: vi.fn(async (cb: (client: typeof tx) => unknown) => cb(tx)),
    },
    mockEmitToUser: vi.fn(),
  };
});

vi.mock("../src/lib/prisma", () => ({
  prisma: mockPrisma,
}));

vi.mock("@prisma/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@prisma/client")>();
  return {
    ...actual,
    PrismaClient: function () {
      return mockPrisma;
    },
  };
});

vi.mock("../src/lib/socket", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/socket")>();
  return {
    ...actual,
    emitToUser: mockEmitToUser,
    emitToRole: vi.fn(),
  };
});

import { createApp } from "../src/app";
import { signToken } from "../src/utils/jwt";

const app = createApp();

describe("Direct Messaging RBAC, Completion/Extra-Parts Flow & Technician Passport", () => {
  const customerToken = signToken({
    userId: "cust-u1",
    email: "customer@voltops.test",
    role: "CUSTOMER",
  });
  const dispatcherToken = signToken({
    userId: "disp-u1",
    email: "dispatcher@voltops.test",
    role: "DISPATCHER",
  });
  const techToken = signToken({
    userId: "tech-u1",
    email: "technician@voltops.test",
    role: "TECHNICIAN",
  });
  const adminToken = signToken({
    userId: "admin-u1",
    email: "admin@voltops.test",
    role: "ADMIN",
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.$transaction.mockImplementation(async (cb: any) => cb(mockPrisma));
  });

  // --------------------------------------------------------------------------
  // 1. DirectMessage RBAC & Endpoints
  // --------------------------------------------------------------------------
  describe("In-App Direct Messaging (/api/messages)", () => {
    it("allows CUSTOMER -> DISPATCHER (201), emits Socket.io event, and creates MESSAGE_RECEIVED notification", async () => {
      mockPrisma.user.findUnique
        .mockResolvedValueOnce({
          id: "disp-u1",
          name: "Rafiq Dispatcher",
          role: "DISPATCHER",
          isActive: true,
          technicianProfile: null,
        })
        .mockResolvedValueOnce({
          id: "cust-u1",
          name: "Karim Customer",
          role: "CUSTOMER",
        });

      const savedMsg = {
        id: "dm-1",
        senderId: "cust-u1",
        recipientId: "disp-u1",
        referenceCode: "SR-040978-675",
        body: "When will the technician arrive?",
        readAt: null,
        createdAt: new Date("2026-12-22T10:00:00.000Z"),
      };
      mockPrisma.directMessage.create.mockResolvedValue(savedMsg);
      mockPrisma.notification.create.mockResolvedValue({ id: "notif-msg-1" });

      const res = await request(app)
        .post("/api/messages")
        .set("Authorization", `Bearer ${customerToken}`)
        .send({
          recipientId: "disp-u1",
          body: "  When will the technician arrive?  ",
          referenceCode: "SR-040978-675",
        });

      expect(res.status).toBe(201);
      expect(res.body.message.body).toBe("When will the technician arrive?");
      expect(res.body.message.referenceCode).toBe("SR-040978-675");
      expect(mockEmitToUser).toHaveBeenCalledWith(
        "disp-u1",
        "message:new",
        expect.objectContaining({
          message: expect.objectContaining({ id: "dm-1" }),
        })
      );
      expect(mockPrisma.notification.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          userId: "disp-u1",
          type: "MESSAGE_RECEIVED",
          link: "/dispatcher/messages?with=cust-u1",
        }),
      });
    });

    it("strictly blocks CUSTOMER -> TECHNICIAN with 403 on POST, GET thread, and PATCH read", async () => {
      const techUser = {
        id: "tech-u1",
        name: "Sohel Technician",
        role: "TECHNICIAN",
        isActive: true,
        technicianProfile: { department: "Electrical and power systems" },
      };

      mockPrisma.user.findUnique.mockResolvedValue(techUser);

      const postRes = await request(app)
        .post("/api/messages")
        .set("Authorization", `Bearer ${customerToken}`)
        .send({ recipientId: "tech-u1", body: "Direct message attempt" });
      expect(postRes.status).toBe(403);
      expect(mockPrisma.directMessage.create).not.toHaveBeenCalled();

      const getRes = await request(app)
        .get("/api/messages/with/tech-u1")
        .set("Authorization", `Bearer ${customerToken}`);
      expect(getRes.status).toBe(403);

      const patchRes = await request(app)
        .patch("/api/messages/read/tech-u1")
        .set("Authorization", `Bearer ${customerToken}`);
      expect(patchRes.status).toBe(403);
    });

    it("strictly blocks TECHNICIAN -> CUSTOMER with 403", async () => {
      mockPrisma.user.findUnique.mockResolvedValue({
        id: "cust-u1",
        name: "Karim Customer",
        role: "CUSTOMER",
        isActive: true,
        technicianProfile: null,
      });

      const res = await request(app)
        .post("/api/messages")
        .set("Authorization", `Bearer ${techToken}`)
        .send({ recipientId: "cust-u1", body: "Hi customer" });

      expect(res.status).toBe(403);
      expect(mockPrisma.directMessage.create).not.toHaveBeenCalled();
    });

    it("allows TECHNICIAN -> ADMIN (201)", async () => {
      mockPrisma.user.findUnique
        .mockResolvedValueOnce({
          id: "admin-u1",
          name: "Ayesha Admin",
          role: "ADMIN",
          isActive: true,
          technicianProfile: null,
        })
        .mockResolvedValueOnce({
          id: "tech-u1",
          name: "Sohel Technician",
          role: "TECHNICIAN",
        });

      mockPrisma.directMessage.create.mockResolvedValue({
        id: "dm-2",
        senderId: "tech-u1",
        recipientId: "admin-u1",
        referenceCode: null,
        body: "Need license renewal verification.",
        readAt: null,
        createdAt: new Date(),
      });
      mockPrisma.notification.create.mockResolvedValue({ id: "notif-msg-2" });

      const res = await request(app)
        .post("/api/messages")
        .set("Authorization", `Bearer ${techToken}`)
        .send({
          recipientId: "admin-u1",
          body: "Need license renewal verification.",
        });

      expect(res.status).toBe(201);
      expect(mockPrisma.notification.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          userId: "admin-u1",
          type: "MESSAGE_RECEIVED",
          link: "/admin/messages?with=tech-u1",
        }),
      });
    });

    it("allows ADMIN -> CUSTOMER, TECHNICIAN, and DISPATCHER (201)", async () => {
      const targets = [
        { id: "cust-u1", name: "Karim Customer", role: "CUSTOMER" },
        { id: "tech-u1", name: "Sohel Technician", role: "TECHNICIAN" },
        { id: "disp-u1", name: "Rafiq Dispatcher", role: "DISPATCHER" },
      ];

      for (const target of targets) {
        mockPrisma.user.findUnique
          .mockResolvedValueOnce({
            ...target,
            isActive: true,
            technicianProfile: null,
          })
          .mockResolvedValueOnce({
            id: "admin-u1",
            name: "Ayesha Admin",
            role: "ADMIN",
          });
        mockPrisma.directMessage.create.mockResolvedValueOnce({
          id: `dm-${target.id}`,
          senderId: "admin-u1",
          recipientId: target.id,
          referenceCode: null,
          body: `Hello ${target.role}`,
          readAt: null,
          createdAt: new Date(),
        });
        mockPrisma.notification.create.mockResolvedValueOnce({ id: `n-${target.id}` });

        const res = await request(app)
          .post("/api/messages")
          .set("Authorization", `Bearer ${adminToken}`)
          .send({ recipientId: target.id, body: `Hello ${target.role}` });

        expect(res.status).toBe(201);
      }
    });

    it("returns assigned dispatchers first in GET /api/messages/contacts for CUSTOMER without phone/email leaks", async () => {
      mockPrisma.user.findMany.mockResolvedValue([
        {
          id: "admin-u1",
          name: "Ayesha Admin",
          role: "ADMIN",
          isActive: true,
          technicianProfile: null,
        },
        {
          id: "disp-other",
          name: "Babu Dispatcher",
          role: "DISPATCHER",
          isActive: true,
          technicianProfile: null,
        },
        {
          id: "disp-assigned",
          name: "Rafiq Dispatcher",
          role: "DISPATCHER",
          isActive: true,
          technicianProfile: null,
        },
      ]);
      mockPrisma.workOrder.findMany.mockResolvedValue([
        { assignedByDispatcherId: "disp-assigned" },
      ]);

      const res = await request(app)
        .get("/api/messages/contacts")
        .set("Authorization", `Bearer ${customerToken}`);

      expect(res.status).toBe(200);
      expect(res.body.contacts).toHaveLength(3);
      expect(res.body.contacts[0]).toEqual(
        expect.objectContaining({
          id: "disp-assigned",
          name: "Rafiq Dispatcher",
          role: "DISPATCHER",
          initials: "RD",
          isAssignedDispatcher: true,
        })
      );
      expect(res.body.contacts[0].phone).toBeUndefined();
      expect(res.body.contacts[0].email).toBeUndefined();
      expect(res.body.contacts[1].id).toBe("disp-other");
      expect(res.body.contacts[2].id).toBe("admin-u1");
    });

    it("lists conversations, reads chronological thread & marks incoming unread as read, and returns unread count", async () => {
      mockPrisma.directMessage.findMany.mockResolvedValueOnce([
        {
          id: "dm-new",
          senderId: "disp-u1",
          recipientId: "cust-u1",
          body: "Technician will arrive in 20 mins.",
          referenceCode: "WO-129530-170",
          readAt: null,
          createdAt: new Date("2026-12-22T10:05:00.000Z"),
          sender: {
            id: "disp-u1",
            name: "Rafiq Dispatcher",
            role: "DISPATCHER",
            technicianProfile: null,
          },
          recipient: {
            id: "cust-u1",
            name: "Karim Customer",
            role: "CUSTOMER",
            technicianProfile: null,
          },
        },
        {
          id: "dm-old",
          senderId: "cust-u1",
          recipientId: "disp-u1",
          body: "Any update?",
          referenceCode: "SR-040978-675",
          readAt: new Date("2026-12-22T10:01:00.000Z"),
          createdAt: new Date("2026-12-22T10:00:00.000Z"),
          sender: {
            id: "cust-u1",
            name: "Karim Customer",
            role: "CUSTOMER",
            technicianProfile: null,
          },
          recipient: {
            id: "disp-u1",
            name: "Rafiq Dispatcher",
            role: "DISPATCHER",
            technicianProfile: null,
          },
        },
      ]);

      const convRes = await request(app)
        .get("/api/messages/conversations")
        .set("Authorization", `Bearer ${customerToken}`);

      expect(convRes.status).toBe(200);
      expect(convRes.body.conversations).toHaveLength(1);
      expect(convRes.body.conversations[0].unreadCount).toBe(1);
      expect(convRes.body.conversations[0].lastReferenceCode).toBe("WO-129530-170");

      mockPrisma.directMessage.count.mockResolvedValueOnce(1);
      const countRes = await request(app)
        .get("/api/messages/unread-count")
        .set("Authorization", `Bearer ${customerToken}`);
      expect(countRes.status).toBe(200);
      expect(countRes.body.unreadCount).toBe(1);

      mockPrisma.user.findUnique.mockResolvedValueOnce({
        id: "disp-u1",
        name: "Rafiq Dispatcher",
        role: "DISPATCHER",
        isActive: true,
        technicianProfile: null,
      });
      mockPrisma.directMessage.updateMany.mockResolvedValueOnce({ count: 1 });
      mockPrisma.directMessage.findMany.mockResolvedValueOnce([
        {
          id: "dm-old",
          senderId: "cust-u1",
          recipientId: "disp-u1",
          body: "Any update?",
          referenceCode: "SR-040978-675",
          readAt: new Date("2026-12-22T10:01:00.000Z"),
          createdAt: new Date("2026-12-22T10:00:00.000Z"),
        },
        {
          id: "dm-new",
          senderId: "disp-u1",
          recipientId: "cust-u1",
          body: "Technician will arrive in 20 mins.",
          referenceCode: "WO-129530-170",
          readAt: null,
          createdAt: new Date("2026-12-22T10:05:00.000Z"),
        },
      ]);

      const threadRes = await request(app)
        .get("/api/messages/with/disp-u1")
        .set("Authorization", `Bearer ${customerToken}`);
      expect(threadRes.status).toBe(200);
      expect(threadRes.body.messages).toHaveLength(2);
      expect(mockPrisma.directMessage.updateMany).toHaveBeenCalledWith({
        where: { senderId: "disp-u1", recipientId: "cust-u1", readAt: null },
        data: { readAt: expect.any(Date) },
      });
    });
  });

  // --------------------------------------------------------------------------
  // 2. Completion Report, [Labor: ...] Stripping & Extra-Parts Approval Flow
  // --------------------------------------------------------------------------
  describe("Clean Completion & Extra-Parts Flow", () => {
    it("accepts completion submit without laborHours and never appends [Labor: ...]", async () => {
      mockPrisma.technicianProfile.findUnique.mockResolvedValue({ id: "tp-1" });
      mockPrisma.workOrder.findUnique.mockResolvedValue({
        id: "wo-1",
        orderNumber: "WO-129530-170",
        assignedTechnicianId: "tp-1",
        completionReport: null,
      });
      mockPrisma.workCompletionReport.create.mockImplementation(
        async ({ data }: any) => ({
          id: "cr-1",
          ...data,
        })
      );
      mockPrisma.user.findMany.mockResolvedValue([{ id: "disp-u1" }]);

      const res = await request(app)
        .post("/api/work-orders/wo-1/completion-report")
        .set("Authorization", `Bearer ${techToken}`)
        .send({
          diagnosticFindings: "Leak around pump seal [Labor: 1.0 hour]",
          workPerformed: "Installed new mechanical seal kit",
          partsUsed: "seal kit",
        });

      expect(res.status).toBe(201);
      expect(mockPrisma.workCompletionReport.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          diagnosticFindings: "Leak around pump seal",
          workPerformed: "Installed new mechanical seal kit",
          materialsUsed: "seal kit",
        }),
      });
      expect(res.body.completionReport.diagnosticFindings).not.toContain("[Labor:");
      expect(res.body.completionReport.workPerformed).not.toContain("[Labor:");
    });

    it("persists extraPartsCost, partsUsed, and dispatcherNote on sign-off, issues invoice, and notifies customer", async () => {
      mockPrisma.workOrder.findUnique.mockResolvedValue({
        id: "wo-1",
        orderNumber: "WO-129530-170",
        serviceRequestId: "sr-1",
        customerId: "cust-prof-1",
        assignedTechnicianId: "tp-1",
        status: "WORK_COMPLETED_AWAITING_CONFIRMATION",
        extraPartsCost: 0,
        extraPartsDescription: null,
        completionReport: { id: "cr-1" },
        assignedTechnician: { userId: "tech-u1" },
        customer: {
          userId: "cust-u1",
          user: { name: "Karim Customer" },
        },
      });
      mockPrisma.workCompletionReport.update.mockResolvedValue({ id: "cr-1" });
      mockPrisma.workOrder.update.mockResolvedValue({
        id: "wo-1",
        orderNumber: "WO-129530-170",
        status: "COMPLETED",
        dispatcherSignedOff: true,
        dispatcherSignedOffBy: "disp-u1",
        extraPartsCost: 500,
        extraPartsDescription: "seal kit",
        dispatcherNote: "Approved genuine seal replacement.",
      });
      mockPrisma.invoice.findUnique.mockResolvedValue(null);
      mockPrisma.invoice.create.mockResolvedValue({ id: "inv-ep-1" });
      mockPrisma.auditLog.create.mockResolvedValue({ id: "aud-1" });
      mockPrisma.serviceRequest.update.mockResolvedValue({ id: "sr-1", status: "RESOLVED" });
      mockPrisma.workOrder.count.mockResolvedValue(0);
      mockPrisma.technicianProfile.update.mockResolvedValue({ id: "tp-1", status: "AVAILABLE" });
      mockPrisma.notification.create.mockResolvedValue({ id: "notif-1" });

      const res = await request(app)
        .post("/api/work-orders/wo-1/sign-off")
        .set("Authorization", `Bearer ${dispatcherToken}`)
        .send({
          extraPartsCost: 500,
          partsUsed: "seal kit",
          dispatcherNote: "Approved genuine seal replacement.",
        });

      expect(res.status).toBe(200);
      expect(mockPrisma.workCompletionReport.update).toHaveBeenCalledWith({
        where: { id: "cr-1" },
        data: { materialsUsed: "seal kit" },
      });
      expect(mockPrisma.workOrder.update).toHaveBeenCalledWith({
        where: { id: "wo-1" },
        data: expect.objectContaining({
          status: "COMPLETED",
          extraPartsCost: 500,
          extraPartsDescription: "seal kit",
          dispatcherNote: "Approved genuine seal replacement.",
        }),
      });
      expect(mockPrisma.invoice.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            workOrderId: "wo-1",
            totalAmount: 850,
            status: "ISSUED",
          }),
        })
      );
      expect(mockPrisma.notification.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          userId: "cust-u1",
          type: "WORK_ORDER_COMPLETED",
          message: expect.stringContaining("৳500"),
        }),
      });
    });

    it("strips legacy [Labor: ...] and exposes partsUsed, extraPartsCost, dispatcherNote, approvedAt, approvedByName & friendly codes on customer reads", async () => {
      mockPrisma.customerProfile.findUnique.mockResolvedValue({ id: "cust-prof-1" });
      const approvedAt = new Date("2026-12-22T12:00:00.000Z");

      const sampleWorkOrder = {
        id: "wo-1",
        orderNumber: "WO-129530-170",
        category: "Plumbing and water",
        status: "COMPLETED",
        assignedByDispatcherId: "disp-u1",
        dispatcherSignedOff: true,
        dispatcherSignedOffAt: approvedAt,
        dispatcherSignedOffBy: "disp-u1",
        extraPartsCost: 500,
        extraPartsDescription: "seal kit",
        dispatcherNote: "Approved seal kit charge",
        serviceRequest: {
          id: "sr-1",
          trackingNumber: "SR-040978-675",
        },
        assignedTechnician: {
          id: "tp-1",
          branch: "Dhaka",
          department: "Plumbing and water",
          designation: "Senior Tech",
          status: "ON_JOB",
          phone: "01711111111",
          user: {
            id: "tech-u1",
            name: "Sohel Technician",
            email: "sohel@private.test",
          },
        },
        completionReport: {
          id: "cr-1",
          diagnosticFindings: "Seal worn [Labor: 1.0 hour]",
          workPerformed: "Replaced pump seal kit [Labor: 1.5 hours]",
          materialsUsed: "seal kit",
          submittedAt: approvedAt,
        },
      };

      mockPrisma.user.findMany.mockResolvedValue([
        { id: "disp-u1", name: "Rafiq Dispatcher", email: "dispatcher@voltops.test" },
      ]);

      // GET /api/work-orders for CUSTOMER
      mockPrisma.workOrder.count.mockResolvedValueOnce(1);
      mockPrisma.workOrder.findMany.mockResolvedValueOnce([sampleWorkOrder]);
      const woRes = await request(app)
        .get("/api/work-orders")
        .set("Authorization", `Bearer ${customerToken}`);

      expect(woRes.status).toBe(200);
      const wo = woRes.body.data[0];
      expect(wo.workOrderCode).toBe("WO-129530-170");
      expect(wo.requestCode).toBe("SR-040978-675");
      expect(wo.completionNotes).toBe("Replaced pump seal kit");
      expect(wo.completionNotes).not.toContain("[Labor:");
      expect(wo.materialsUsed).toBe("seal kit");
      expect(wo.partsUsed).toBe("seal kit");
      expect(wo.extraPartsCost).toBe(500);
      expect(wo.dispatcherNote).toBe("Approved seal kit charge");
      expect(wo.approvedAt).toBe(approvedAt.toISOString());
      expect(wo.approvedByName).toBe("Rafiq Dispatcher");
      expect(wo.assignedTechnician.status).toBe("AVAILABLE");
      expect(wo.assignedTechnician.phone).toBeUndefined();
      expect(wo.assignedTechnician.user.email).toBeUndefined();

      // GET /api/requests/:id for CUSTOMER
      mockPrisma.serviceRequest.findUnique.mockResolvedValueOnce({
        id: "sr-1",
        trackingNumber: "SR-040978-675",
        customerId: "cust-prof-1",
        status: "RESOLVED",
        workOrder: sampleWorkOrder,
      });

      const reqRes = await request(app)
        .get("/api/requests/sr-1")
        .set("Authorization", `Bearer ${customerToken}`);

      expect(reqRes.status).toBe(200);
      expect(reqRes.body.serviceRequest.requestCode).toBe("SR-040978-675");
      expect(reqRes.body.serviceRequest.workOrder.completionNotes).toBe(
        "Replaced pump seal kit"
      );
      expect(reqRes.body.serviceRequest.workOrder.partsUsed).toBe("seal kit");
      expect(reqRes.body.serviceRequest.workOrder.extraPartsCost).toBe(500);
      expect(reqRes.body.serviceRequest.workOrder.dispatcherNote).toBe(
        "Approved seal kit charge"
      );
      expect(reqRes.body.serviceRequest.workOrder.approvedByName).toBe(
        "Rafiq Dispatcher"
      );
    });
  });

  // --------------------------------------------------------------------------
  // 3. Technician Skill Passport Identity (/api/technicians/me & /passport)
  // --------------------------------------------------------------------------
  describe("Technician Skill Passport Identity", () => {
    it("returns the authenticated technician profile by req.user.userId on /me and /passport", async () => {
      mockPrisma.technicianProfile.findUnique.mockResolvedValue({
        id: "tp-sohel",
        userId: "tech-u1",
        employeeId: "TECH-001",
        branch: "Dhaka",
        department: "Electrical and power systems",
        designation: "Senior Electrical Technician",
        status: "AVAILABLE",
        user: {
          id: "tech-u1",
          name: "Sohel Technician",
          email: "technician@voltops.test",
        },
        skills: [{ skill: { id: "sk-1", name: "Electrical and power systems" } }],
        certifications: [],
        verifications: [],
      });
      mockPrisma.workOrder.count.mockResolvedValue(2);

      const meRes = await request(app)
        .get("/api/technicians/me")
        .set("Authorization", `Bearer ${techToken}`);

      expect(meRes.status).toBe(200);
      expect(mockPrisma.technicianProfile.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { userId: "tech-u1" },
        })
      );
      expect(meRes.body.profile.user.name).toBe("Sohel Technician");
      expect(meRes.body.profile.name).toBe("Sohel Technician");
      expect(meRes.body.profile.activeWorkOrderCount).toBe(2);

      const passportRes = await request(app)
        .get("/api/technicians/passport")
        .set("Authorization", `Bearer ${techToken}`);
      expect(passportRes.status).toBe(200);
      expect(passportRes.body.profile.name).toBe("Sohel Technician");
    });
  });
});
