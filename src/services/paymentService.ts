import crypto from "crypto";
import {
  AuditCategory,
  AuditSeverity,
  InvoiceStatus,
  PaymentProvider,
  PaymentStatus,
  Prisma,
  RefundStatus,
  Role,
} from "@prisma/client";
import { prisma } from "../lib/prisma";
import { BillingHttpError } from "./billingService";

export interface InitiatePaymentInput {
  invoiceId: string;
  provider: PaymentProvider;
  idempotencyKey: string;
  actor: {
    id: string;
    role: Role;
    name?: string;
  };
}

export interface WebhookInput {
  providerParam: string;
  signatureHeader?: string;
  rawBody: string;
  payload: Record<string, unknown>;
}

export interface RefundPaymentInput {
  paymentId: string;
  amount?: string | Prisma.Decimal;
  reason: string;
  actor: {
    id: string;
    role: Role;
    name?: string;
  };
}

export function normalizeWebhookProvider(providerParam: string): PaymentProvider {
  const normalized = providerParam.trim().toLowerCase();
  if (normalized === "sslcommerz") return PaymentProvider.SSLCOMMERZ;
  if (normalized === "stripe") return PaymentProvider.STRIPE;
  throw new BillingHttpError(
    400,
    `Unsupported webhook provider: ${providerParam}`
  );
}

/**
 * Verifies HMAC-SHA256 webhook signature using `process.env.PAYMENT_WEBHOOK_SECRET`.
 * Returns true if valid, false otherwise.
 */
export function verifyWebhookSignature(
  rawBody: string,
  signatureHeader?: string
): boolean {
  const secret = process.env.PAYMENT_WEBHOOK_SECRET;
  if (!secret || !signatureHeader) {
    return false;
  }

  const provided = signatureHeader.replace(/^sha256=/i, "").trim();
  const expected = crypto
    .createHmac("sha256", secret)
    .update(rawBody, "utf8")
    .digest("hex");

  const providedBuf = Buffer.from(provided, "utf8");
  const expectedBuf = Buffer.from(expected, "utf8");

  if (providedBuf.length !== expectedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}

/**
 * Initiates a payment with an idempotencyKey, creating Payment + PaymentAttempt.
 */
export async function initiatePayment(input: InitiatePaymentInput) {
  return prisma.$transaction(async (tx) => {
    const existing = await tx.payment.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
      include: { attempts: true },
    });

    if (existing) {
      return { payment: existing, duplicate: true };
    }

    const invoice = await tx.invoice.findUnique({
      where: { id: input.invoiceId },
      include: { customer: true },
    });

    if (!invoice) {
      throw new BillingHttpError(404, "Invoice not found.");
    }

    if (
      input.actor.role === Role.CUSTOMER &&
      invoice.customer.userId !== input.actor.id
    ) {
      throw new BillingHttpError(
        403,
        "You are not allowed to pay another customer's invoice."
      );
    }

    if (
      invoice.status === InvoiceStatus.PAID ||
      invoice.status === InvoiceStatus.VOID ||
      invoice.status === InvoiceStatus.REFUNDED
    ) {
      throw new BillingHttpError(
        409,
        `Invoice ${invoice.invoiceNumber} cannot be paid in status ${invoice.status}.`
      );
    }

    const payment = await tx.payment.create({
      data: {
        invoiceId: invoice.id,
        amount: invoice.totalAmount,
        currency: invoice.currency,
        provider: input.provider,
        status: PaymentStatus.PENDING,
        idempotencyKey: input.idempotencyKey,
      },
    });

    const attempt = await tx.paymentAttempt.create({
      data: {
        paymentId: payment.id,
        provider: input.provider,
        status: PaymentStatus.PENDING,
        requestPayload: {
          invoiceId: invoice.id,
          invoiceNumber: invoice.invoiceNumber,
          amount: new Prisma.Decimal(invoice.totalAmount).toFixed(2),
          currency: invoice.currency,
        },
      },
    });

    await tx.auditLog.create({
      data: {
        actorId: input.actor.id,
        actorName: input.actor.name ?? input.actor.role,
        actorRole: input.actor.role,
        category: AuditCategory.BILLING,
        action: "PAYMENT_INITIATED",
        targetEntity: "Payment",
        targetId: payment.id,
        severity: AuditSeverity.INFO,
        details: `Initiated ${input.provider} payment for ${invoice.invoiceNumber} (${invoice.currency} ${new Prisma.Decimal(invoice.totalAmount).toFixed(2)})`,
      },
    });

    return { payment, attempt, duplicate: false };
  });
}

/**
 * Handles incoming SSLCommerz / Stripe webhooks with HMAC-SHA256 verification
 * and `PaymentWebhookEvent.eventId` idempotency.
 */
export async function handlePaymentWebhook(input: WebhookInput) {
  const provider = normalizeWebhookProvider(input.providerParam);

  if (!verifyWebhookSignature(input.rawBody, input.signatureHeader)) {
    throw new BillingHttpError(401, "Invalid webhook signature.");
  }

  const eventId =
    typeof input.payload.eventId === "string" ? input.payload.eventId : null;
  const eventType =
    typeof input.payload.eventType === "string"
      ? input.payload.eventType
      : "payment.succeeded";

  if (!eventId) {
    throw new BillingHttpError(400, "Webhook payload must include eventId.");
  }

  return prisma.$transaction(async (tx) => {
    const existingEvent = await tx.paymentWebhookEvent.findUnique({
      where: { eventId },
    });

    if (existingEvent && existingEvent.processedAt) {
      return { duplicate: true, event: existingEvent };
    }

    const paymentId =
      typeof input.payload.paymentId === "string"
        ? input.payload.paymentId
        : undefined;
    const providerTransactionId =
      typeof input.payload.providerTransactionId === "string"
        ? input.payload.providerTransactionId
        : undefined;

    const payment = paymentId
      ? await tx.payment.findUnique({ where: { id: paymentId } })
      : providerTransactionId
        ? await tx.payment.findUnique({ where: { providerTransactionId } })
        : null;

    if (!payment) {
      throw new BillingHttpError(404, "Referenced payment not found.");
    }

    const now = new Date();

    const updatedPayment = await tx.payment.update({
      where: { id: payment.id },
      data: {
        status: PaymentStatus.SUCCEEDED,
        paidAt: now,
        ...(providerTransactionId ? { providerTransactionId } : {}),
      },
    });

    const updatedInvoice = await tx.invoice.update({
      where: { id: payment.invoiceId },
      data: {
        status: InvoiceStatus.PAID,
        paidAt: now,
      },
    });

    await tx.paymentAttempt.create({
      data: {
        paymentId: payment.id,
        provider,
        status: PaymentStatus.SUCCEEDED,
        responsePayload: input.payload as Prisma.InputJsonValue,
      },
    });

    const webhookEvent = await tx.paymentWebhookEvent.create({
      data: {
        provider,
        eventId,
        eventType,
        signatureVerified: true,
        payload: input.payload as Prisma.InputJsonValue,
        processedAt: now,
      },
    });

    await tx.auditLog.create({
      data: {
        actorId: "WEBHOOK",
        actorName: provider,
        actorRole: Role.ADMIN,
        category: AuditCategory.BILLING,
        action: "PAYMENT_WEBHOOK_SUCCEEDED",
        targetEntity: "Payment",
        targetId: payment.id,
        severity: AuditSeverity.INFO,
        details: `Webhook ${eventId} (${provider}) marked payment ${payment.id} SUCCEEDED and invoice ${payment.invoiceId} PAID`,
      },
    });

    return {
      duplicate: false,
      payment: updatedPayment,
      invoice: updatedInvoice,
      event: webhookEvent,
    };
  });
}

/**
 * Processes an ADMIN-only Decimal refund for a succeeded payment and writes AuditLog.
 */
export async function refundPayment(input: RefundPaymentInput) {
  return prisma.$transaction(async (tx) => {
    const payment = await tx.payment.findUnique({
      where: { id: input.paymentId },
      include: {
        invoice: true,
        refunds: true,
      },
    });

    if (!payment) {
      throw new BillingHttpError(404, "Payment not found.");
    }

    if (payment.status !== PaymentStatus.SUCCEEDED) {
      throw new BillingHttpError(
        409,
        `Payment ${payment.id} cannot be refunded in status ${payment.status}.`
      );
    }

    const paymentAmount = new Prisma.Decimal(payment.amount);
    const refundAmount = input.amount
      ? new Prisma.Decimal(input.amount).toDecimalPlaces(
          2,
          Prisma.Decimal.ROUND_HALF_UP
        )
      : paymentAmount;

    if (refundAmount.lte(0)) {
      throw new BillingHttpError(400, "Refund amount must be positive.");
    }

    const alreadyRefunded = (payment.refunds ?? [])
      .filter((r) => r.status === RefundStatus.COMPLETED)
      .reduce(
        (acc, r) => acc.add(new Prisma.Decimal(r.amount)),
        new Prisma.Decimal("0.00")
      );

    const newTotalRefunded = alreadyRefunded.add(refundAmount);

    if (newTotalRefunded.gt(paymentAmount)) {
      throw new BillingHttpError(
        400,
        "Refund amount exceeds remaining refundable payment balance."
      );
    }

    const isFullRefund = newTotalRefunded.equals(paymentAmount);

    const refund = await tx.refund.create({
      data: {
        paymentId: payment.id,
        invoiceId: payment.invoiceId,
        amount: refundAmount,
        currency: payment.currency,
        reason: input.reason,
        status: RefundStatus.COMPLETED,
        processedByUserId: input.actor.id,
      },
    });

    const updatedPayment = await tx.payment.update({
      where: { id: payment.id },
      data: {
        status: isFullRefund ? PaymentStatus.REFUNDED : PaymentStatus.SUCCEEDED,
      },
    });

    const updatedInvoice = await tx.invoice.update({
      where: { id: payment.invoiceId },
      data: {
        status: isFullRefund
          ? InvoiceStatus.REFUNDED
          : InvoiceStatus.PARTIALLY_REFUNDED,
      },
    });

    await tx.auditLog.create({
      data: {
        actorId: input.actor.id,
        actorName: input.actor.name ?? input.actor.role,
        actorRole: input.actor.role,
        category: AuditCategory.BILLING,
        action: "PAYMENT_REFUNDED",
        targetEntity: "Refund",
        targetId: refund.id,
        severity: AuditSeverity.WARNING,
        details: `Refunded ${payment.currency} ${refundAmount.toFixed(2)} for payment ${payment.id}: ${input.reason}`,
      },
    });

    return {
      refund,
      payment: updatedPayment,
      invoice: updatedInvoice,
    };
  });
}
