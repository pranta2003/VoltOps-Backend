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
      findMany: vi.fn(),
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
  });

  describe("Auto-Invoice Creation on signOffWorkOrder", () => {
    it("creates itemized ISSUED invoice (৳350 labor + ৳500 extra parts = ৳850) on PLAN_A sign-off", async () => {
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
        extraPartsCost: 500,
        extraPartsDescription: "Replacement Capacitor",
      });
      mockPrisma.invoice.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({
        id: "inv-512889",
        workOrderId: "wo-payg-1",
      });
      mockPrisma.invoice.create.mockResolvedValue({
        id: "inv-512889",
        invoiceNumber: "INV-512889-909",
        totalAmount: 850,
        status: "ISSUED",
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

        const res = await request(app)
          .post("/api/invoices/inv-pay-1/pay")
          .set("Authorization", `Bearer ${customerToken}`)
          .send({ paymentMethod: method, payerReference: "01711000111" });

        expect(res.status).toBe(200);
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
