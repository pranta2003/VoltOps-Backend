import { describe, it, expect, vi, beforeEach } from "vitest";
import request from "supertest";
import jwt from "jsonwebtoken";
import { createApp } from "../src/app";

const { mockPrisma } = vi.hoisted(() => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret";
  return {
    mockPrisma: {
    user: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    technicianProfile: {
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    leaveRequest: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    staffReport: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    $transaction: vi.fn(),
  },
  };
});

vi.mock("../src/lib/prisma", () => ({
  prisma: mockPrisma,
}));

const app = createApp();
const JWT_SECRET = process.env.JWT_SECRET || "test-secret";

function signToken(userId: string, role: string) {
  return jwt.sign({ userId, role }, JWT_SECRET, { expiresIn: "1h" });
}

describe("Technician Passport, Leave Attachments & Staff Reports API", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.$transaction.mockImplementation(async (cb: any) => cb(mockPrisma));
  });

  it("POST /api/technicians creates a new technician passport (201) for DISPATCHER", async () => {
    mockPrisma.user.findUnique.mockResolvedValue(null);
    mockPrisma.user.create.mockResolvedValue({
      id: "u-tech-1",
      name: "Karim Tech",
      email: "karim@voltops.io",
      role: "TECHNICIAN",
      isActive: true,
    });
    mockPrisma.technicianProfile.create.mockResolvedValue({
      id: "tp-1",
      userId: "u-tech-1",
      employeeId: "TECH-123456",
      phone: "+8801711000000",
      branch: "Dhaka North",
      primaryTrade: "High Voltage",
      certification: "ABC Class A",
      skills: ["High Voltage"],
      status: "AVAILABLE",
    });

    const token = signToken("u-disp-1", "DISPATCHER");
    const res = await request(app)
      .post("/api/technicians")
      .set("Authorization", `Bearer ${token}`)
      .send({
        name: "Karim Tech",
        email: "karim@voltops.io",
        phone: "+8801711000000",
        hub: "Dhaka North",
        primaryTrade: "High Voltage",
        certificationName: "ABC Class A",
      });

    expect(res.status).toBe(201);
    expect(res.body.technician.employeeId).toBe("TECH-123456");
  });

  it("PATCH /api/technicians/:id/passport updates passport details (200)", async () => {
    mockPrisma.technicianProfile.findUnique.mockResolvedValue({
      id: "tp-1",
      userId: "u-tech-1",
      user: { id: "u-tech-1", name: "Karim Tech" },
    });
    mockPrisma.technicianProfile.update.mockResolvedValue({
      id: "tp-1",
      branch: "Dhaka South",
      primaryTrade: "Substation",
    });

    const token = signToken("u-disp-1", "DISPATCHER");
    const res = await request(app)
      .patch("/api/technicians/tp-1/passport")
      .set("Authorization", `Bearer ${token}`)
      .send({ hub: "Dhaka South", primaryTrade: "Substation" });

    expect(res.status).toBe(200);
    expect(res.body.technician.branch).toBe("Dhaka South");
  });

  it("POST /api/leave-requests accepts PDF/image attachment and leaveType (201)", async () => {
    mockPrisma.technicianProfile.findUnique.mockResolvedValue({ id: "tp-1" });
    mockPrisma.leaveRequest.findFirst.mockResolvedValue(null);
    mockPrisma.leaveRequest.create.mockResolvedValue({
      id: "lr-1",
      technicianId: "tp-1",
      leaveType: "MEDICAL",
      attachmentName: "rx.pdf",
      attachmentMimeType: "application/pdf",
      status: "PENDING",
    });

    const token = signToken("u-tech-1", "TECHNICIAN");
    const res = await request(app)
      .post("/api/leave-requests")
      .set("Authorization", `Bearer ${token}`)
      .send({
        leaveType: "MEDICAL",
        startDate: "2026-12-15",
        endDate: "2026-12-16",
        reason: "Medical checkup",
        attachmentName: "rx.pdf",
        attachmentMimeType: "application/pdf",
        attachmentData: "data:application/pdf;base64,JVBERi0xLjQ=",
      });

    expect(res.status).toBe(201);
    expect(res.body.leaveRequest.leaveType).toBe("MEDICAL");
    expect(res.body.leaveRequest.attachmentName).toBe("rx.pdf");
  });

  it("PATCH /api/leave-requests/:id/cancel cancels own pending leave (200)", async () => {
    mockPrisma.technicianProfile.findUnique.mockResolvedValue({ id: "tp-1" });
    mockPrisma.leaveRequest.findUnique.mockResolvedValue({
      id: "lr-1",
      technicianId: "tp-1",
      status: "PENDING",
    });
    mockPrisma.leaveRequest.update.mockResolvedValue({
      id: "lr-1",
      status: "CANCELLED",
    });

    const token = signToken("u-tech-1", "TECHNICIAN");
    const res = await request(app)
      .patch("/api/leave-requests/lr-1/cancel")
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.leaveRequest.status).toBe("CANCELLED");
  });

  it("POST /api/reports, GET /api/reports, and PATCH /api/reports/:id/action with deactivateTarget", async () => {
    mockPrisma.user.findUnique.mockResolvedValue({
      id: "u-tech-1",
      role: "TECHNICIAN",
    });
    mockPrisma.staffReport.create.mockResolvedValue({
      id: "rep-1",
      reporterId: "u-cust-1",
      targetUserId: "u-tech-1",
      status: "OPEN",
    });

    const custToken = signToken("u-cust-1", "CUSTOMER");
    const createRes = await request(app)
      .post("/api/reports")
      .set("Authorization", `Bearer ${custToken}`)
      .send({
        targetUserId: "u-tech-1",
        category: "MISCONDUCT",
        description: "Late arrival without notice",
      });
    expect(createRes.status).toBe(201);

    mockPrisma.staffReport.findMany.mockResolvedValue([
      {
        id: "rep-1",
        reporterId: "u-cust-1",
        reporterRole: "CUSTOMER",
        targetUserId: "u-tech-1",
        targetRole: "TECHNICIAN",
        category: "MISCONDUCT",
        description: "Late arrival without notice",
        status: "OPEN",
        createdAt: new Date(),
      },
    ]);
    mockPrisma.user.findMany.mockResolvedValue([
      { id: "u-cust-1", name: "Customer A", email: "c@v.io", role: "CUSTOMER", isActive: true },
      { id: "u-tech-1", name: "Tech A", email: "t@v.io", role: "TECHNICIAN", isActive: true },
    ]);

    const adminToken = signToken("u-admin-1", "ADMIN");
    const listRes = await request(app)
      .get("/api/reports")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data[0].targetName).toBe("Tech A");

    mockPrisma.staffReport.findUnique.mockResolvedValue({
      id: "rep-1",
      targetUserId: "u-tech-1",
    });
    mockPrisma.user.update.mockResolvedValue({ id: "u-tech-1", isActive: false });
    mockPrisma.staffReport.update.mockResolvedValue({
      id: "rep-1",
      status: "RESOLVED",
      adminAction: "Deactivated",
    });

    const actionRes = await request(app)
      .patch("/api/reports/rep-1/action")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        status: "RESOLVED",
        adminAction: "Deactivated",
        deactivateTarget: true,
      });
    expect(actionRes.status).toBe(200);
    expect(mockPrisma.user.update).toHaveBeenCalledWith({
      where: { id: "u-tech-1" },
      data: { isActive: false },
    });
  });
});
