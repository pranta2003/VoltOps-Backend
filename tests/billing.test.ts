import crypto from "crypto";
import { describe, it, expect, vi, beforeEach } from "vitest";
import request from "supertest";
import { Prisma } from "@prisma/client";

const mockPrisma = vi.hoisted(() => {
  process.env.JWT_SECRET = "test-secret-key-for-vitest";
  process.env.PAYMENT_WEBHOOK_SECRET = "test-webhook-secret-hmac-256";

  const tx = {
    invoice: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    invoiceItem: {
      deleteMany: vi.fn(),
    },
    workOrder: {
      findUnique: vi.fn(),
    },
    payment: {
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    paymentAttempt: {
      create: vi.fn(),
    },
    paymentWebhookEvent: {
      findUnique: vi.fn(),
      create: vi.fn(),
    },
    refund: {
      create: vi.fn(),
    },
    auditLog: {
      create: vi.fn(),
    },
    customerProfile: {
      findUnique: vi.fn(),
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
import { calculateInvoiceTotals } from "../src/services/billingService";

const app = createApp();

function signWebhook(payload: Record<string, unknown>, secret = "test-webhook-secret-hmac-256") {
  return crypto
    .createHmac("sha256", secret)
    .update(JSON.stringify(payload), "utf8")
    .digest("hex");
}

describe("Track C (Part 1) — Decimal BDT Invoicing, 5% VAT & Idempotent Payments", () => {
  const adminToken = signToken({
    userId: "user-admin-1",
    email: "admin@voltops.test",
    role: "ADMIN",
  });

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

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("computes exact Decimal BDT totals with 5% VAT and zero float drift", () => {
    const totals = calculateInvoiceTotals([
      { description: "Diagnostic", quantity: 3, unitPrice: "0.10" },
      { description: "AVR Module", quantity: 2, unitPrice: "1234.55" },
      { description: "Fuse Kit", quantity: 1, unitPrice: "99.99" },
    ]);

    // 0.30 + 2469.10 + 99.99 = 2569.39
    // 5% VAT = 2569.39 * 0.05 = 128.4695 -> 128.47 (ROUND_HALF_UP)
    // Total = 2569.39 + 128.47 = 2697.86
    expect(totals.currency).toBe("BDT");
    expect(totals.vatRate.toFixed(4)).toBe("0.0500");
    expect(totals.subtotal.toFixed(2)).toBe("2569.39");
    expect(totals.vatAmount.toFixed(2)).toBe("128.47");
    expect(totals.totalAmount.toFixed(2)).toBe("2697.86");
  });

  it("creates a BDT invoice with 5% VAT via POST /api/invoices (201) and prevents duplicate workOrderId (409)", async () => {
    mockPrisma.invoice.findUnique.mockResolvedValueOnce(null);
    mockPrisma.workOrder.findUnique.mockResolvedValueOnce({
      id: "wo-1",
      orderNumber: "WO-2001",
      customerId: "cust-1",
      category: "Electrical and power systems",
    });
    mockPrisma.invoice.create.mockResolvedValueOnce({
      id: "inv-1",
      invoiceNumber: "INV-2001",
      workOrderId: "wo-1",
      customerId: "cust-1",
      currency: "BDT",
      subtotal: new Prisma.Decimal("1000.00"),
      vatRate: new Prisma.Decimal("0.0500"),
      vatAmount: new Prisma.Decimal("50.00"),
      totalAmount: new Prisma.Decimal("1050.00"),
      status: "ISSUED",
      items: [],
    });
    mockPrisma.auditLog.create.mockResolvedValueOnce({ id: "audit-1" });

    const createRes = await request(app)
      .post("/api/invoices")
      .set("Authorization", `Bearer ${dispatcherToken}`)
      .send({
        workOrderId: "wo-1",
        items: [{ description: "Generator Service", quantity: 1, unitPrice: "1000.00" }],
      });

    expect(createRes.status).toBe(201);
    expect(createRes.body.invoice.invoiceNumber).toBe("INV-2001");
    expect(mockPrisma.auditLog.create).toHaveBeenCalledTimes(1);

    // Duplicate attempt on same workOrderId -> 409
    mockPrisma.invoice.findUnique.mockResolvedValueOnce({
      id: "inv-1",
      workOrderId: "wo-1",
      items: [],
    });

    const dupRes = await request(app)
      .post("/api/invoices")
      .set("Authorization", `Bearer ${dispatcherToken}`)
      .send({
        workOrderId: "wo-1",
        items: [{ description: "Generator Service", quantity: 1, unitPrice: "1000.00" }],
      });

    expect(dupRes.status).toBe(409);
    expect(dupRes.body.error).toContain("already exists");
  });

  it("blocks edits to line items once an invoice is ISSUED (409)", async () => {
    mockPrisma.invoice.findUnique.mockResolvedValueOnce({
      id: "inv-1",
      invoiceNumber: "INV-2001",
      status: "ISSUED",
      items: [],
    });

    const res = await request(app)
      .patch("/api/invoices/inv-1/items")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        items: [{ description: "Tampered Item", quantity: 1, unitPrice: "1.00" }],
      });

    expect(res.status).toBe(409);
    expect(res.body.error).toContain("immutable");
    expect(mockPrisma.invoiceItem.deleteMany).not.toHaveBeenCalled();
  });

  it("rejects invalid webhook signatures (401) and handles duplicate eventId idempotently (200)", async () => {
    const payload = {
      eventId: "evt_stripe_1001",
      eventType: "payment_intent.succeeded",
      paymentId: "pay-1",
      providerTransactionId: "pi_1001",
    };

    // 1. Invalid signature -> 401
    const badRes = await request(app)
      .post("/api/payments/webhooks/stripe")
      .set("x-webhook-signature", "invalid-signature")
      .send(payload);

    expect(badRes.status).toBe(401);
    expect(badRes.body.error).toContain("Invalid webhook signature");

    // 2. Valid signature, first delivery -> 200 & updates payment + invoice + auditLog
    const validSig = signWebhook(payload);
    mockPrisma.paymentWebhookEvent.findUnique.mockResolvedValueOnce(null);
    mockPrisma.payment.findUnique.mockResolvedValueOnce({
      id: "pay-1",
      invoiceId: "inv-1",
      status: "PENDING",
      providerTransactionId: null,
    });
    mockPrisma.payment.update.mockResolvedValueOnce({
      id: "pay-1",
      status: "SUCCEEDED",
    });
    mockPrisma.invoice.update.mockResolvedValueOnce({
      id: "inv-1",
      status: "PAID",
    });
    mockPrisma.paymentAttempt.create.mockResolvedValueOnce({ id: "att-1" });
    mockPrisma.paymentWebhookEvent.create.mockResolvedValueOnce({
      id: "whe-1",
      eventId: "evt_stripe_1001",
    });
    mockPrisma.auditLog.create.mockResolvedValueOnce({ id: "audit-2" });

    const okRes = await request(app)
      .post("/api/payments/webhooks/stripe")
      .set("x-webhook-signature", validSig)
      .send(payload);

    expect(okRes.status).toBe(200);
    expect(okRes.body.duplicate).toBe(false);
    expect(mockPrisma.payment.update).toHaveBeenCalledTimes(1);
    expect(mockPrisma.invoice.update).toHaveBeenCalledTimes(1);

    // 3. Duplicate eventId -> 200 { duplicate: true }, no-op
    mockPrisma.paymentWebhookEvent.findUnique.mockResolvedValueOnce({
      id: "whe-1",
      eventId: "evt_stripe_1001",
      processedAt: new Date(),
    });

    const dupRes = await request(app)
      .post("/api/payments/webhooks/stripe")
      .set("x-webhook-signature", validSig)
      .send(payload);

    expect(dupRes.status).toBe(200);
    expect(dupRes.body.duplicate).toBe(true);
    expect(mockPrisma.payment.update).toHaveBeenCalledTimes(1);
    expect(mockPrisma.invoice.update).toHaveBeenCalledTimes(1);
  });

  it("enforces RBAC: Customer cannot refund (403) or view another customer's invoice (403); Admin can refund (200)", async () => {
    // Customer cannot view another customer's invoice
    mockPrisma.invoice.findUnique.mockResolvedValueOnce({
      id: "inv-other",
      customer: { id: "cust-other", userId: "user-other-cust", companyName: "Other Co" },
      items: [],
      payments: [],
      refunds: [],
    });

    const viewRes = await request(app)
      .get("/api/invoices/inv-other")
      .set("Authorization", `Bearer ${customerToken}`);

    expect(viewRes.status).toBe(403);

    // Customer cannot refund
    const custRefundRes = await request(app)
      .post("/api/payments/pay-1/refund")
      .set("Authorization", `Bearer ${customerToken}`)
      .send({ reason: "Customer trying to self-refund" });

    expect(custRefundRes.status).toBe(403);

    // Admin can refund
    mockPrisma.payment.findUnique.mockResolvedValueOnce({
      id: "pay-1",
      invoiceId: "inv-1",
      amount: new Prisma.Decimal("1050.00"),
      currency: "BDT",
      status: "SUCCEEDED",
      invoice: { id: "inv-1" },
      refunds: [],
    });
    mockPrisma.refund.create.mockResolvedValueOnce({
      id: "ref-1",
      amount: new Prisma.Decimal("1050.00"),
      currency: "BDT",
      status: "COMPLETED",
    });
    mockPrisma.payment.update.mockResolvedValueOnce({
      id: "pay-1",
      status: "REFUNDED",
    });
    mockPrisma.invoice.update.mockResolvedValueOnce({
      id: "inv-1",
      status: "REFUNDED",
    });
    mockPrisma.auditLog.create.mockResolvedValueOnce({ id: "audit-3" });

    const adminRefundRes = await request(app)
      .post("/api/payments/pay-1/refund")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ reason: "Duplicate charge" });

    expect(adminRefundRes.status).toBe(200);
    expect(adminRefundRes.body.refund.status).toBe("COMPLETED");
    expect(mockPrisma.auditLog.create).toHaveBeenCalledTimes(1);
  });
});
