import { describe, it, expect, vi, beforeEach } from "vitest";
import request from "supertest";
import { Prisma } from "@prisma/client";

const mockPrisma = vi.hoisted(() => {
  process.env.JWT_SECRET = "test-secret-key-for-vitest";

  const tx = {
    customerProfile: {
      findUnique: vi.fn(),
    },
    customerSubscription: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
    },
    workOrder: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
      count: vi.fn(),
    },
    workCompletionReport: {
      update: vi.fn(),
    },
    serviceRequest: {
      update: vi.fn(),
    },
    technicianProfile: {
      update: vi.fn(),
    },
    leaveRequest: {
      findFirst: vi.fn(),
    },
    invoice: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      aggregate: vi.fn(),
      count: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    notification: {
      create: vi.fn(),
    },
    auditLog: {
      create: vi.fn(),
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

vi.mock("../src/lib/prisma", () => ({
  prisma: mockPrisma,
}));

import { createApp } from "../src/app";
import { signToken } from "../src/utils/jwt";
import {
  buildWorkOrderInvoiceDraft,
  reconcilePaygWorkOrderInvoices,
  resolveEffectiveBillingPlan,
} from "../src/services/billingService";

const app = createApp();

describe("Work-Order Auto-Invoicing, Self-Heal Backfill & Multi-Method Payment", () => {
  const dispatcherToken = signToken({
    userId: "user-disp-1",
    email: "dispatcher@voltops.test",
    role: "DISPATCHER",
  });
  const customerToken = signToken({
    userId: "user-cust-1",
    email: "customer@voltops.test",
    role: "CUSTOMER",
  });
  const otherCustomerToken = signToken({
    userId: "user-cust-2",
    email: "other@voltops.test",
    role: "CUSTOMER",
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("Itemized Draft Calculation (buildWorkOrderInvoiceDraft)", () => {
    it("includes ৳350 Visit/Labor Fee + ৳500 Extra Parts for Pay-As-You-Go (PLAN_A)", () => {
      const draft = buildWorkOrderInvoiceDraft({
        orderNumber: "WO-512889-909",
        planCodeSnapshot: "PLAN_A",
        extraPartsCost: 500,
        extraPartsDescription: "MCB 32A Breaker",
      });

      expect(draft.laborFee).toBe(350);
      expect(draft.extraPartsCost).toBe(500);
      expect(draft.totalAmount).toBe(850);
      expect(draft.status).toBe("ISSUED");
      expect(draft.items).toHaveLength(2);
      expect(draft.items[0].description).toContain("Technician Visit / Labor Fee");
      expect(draft.items[0].lineTotal).toBe(350);
      expect(draft.items[1].description).toContain("Extra Parts / Equipment");
      expect(draft.items[1].lineTotal).toBe(500);
    });

    it("covers labor (৳0) for active AMC plans (PLAN_B/C) and bills only extraPartsCost when present", () => {
      const amcNoParts = buildWorkOrderInvoiceDraft({
        orderNumber: "WO-3001",
        planCodeSnapshot: "PLAN_B",
        extraPartsCost: 0,
      });
      expect(amcNoParts.laborFee).toBe(0);
      expect(amcNoParts.totalAmount).toBe(0);
      expect(amcNoParts.status).toBe("PAID");
      expect(amcNoParts.items).toHaveLength(0);

      const amcWithParts = buildWorkOrderInvoiceDraft({
        orderNumber: "WO-3002",
        planCodeSnapshot: "PLAN_C",
        extraPartsCost: 500,
        extraPartsDescription: "Contactor coil",
      });
      expect(amcWithParts.laborFee).toBe(0);
      expect(amcWithParts.extraPartsCost).toBe(500);
      expect(amcWithParts.totalAmount).toBe(500);
      expect(amcWithParts.status).toBe("ISSUED");
      expect(amcWithParts.items).toHaveLength(1);
    });

    it("normalizes legacy/alias planCodeSnapshot and supports dispatcher-confirmed laborFee for PLAN_A while forcing 0 for PLAN_B/C/D", () => {
      expect(resolveEffectiveBillingPlan({ planCodeSnapshot: "pay-as-you-go" })).toBe("PLAN_A");
      expect(resolveEffectiveBillingPlan({ planCodeSnapshot: "plan_a" })).toBe("PLAN_A");
      expect(resolveEffectiveBillingPlan({ planCodeSnapshot: "", activeSubPlanCode: null })).toBe("PLAN_A");
      expect(resolveEffectiveBillingPlan({ planCodeSnapshot: "", activeSubPlanCode: "PLAN_D" })).toBe("PLAN_D");

      const customPayg = buildWorkOrderInvoiceDraft({
        orderNumber: "WO-4001",
        planCodeSnapshot: "pay-as-you-go",
        laborFee: 600,
        extraPartsCost: 500,
        extraPartsDescription: "Seal kit",
      });
      expect(customPayg.laborFee).toBe(600);
      expect(customPayg.extraPartsCost).toBe(500);
      expect(customPayg.totalAmount).toBe(1100);

      const enterpriseOverrideAttempt = buildWorkOrderInvoiceDraft({
        orderNumber: "WO-4002",
        planCodeSnapshot: "PLAN_D",
        laborFee: 350,
        extraPartsCost: 500,
        extraPartsDescription: "Seal kit",
      });
      expect(enterpriseOverrideAttempt.laborFee).toBe(0);
      expect(enterpriseOverrideAttempt.totalAmount).toBe(500);
      expect(enterpriseOverrideAttempt.items).toHaveLength(1);
    });
  });

  describe("Auto-Invoice Creation on signOffWorkOrder", () => {
    it("creates itemized ISSUED invoice (৳350 labor + ৳500 extra parts = ৳850) on PLAN_A sign-off", async () => {
      mockPrisma.customerSubscription.findFirst.mockResolvedValue({
        plan: { code: "PLAN_A" },
      });
      mockPrisma.workOrder.findUnique.mockResolvedValue({
        id: "wo-payg-1",
        orderNumber: "WO-512889-909",
        serviceRequestId: "sr-payg-1",
        customerId: "cust-1",
        planCodeSnapshot: "PLAN_A",
        assignedTechnicianId: "tech-1",
        status: "WORK_COMPLETED_AWAITING_CONFIRMATION",
        extraPartsCost: 500,
        extraPartsDescription: "Replacement Capacitor",
        completionReport: { id: "cr-1" },
        assignedTechnician: { userId: "u-tech-1", status: "ON_JOB" },
        customer: { userId: "user-cust-1", user: { name: "Karim" } },
      });
      mockPrisma.workOrder.update.mockResolvedValue({
        id: "wo-payg-1",
        orderNumber: "WO-512889-909",
        customerId: "cust-1",
        planCodeSnapshot: "PLAN_A",
        status: "COMPLETED",
        dispatcherSignedOff: true,
        laborFee: 350,
        extraPartsCost: 500,
        extraPartsDescription: "Replacement Capacitor",
      });
      mockPrisma.invoice.findUnique.mockResolvedValueOnce(null);
      mockPrisma.invoice.findFirst.mockResolvedValueOnce(null);
      mockPrisma.invoice.create.mockResolvedValue({
        id: "inv-512889",
        invoiceNumber: "INV-512889-909",
        workOrderId: "wo-payg-1",
        customerId: "cust-1",
        currency: "BDT",
        subtotal: new Prisma.Decimal("850.00"),
        vatRate: new Prisma.Decimal("0.0000"),
        vatAmount: new Prisma.Decimal("0.00"),
        totalAmount: new Prisma.Decimal("850.00"),
        status: "ISSUED",
        items: [
          {
            id: "i-1",
            description: "Technician Visit / Labor Fee (Pay-As-You-Go) — WO-512889-909",
            quantity: 1,
            unitPrice: new Prisma.Decimal("350.00"),
            lineTotal: new Prisma.Decimal("350.00"),
          },
          {
            id: "i-2",
            description: "Extra Parts / Equipment: Replacement Capacitor (WO-512889-909)",
            quantity: 1,
            unitPrice: new Prisma.Decimal("500.00"),
            lineTotal: new Prisma.Decimal("500.00"),
          },
        ],
      });
      mockPrisma.auditLog.create.mockResolvedValue({ id: "aud-1" });
      mockPrisma.serviceRequest.update.mockResolvedValue({});
      mockPrisma.workOrder.count.mockResolvedValue(0);
      mockPrisma.leaveRequest.findFirst.mockResolvedValue(null);
      mockPrisma.technicianProfile.update.mockResolvedValue({});
      mockPrisma.notification.create.mockResolvedValue({});

      const res = await request(app)
        .post("/api/work-orders/wo-payg-1/sign-off")
        .set("Authorization", `Bearer ${dispatcherToken}`)
        .send({ extraPartsCost: 500, extraPartsDescription: "Replacement Capacitor" });

      expect(res.status).toBe(200);
      expect(res.body.invoice).toMatchObject({
        invoiceNumber: "INV-512889-909",
        totalAmount: 850,
        status: "ISSUED",
        breakdown: { laborFee: 350, extraPartsCost: 500, totalDue: 850 },
      });
      expect(mockPrisma.invoice.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            workOrderId: "wo-payg-1",
            customerId: "cust-1",
            subtotal: 850,
            totalAmount: 850,
            status: "ISSUED",
            items: {
              create: expect.arrayContaining([
                expect.objectContaining({
                  description: expect.stringContaining("Technician Visit / Labor Fee"),
                  lineTotal: 350,
                }),
                expect.objectContaining({
                  description: expect.stringContaining("Extra Parts / Equipment"),
                  lineTotal: 500,
                }),
              ]),
            },
          }),
        })
      );
    });

    it.each(["PLAN_B", "PLAN_C", "PLAN_D"] as const)(
      "bills Extra Parts only (৳500, laborFee ৳0) on %s sign-off even if laborFee is passed",
      async (planCode) => {
        mockPrisma.customerSubscription.findFirst.mockResolvedValue({
          plan: { code: planCode },
        });
        mockPrisma.workOrder.findUnique.mockResolvedValue({
          id: `wo-${planCode}-parts`,
          orderNumber: `WO-${planCode}-100`,
          serviceRequestId: `sr-${planCode}-1`,
          customerId: "cust-amc",
          planCodeSnapshot: planCode,
          assignedTechnicianId: "tech-1",
          status: "WORK_COMPLETED_AWAITING_CONFIRMATION",
          extraPartsCost: 0,
          extraPartsDescription: null,
          completionReport: { id: "cr-amc-1" },
          assignedTechnician: { userId: "u-tech-1", status: "ON_JOB" },
          customer: { userId: "user-cust-1", user: { name: "Office Care Co" } },
        });
        mockPrisma.workOrder.update.mockResolvedValue({
          id: `wo-${planCode}-parts`,
          orderNumber: `WO-${planCode}-100`,
          customerId: "cust-amc",
          planCodeSnapshot: planCode,
          status: "COMPLETED",
          dispatcherSignedOff: true,
          laborFee: 0,
          extraPartsCost: 500,
          extraPartsDescription: "Seal kit",
        });
        mockPrisma.invoice.findUnique.mockResolvedValueOnce(null);
        mockPrisma.invoice.findFirst.mockResolvedValueOnce(null);
        mockPrisma.invoice.create.mockResolvedValue({
          id: `inv-${planCode}-100`,
          invoiceNumber: `INV-${planCode}-100`,
          workOrderId: `wo-${planCode}-parts`,
          customerId: "cust-amc",
          currency: "BDT",
          subtotal: new Prisma.Decimal("500.00"),
          vatRate: new Prisma.Decimal("0.0000"),
          vatAmount: new Prisma.Decimal("0.00"),
          totalAmount: new Prisma.Decimal("500.00"),
          status: "ISSUED",
          items: [
            {
              id: "i-parts",
              description: `Extra Parts / Equipment: Seal kit (WO-${planCode}-100)`,
              quantity: 1,
              unitPrice: new Prisma.Decimal("500.00"),
              lineTotal: new Prisma.Decimal("500.00"),
            },
          ],
        });
        mockPrisma.auditLog.create.mockResolvedValue({ id: "aud-amc" });
        mockPrisma.serviceRequest.update.mockResolvedValue({});
        mockPrisma.workOrder.count.mockResolvedValue(0);
        mockPrisma.leaveRequest.findFirst.mockResolvedValue(null);
        mockPrisma.technicianProfile.update.mockResolvedValue({});
        mockPrisma.notification.create.mockResolvedValue({});

        const res = await request(app)
          .post(`/api/work-orders/wo-${planCode}-parts/sign-off`)
          .set("Authorization", `Bearer ${dispatcherToken}`)
          .send({
            laborFee: 350,
            extraPartsCost: 500,
            extraPartsDescription: "Seal kit",
          });

        expect(res.status).toBe(200);
        expect(res.body.invoice).toMatchObject({
          totalAmount: 500,
          status: "ISSUED",
          breakdown: { laborFee: 0, extraPartsCost: 500, totalDue: 500 },
        });
        expect(mockPrisma.invoice.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              subtotal: 500,
              totalAmount: 500,
              items: { create: expect.arrayContaining([expect.objectContaining({ lineTotal: 500 })]) },
            }),
          })
        );
      }
    );

    it("creates no unpaid invoice on PLAN_B sign-off when extraPartsCost === 0", async () => {
      mockPrisma.customerSubscription.findFirst.mockResolvedValue({
        plan: { code: "PLAN_B" },
      });
      mockPrisma.workOrder.findUnique.mockResolvedValue({
        id: "wo-planb-noparts",
        orderNumber: "WO-PLANB-200",
        serviceRequestId: "sr-planb-2",
        customerId: "cust-amc",
        planCodeSnapshot: "PLAN_B",
        assignedTechnicianId: "tech-1",
        status: "WORK_COMPLETED_AWAITING_CONFIRMATION",
        extraPartsCost: 0,
        extraPartsDescription: null,
        completionReport: { id: "cr-amc-2" },
        assignedTechnician: { userId: "u-tech-1", status: "ON_JOB" },
        customer: { userId: "user-cust-1", user: { name: "Office Care Co" } },
      });
      mockPrisma.workOrder.update.mockResolvedValue({
        id: "wo-planb-noparts",
        orderNumber: "WO-PLANB-200",
        customerId: "cust-amc",
        planCodeSnapshot: "PLAN_B",
        status: "COMPLETED",
        dispatcherSignedOff: true,
        laborFee: 0,
        extraPartsCost: 0,
      });
      mockPrisma.invoice.findUnique.mockResolvedValueOnce(null);
      mockPrisma.serviceRequest.update.mockResolvedValue({});
      mockPrisma.workOrder.count.mockResolvedValue(0);
      mockPrisma.leaveRequest.findFirst.mockResolvedValue(null);
      mockPrisma.technicianProfile.update.mockResolvedValue({});
      mockPrisma.notification.create.mockResolvedValue({});

      const res = await request(app)
        .post("/api/work-orders/wo-planb-noparts/sign-off")
        .set("Authorization", `Bearer ${dispatcherToken}`)
        .send({ extraPartsCost: 0 });

      expect(res.status).toBe(200);
      expect(res.body.invoice).toBeNull();
      expect(mockPrisma.invoice.create).not.toHaveBeenCalled();
    });
  });

  describe("Self-Heal Backfill on GET /api/invoices", () => {
    it("automatically backfills missing invoice for already-completed work order and returns itemized breakdown", async () => {
      mockPrisma.customerProfile.findUnique.mockResolvedValue({ id: "cust-1" });
      mockPrisma.customerSubscription.findFirst.mockResolvedValue({
        plan: { code: "PLAN_A" },
      });
      mockPrisma.workOrder.findMany.mockResolvedValue([
        {
          id: "wo-backfill-1",
          orderNumber: "WO-512889-909",
          customerId: "cust-1",
          planCodeSnapshot: "PLAN_A",
          extraPartsCost: 500,
          extraPartsDescription: "Fuse & Relay Kit",
        },
      ]);
      mockPrisma.invoice.findUnique.mockResolvedValueOnce(null);
      mockPrisma.invoice.create.mockResolvedValueOnce({
        id: "inv-backfilled",
        invoiceNumber: "INV-512889-909",
        workOrderId: "wo-backfill-1",
        customerId: "cust-1",
        currency: "BDT",
        subtotal: new Prisma.Decimal("850.00"),
        vatRate: new Prisma.Decimal("0.0000"),
        vatAmount: new Prisma.Decimal("0.00"),
        totalAmount: new Prisma.Decimal("850.00"),
        status: "ISSUED",
        items: [
          {
            id: "item-1",
            description: "Visit / Labor Fee — WO-512889-909 (Pay-As-You-Go)",
            quantity: 1,
            unitPrice: new Prisma.Decimal("350.00"),
            lineTotal: new Prisma.Decimal("350.00"),
          },
          {
            id: "item-2",
            description: "Extra Parts / Equipment: Fuse & Relay Kit (WO-512889-909)",
            quantity: 1,
            unitPrice: new Prisma.Decimal("500.00"),
            lineTotal: new Prisma.Decimal("500.00"),
          },
        ],
      });
      mockPrisma.invoice.findMany
        .mockResolvedValueOnce([]) // reconcilePaygWorkOrderInvoices unpaid check
        .mockResolvedValueOnce([
          {
            id: "inv-backfilled",
            invoiceNumber: "INV-512889-909",
            workOrderId: "wo-backfill-1",
            customerId: "cust-1",
            currency: "BDT",
            subtotal: new Prisma.Decimal("850.00"),
            vatRate: new Prisma.Decimal("0.0000"),
            vatAmount: new Prisma.Decimal("0.00"),
            totalAmount: new Prisma.Decimal("850.00"),
            status: "ISSUED",
            issuedAt: new Date("2026-12-29T05:00:00.000Z"),
            paidAt: null,
            dueDate: new Date("2027-01-12T05:00:00.000Z"),
            paymentMethod: null,
            transactionId: null,
            payerReference: null,
            createdAt: new Date("2026-12-29T05:00:00.000Z"),
            workOrder: {
              id: "wo-backfill-1",
              orderNumber: "WO-512889-909",
              category: "Electrical and power systems",
              extraPartsCost: 500,
              extraPartsDescription: "Fuse & Relay Kit",
              serviceRequest: {
                trackingNumber: "SR-512889-909",
                problemTitle: "Switchgear relay replacement",
              },
            },
            items: [
              {
                id: "item-1",
                description: "Technician Visit / Labor Fee (Pay-As-You-Go) — WO-512889-909",
                quantity: 1,
                unitPrice: new Prisma.Decimal("350.00"),
                lineTotal: new Prisma.Decimal("350.00"),
              },
              {
                id: "item-2",
                description: "Extra Parts / Equipment: Fuse & Relay Kit (WO-512889-909)",
                quantity: 1,
                unitPrice: new Prisma.Decimal("500.00"),
                lineTotal: new Prisma.Decimal("500.00"),
              },
            ],
            payments: [],
          },
        ]);
      mockPrisma.invoice.count.mockResolvedValue(1);
      mockPrisma.invoice.aggregate.mockResolvedValueOnce({
        _sum: { totalAmount: new Prisma.Decimal("850.00") },
      });

      const res = await request(app)
        .get("/api/invoices")
        .set("Authorization", `Bearer ${customerToken}`);

      expect(res.status).toBe(200);
      expect(mockPrisma.invoice.create).toHaveBeenCalledTimes(1);
      expect(res.body.outstandingBalance).toBe(850);
      expect(res.body.invoices).toHaveLength(1);
      expect(res.body.invoices[0]).toMatchObject({
        invoiceNumber: "INV-512889-909",
        workOrderCode: "WO-512889-909",
        requestCode: "SR-512889-909",
        totalAmount: 850,
        status: "ISSUED",
        breakdown: {
          laborFee: 350,
          extraPartsCost: 500,
          subtotal: 850,
          vatAmount: 0,
          totalDue: 850,
        },
      });
    });

    it("self-heals legacy/missing planCodeSnapshot completed work order for Pay-As-You-Go customer on GET /api/customers/invoices", async () => {
      mockPrisma.customerProfile.findUnique.mockResolvedValue({ id: "cust-ramin" });
      mockPrisma.customerSubscription.findFirst.mockResolvedValue({
        plan: { code: "PLAN_A" },
      });
      mockPrisma.workOrder.findMany
        .mockResolvedValueOnce([
          {
            id: "wo-ramin-1",
            orderNumber: "WO-771001-111",
            customerId: "cust-ramin",
            planCodeSnapshot: "pay-as-you-go",
            laborFee: null,
            extraPartsCost: 0,
            extraPartsDescription: null,
          },
        ])
        .mockResolvedValueOnce([
          {
            id: "wo-ramin-1",
            orderNumber: "WO-771001-111",
            extraPartsDescription: null,
            serviceRequest: { trackingNumber: "SR-771001-111" },
          },
        ]);
      mockPrisma.invoice.findUnique.mockResolvedValueOnce(null);
      mockPrisma.invoice.findFirst.mockResolvedValueOnce(null);
      mockPrisma.invoice.create.mockResolvedValueOnce({
        id: "inv-ramin-1",
        invoiceNumber: "INV-771001-111",
        workOrderId: "wo-ramin-1",
        customerId: "cust-ramin",
        currency: "BDT",
        subtotal: new Prisma.Decimal("350.00"),
        vatRate: new Prisma.Decimal("0.0000"),
        vatAmount: new Prisma.Decimal("0.00"),
        totalAmount: new Prisma.Decimal("350.00"),
        status: "ISSUED",
        items: [
          {
            id: "item-ramin-1",
            description: "Technician Visit / Labor Fee (Pay-As-You-Go) — WO-771001-111",
            quantity: 1,
            unitPrice: new Prisma.Decimal("350.00"),
            lineTotal: new Prisma.Decimal("350.00"),
          },
        ],
      });
      mockPrisma.invoice.findMany
        .mockResolvedValueOnce([]) // reconcilePaygWorkOrderInvoices
        .mockResolvedValueOnce([
          {
            id: "inv-ramin-1",
            invoiceNumber: "INV-771001-111",
            workOrderId: "wo-ramin-1",
            customerId: "cust-ramin",
            currency: "BDT",
            subtotal: new Prisma.Decimal("350.00"),
            vatRate: new Prisma.Decimal("0.0000"),
            vatAmount: new Prisma.Decimal("0.00"),
            totalAmount: new Prisma.Decimal("350.00"),
            status: "ISSUED",
            issuedAt: new Date("2027-01-01T04:00:00.000Z"),
            paidAt: null,
            dueDate: null,
            createdAt: new Date("2027-01-01T04:00:00.000Z"),
            items: [
              {
                id: "item-ramin-1",
                description: "Technician Visit / Labor Fee (Pay-As-You-Go) — WO-771001-111",
                quantity: 1,
                unitPrice: new Prisma.Decimal("350.00"),
                lineTotal: new Prisma.Decimal("350.00"),
              },
            ],
          },
        ]);
      mockPrisma.customerSubscription.findMany.mockResolvedValueOnce([
        {
          id: "sub-ramin",
          status: "ACTIVE",
          startDate: new Date("2027-01-01T00:00:00.000Z"),
          createdAt: new Date("2027-01-01T00:00:00.000Z"),
          plan: {
            code: "PLAN_A",
            name: "Pay-As-You-Go (On-Demand)",
            monthlyPriceBdt: 0,
            arrivalSlaMinutes: null,
          },
        },
      ]);
      mockPrisma.invoice.aggregate.mockResolvedValueOnce({
        _sum: { totalAmount: new Prisma.Decimal("350.00") },
      });

      const res = await request(app)
        .get("/api/customers/invoices")
        .set("Authorization", `Bearer ${customerToken}`);

      expect(res.status).toBe(200);
      expect(mockPrisma.invoice.create).toHaveBeenCalledTimes(1);
      expect(res.body.outstandingBalance).toBe(350);
      expect(res.body.invoices).toHaveLength(1);
      expect(res.body.invoices[0]).toMatchObject({
        invoiceNumber: "INV-771001-111",
        totalAmount: 350,
        status: "ISSUED",
        breakdown: { laborFee: 350, extraPartsCost: 0, totalDue: 350 },
      });
    });
  });

  describe("POST /api/invoices/:id/pay (bKash, Nagad, Rocket, SSLCommerz)", () => {
    it.each(["BKASH", "NAGAD", "ROCKET", "SSLCOMMERZ"] as const)(
      "marks invoice PAID via %s, persists transactionId/paymentMethod, logs audit, and returns receipt",
      async (method) => {
        mockPrisma.customerProfile.findUnique.mockResolvedValue({
          id: "cust-1",
          user: { name: "Karim Customer", email: "customer@voltops.test" },
        });
        mockPrisma.invoice.findUnique.mockResolvedValue({
          id: "inv-pay-1",
          invoiceNumber: "INV-512889-909",
          customerId: "cust-1",
          currency: "BDT",
          subtotal: new Prisma.Decimal("850.00"),
          vatRate: new Prisma.Decimal("0.0000"),
          vatAmount: new Prisma.Decimal("0.00"),
          totalAmount: new Prisma.Decimal("850.00"),
          status: "ISSUED",
          items: [],
        });
        mockPrisma.invoice.update.mockImplementation(async ({ data }: any) => ({
          id: "inv-pay-1",
          invoiceNumber: "INV-512889-909",
          customerId: "cust-1",
          currency: "BDT",
          subtotal: new Prisma.Decimal("850.00"),
          vatRate: new Prisma.Decimal("0.0000"),
          vatAmount: new Prisma.Decimal("0.00"),
          totalAmount: new Prisma.Decimal("850.00"),
          status: data.status,
          paidAt: data.paidAt,
          paymentMethod: data.paymentMethod,
          transactionId: data.transactionId,
          payerReference: data.payerReference,
          items: [],
        }));
        mockPrisma.auditLog.create.mockResolvedValue({ id: "aud-pay-1" });
        mockPrisma.invoice.aggregate.mockResolvedValueOnce({
          _sum: { totalAmount: new Prisma.Decimal("0.00") },
        });

        const res = await request(app)
          .post("/api/invoices/inv-pay-1/pay")
          .set("Authorization", `Bearer ${customerToken}`)
          .send({ paymentMethod: method, payerReference: "01711000111" });

        expect(res.status).toBe(200);
        expect(res.body.outstandingBalance).toBe(0);
        expect(res.body.invoice.status).toBe("PAID");
        expect(res.body.invoice.paymentMethod).toBe(method);
        expect(res.body.invoice.payerReference).toBe("01711000111");
        expect(res.body.transactionId).toMatch(new RegExp(`^TXN-${method}-`));
        expect(res.body.receipt).toMatchObject({
          invoiceId: "inv-pay-1",
          invoiceNumber: "INV-512889-909",
          amountPaid: 850,
          currency: "BDT",
          paymentMethod: method,
          payerReference: "01711000111",
          transactionId: res.body.transactionId,
        });
        expect(mockPrisma.auditLog.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              action: "INVOICE_PAID",
              targetId: "inv-pay-1",
            }),
          })
        );
      }
    );

    it("pays via POST /api/customers/invoices/:id/pay, returns updated outstandingBalance, and blocks VOID/REFUNDED (400)", async () => {
      mockPrisma.customerProfile.findUnique.mockResolvedValue({
        id: "cust-1",
        user: { name: "Karim Customer", email: "customer@voltops.test" },
      });
      mockPrisma.invoice.findUnique.mockResolvedValueOnce({
        id: "inv-void",
        invoiceNumber: "INV-VOID-1",
        customerId: "cust-1",
        totalAmount: new Prisma.Decimal("500.00"),
        status: "VOID",
        items: [],
      });

      const voidRes = await request(app)
        .post("/api/customers/invoices/inv-void/pay")
        .set("Authorization", `Bearer ${customerToken}`)
        .send({ paymentMethod: "ROCKET" });

      expect(voidRes.status).toBe(400);
      expect(voidRes.body.error).toContain("VOID");

      mockPrisma.invoice.findUnique.mockResolvedValueOnce({
        id: "inv-pay-2",
        invoiceNumber: "INV-512889-910",
        customerId: "cust-1",
        currency: "BDT",
        subtotal: new Prisma.Decimal("500.00"),
        vatRate: new Prisma.Decimal("0.0000"),
        vatAmount: new Prisma.Decimal("0.00"),
        totalAmount: new Prisma.Decimal("500.00"),
        status: "ISSUED",
        items: [
          {
            id: "i-p2",
            description: "Extra Parts / Equipment: Seal kit (WO-512889-910)",
            quantity: 1,
            unitPrice: new Prisma.Decimal("500.00"),
            lineTotal: new Prisma.Decimal("500.00"),
          },
        ],
      });
      mockPrisma.invoice.update.mockImplementationOnce(async ({ data }: any) => ({
        id: "inv-pay-2",
        invoiceNumber: "INV-512889-910",
        customerId: "cust-1",
        currency: "BDT",
        subtotal: new Prisma.Decimal("500.00"),
        vatRate: new Prisma.Decimal("0.0000"),
        vatAmount: new Prisma.Decimal("0.00"),
        totalAmount: new Prisma.Decimal("500.00"),
        status: data.status,
        paidAt: data.paidAt,
        paymentMethod: data.paymentMethod,
        transactionId: data.transactionId,
        payerReference: data.payerReference,
        items: [
          {
            id: "i-p2",
            description: "Extra Parts / Equipment: Seal kit (WO-512889-910)",
            quantity: 1,
            unitPrice: new Prisma.Decimal("500.00"),
            lineTotal: new Prisma.Decimal("500.00"),
          },
        ],
      }));
      mockPrisma.auditLog.create.mockResolvedValueOnce({ id: "aud-pay-2" });
      mockPrisma.invoice.aggregate.mockResolvedValueOnce({
        _sum: { totalAmount: new Prisma.Decimal("350.00") },
      });

      const okRes = await request(app)
        .post("/api/customers/invoices/inv-pay-2/pay")
        .set("Authorization", `Bearer ${customerToken}`)
        .send({ paymentMethod: "SSLCOMMERZ", payerReference: "01811000222" });

      expect(okRes.status).toBe(200);
      expect(okRes.body.outstandingBalance).toBe(350);
      expect(okRes.body.invoice.breakdown).toMatchObject({
        laborFee: 0,
        extraPartsCost: 500,
        totalDue: 0,
      });
      expect(okRes.body.receipt.paymentMethod).toBe("SSLCOMMERZ");
    });

    it("blocks double-pay with 409 Conflict when invoice is already PAID", async () => {
      mockPrisma.customerProfile.findUnique.mockResolvedValue({
        id: "cust-1",
        user: { name: "Karim Customer", email: "customer@voltops.test" },
      });
      mockPrisma.invoice.findUnique.mockResolvedValue({
        id: "inv-paid",
        invoiceNumber: "INV-9001",
        customerId: "cust-1",
        totalAmount: new Prisma.Decimal("500.00"),
        status: "PAID",
        items: [],
      });

      const res = await request(app)
        .post("/api/invoices/inv-paid/pay")
        .set("Authorization", `Bearer ${customerToken}`)
        .send({ paymentMethod: "BKASH" });

      expect(res.status).toBe(409);
      expect(res.body.error).toContain("already paid");
      expect(mockPrisma.invoice.update).not.toHaveBeenCalled();
    });

    it("enforces customer ownership with 403 Forbidden", async () => {
      mockPrisma.customerProfile.findUnique.mockResolvedValue({
        id: "cust-2",
        user: { name: "Other Customer", email: "other@voltops.test" },
      });
      mockPrisma.invoice.findUnique.mockResolvedValue({
        id: "inv-cust-1",
        invoiceNumber: "INV-9002",
        customerId: "cust-1",
        totalAmount: new Prisma.Decimal("850.00"),
        status: "ISSUED",
        items: [],
      });

      const res = await request(app)
        .post("/api/invoices/inv-cust-1/pay")
        .set("Authorization", `Bearer ${otherCustomerToken}`)
        .send({ paymentMethod: "NAGAD" });

      expect(res.status).toBe(403);
      expect(mockPrisma.invoice.update).not.toHaveBeenCalled();
    });
  });

  describe("Reconcile Existing Unpaid INV-EP-* Parts-Only Invoices", () => {
    it("adds missing ৳350 Technician Visit / Labor Fee to unpaid INV-EP-141799 (৳500 -> ৳850) and is idempotent on repeat calls", async () => {
      mockPrisma.customerSubscription.findFirst.mockResolvedValue({
        plan: { code: "PLAN_A" },
      });

      // 1st call: legacy parts-only INV-EP-141799 missing labor item
      mockPrisma.invoice.findMany.mockResolvedValueOnce([
        {
          id: "inv-ep-141799",
          invoiceNumber: "INV-EP-141799",
          workOrderId: "wo-780807",
          customerId: "cust-1",
          subtotal: new Prisma.Decimal("500.00"),
          vatAmount: new Prisma.Decimal("0.00"),
          totalAmount: new Prisma.Decimal("500.00"),
          status: "ISSUED",
          workOrder: {
            id: "wo-780807",
            orderNumber: "WO-780807-561",
            planCodeSnapshot: "PLAN_A",
            extraPartsCost: 500,
            extraPartsDescription: "MCB breaker",
          },
          items: [
            {
              id: "item-parts-only",
              description: "MCB breaker (WO-780807-561)",
              quantity: 1,
              unitPrice: new Prisma.Decimal("500.00"),
              lineTotal: new Prisma.Decimal("500.00"),
            },
          ],
        },
      ]);
      mockPrisma.invoice.update.mockResolvedValueOnce({
        id: "inv-ep-141799",
        subtotal: 850,
        totalAmount: 850,
      });

      const firstCount = await reconcilePaygWorkOrderInvoices(mockPrisma, "cust-1");
      expect(firstCount).toBe(1);
      expect(mockPrisma.invoice.update).toHaveBeenCalledTimes(1);
      expect(mockPrisma.invoice.update).toHaveBeenCalledWith({
        where: { id: "inv-ep-141799" },
        data: {
          subtotal: 850,
          totalAmount: 850,
          items: {
            create: [
              {
                description:
                  "Technician Visit / Labor Fee (Pay-As-You-Go) — WO-780807-561",
                quantity: 1,
                unitPrice: 350,
                lineTotal: 350,
              },
            ],
          },
        },
      });

      // 2nd call: invoice now has the Technician Visit / Labor Fee item -> idempotent no-op
      mockPrisma.invoice.findMany.mockResolvedValueOnce([
        {
          id: "inv-ep-141799",
          invoiceNumber: "INV-EP-141799",
          workOrderId: "wo-780807",
          customerId: "cust-1",
          subtotal: new Prisma.Decimal("850.00"),
          vatAmount: new Prisma.Decimal("0.00"),
          totalAmount: new Prisma.Decimal("850.00"),
          status: "ISSUED",
          workOrder: {
            id: "wo-780807",
            orderNumber: "WO-780807-561",
            planCodeSnapshot: "PLAN_A",
            extraPartsCost: 500,
            extraPartsDescription: "MCB breaker",
          },
          items: [
            {
              id: "item-parts-only",
              description: "MCB breaker (WO-780807-561)",
              quantity: 1,
              unitPrice: new Prisma.Decimal("500.00"),
              lineTotal: new Prisma.Decimal("500.00"),
            },
            {
              id: "item-labor-added",
              description:
                "Technician Visit / Labor Fee (Pay-As-You-Go) — WO-780807-561",
              quantity: 1,
              unitPrice: new Prisma.Decimal("350.00"),
              lineTotal: new Prisma.Decimal("350.00"),
            },
          ],
        },
      ]);

      const secondCount = await reconcilePaygWorkOrderInvoices(mockPrisma, "cust-1");
      expect(secondCount).toBe(0);
      expect(mockPrisma.invoice.update).toHaveBeenCalledTimes(1);
    });

    it("never alters already PAID invoices", async () => {
      mockPrisma.customerSubscription.findFirst.mockResolvedValue({
        plan: { code: "PLAN_A" },
      });
      mockPrisma.invoice.findMany.mockResolvedValueOnce([
        {
          id: "inv-ep-paid",
          invoiceNumber: "INV-EP-999999",
          workOrderId: "wo-paid",
          customerId: "cust-1",
          subtotal: new Prisma.Decimal("500.00"),
          vatAmount: new Prisma.Decimal("0.00"),
          totalAmount: new Prisma.Decimal("500.00"),
          status: "PAID",
          workOrder: {
            id: "wo-paid",
            orderNumber: "WO-999999",
            planCodeSnapshot: "PLAN_A",
          },
          items: [
            {
              id: "item-1",
              description: "Part (WO-999999)",
              quantity: 1,
              unitPrice: new Prisma.Decimal("500.00"),
              lineTotal: new Prisma.Decimal("500.00"),
            },
          ],
        },
      ]);

      const count = await reconcilePaygWorkOrderInvoices(mockPrisma, "cust-1");
      expect(count).toBe(0);
      expect(mockPrisma.invoice.update).not.toHaveBeenCalled();
    });
  });
});
