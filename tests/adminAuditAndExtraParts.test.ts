import { describe, it, expect, vi, beforeEach } from "vitest";
import request from "supertest";
import jwt from "jsonwebtoken";
import { createApp } from "../src/app";

const { mockPrisma } = vi.hoisted(() => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret";
  return {
    mockPrisma: {
      auditLog: {
        count: vi.fn(),
        findMany: vi.fn(),
        create: vi.fn(),
      },
      technicianVerification: {
        findUnique: vi.fn(),
        update: vi.fn(),
      },
      technicianProfile: {
        update: vi.fn(),
      },
      user: {
        findUnique: vi.fn(),
      },
      customerProfile: {
        findUnique: vi.fn(),
      },
      invoice: {
        findUnique: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
      },
      workOrder: {
        findUnique: vi.fn(),
        update: vi.fn(),
      },
      serviceRequest: {
        update: vi.fn(),
      },
      notification: {
        create: vi.fn(),
      },
      $transaction: vi.fn(),
    },
  };
});

vi.mock("../src/lib/prisma", () => ({
  prisma: mockPrisma,
}));

vi.mock("@prisma/client", async (importOriginal) => {
  const actual = await importOriginal<any>();
  return {
    ...actual,
    PrismaClient: function () {
      return mockPrisma;
    },
  };
});

const app = createApp();
const JWT_SECRET = process.env.JWT_SECRET || "test-secret";

function signToken(userId: string, role: string) {
  return jwt.sign({ userId, role }, JWT_SECRET, { expiresIn: "1h" });
}

describe("Admin Audit, Credential Approval, Extra Parts Billing & Invoice Payment", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.$transaction.mockImplementation(async (cb: any) => cb(mockPrisma));
  });

  it("GET /api/admin/audit returns human-readable audit logs (200)", async () => {
    mockPrisma.auditLog.count.mockResolvedValue(1);
    mockPrisma.auditLog.findMany.mockResolvedValue([
      {
        id: "aud-1",
        actorId: "u-disp-1",
        actorName: "Dispatcher A",
        actorRole: "DISPATCHER",
        category: "BILLING",
        action: "EXTRA_PARTS_BILLED",
        targetEntity: "WO-1001",
        targetId: "wo-1",
        severity: "INFO",
        details: "Dispatcher billed ৳500 for extra parts (tube) on WO-1001",
        timestamp: new Date(),
      },
    ]);

    const token = signToken("u-admin-1", "ADMIN");
    const res = await request(app)
      .get("/api/admin/audit")
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.auditLogs[0].actionLabel).toBe("Extra Parts Billed");
    expect(res.body.auditLogs[0].targetLabel).toBe("WO-1001");
    expect(res.body.auditLogs[0].summary).toContain("৳500");
  });

  it("PATCH /api/admin/verifications/:id persists VERIFIED status", async () => {
    mockPrisma.technicianVerification.findUnique.mockResolvedValue({
      id: "ver-1",
      technicianId: "tp-1",
    });
    mockPrisma.technicianVerification.update.mockResolvedValue({
      id: "ver-1",
      status: "VERIFIED",
    });
    mockPrisma.technicianProfile.update.mockResolvedValue({ id: "tp-1" });
    mockPrisma.user.findUnique.mockResolvedValue({ name: "Admin User" });
    mockPrisma.auditLog.create.mockResolvedValue({ id: "aud-2" });

    const token = signToken("u-admin-1", "ADMIN");
    const res = await request(app)
      .patch("/api/admin/verifications/ver-1")
      .set("Authorization", `Bearer ${token}`)
      .send({ status: "VERIFIED", notes: "Approved by supervisor" });

    expect(res.status).toBe(200);
    expect(res.body.verification.status).toBe("VERIFIED");
  });

  it("POST /api/customers/invoices/:id/pay marks invoice PAID and logs audit", async () => {
    mockPrisma.customerProfile.findUnique.mockResolvedValue({
      id: "cp-1",
      user: { name: "Customer A", email: "c@v.io" },
    });
    mockPrisma.invoice.findUnique.mockResolvedValue({
      id: "inv-1",
      invoiceNumber: "INV-EP-123456",
      customerId: "cp-1",
      totalAmount: 500,
      status: "PENDING",
    });
    mockPrisma.invoice.update.mockResolvedValue({
      id: "inv-1",
      invoiceNumber: "INV-EP-123456",
      status: "PAID",
    });
    mockPrisma.auditLog.create.mockResolvedValue({ id: "aud-3" });

    const token = signToken("u-cust-1", "CUSTOMER");
    const res = await request(app)
      .post("/api/customers/invoices/inv-1/pay")
      .set("Authorization", `Bearer ${token}`)
      .send({ paymentMethod: "BKASH", transactionId: "TXN999" });

    expect(res.status).toBe(200);
    expect(res.body.invoice.status).toBe("PAID");
    expect(mockPrisma.auditLog.create).toHaveBeenCalled();
  });
});
