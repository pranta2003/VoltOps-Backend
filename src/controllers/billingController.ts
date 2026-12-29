import { Request, Response, NextFunction } from "express";
import {
  AuditCategory,
  AuditSeverity,
  InvoiceStatus,
  PaymentProvider,
  Role,
} from "@prisma/client";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import {
  buildPaginatedResponse,
  parsePagination,
} from "../utils/pagination";
import {
  BillingHttpError,
  backfillCustomerWorkOrderInvoices,
  computeInvoiceBreakdown,
  generateInvoiceForWorkOrder,
  generateInvoiceTransactionId,
  updateDraftInvoiceItems,
} from "../services/billingService";
import {
  handlePaymentWebhook,
  initiatePayment,
  refundPayment,
} from "../services/paymentService";

const lineItemSchema = z.object({
  description: z.string().min(1, "Item description is required."),
  quantity: z.number().int().positive("Quantity must be a positive integer."),
  unitPrice: z
    .union([z.string(), z.number()])
    .transform((val) => String(val))
    .refine(
      (val) => /^\d+(\.\d{1,2})?$/.test(val) && Number(val) >= 0,
      "unitPrice must be a valid non-negative decimal with up to 2 decimal places."
    ),
});

const createInvoiceSchema = z.object({
  workOrderId: z.string().min(1, "workOrderId is required."),
  status: z.enum([InvoiceStatus.DRAFT, InvoiceStatus.ISSUED]).optional(),
  items: z.array(lineItemSchema).min(1, "At least one item is required."),
});

const updateInvoiceItemsSchema = z.object({
  items: z.array(lineItemSchema).min(1, "At least one item is required."),
});

const initiatePaymentSchema = z.object({
  invoiceId: z.string().min(1, "invoiceId is required."),
  provider: z.nativeEnum(PaymentProvider),
  idempotencyKey: z.string().min(1, "idempotencyKey is required."),
});

const refundPaymentSchema = z.object({
  amount: z
    .union([z.string(), z.number()])
    .transform((val) => String(val))
    .refine(
      (val) => /^\d+(\.\d{1,2})?$/.test(val) && Number(val) > 0,
      "amount must be a positive decimal with up to 2 decimal places."
    )
    .optional(),
  reason: z.string().min(1, "Refund reason is required."),
});

const payInvoiceDirectSchema = z.object({
  paymentMethod: z.enum(["BKASH", "NAGAD", "ROCKET", "SSLCOMMERZ"]),
  payerReference: z.string().trim().max(120).optional(),
  transactionId: z.string().trim().min(2).max(120).optional(),
});

function formatInvoicePayload(inv: any) {
  const items = Array.isArray(inv.items)
    ? inv.items.map((item: any) => ({
        id: item.id,
        description: item.description,
        quantity: item.quantity,
        unitPrice: Number(item.unitPrice),
        lineTotal: Number(item.lineTotal),
      }))
    : [];
  const breakdown = computeInvoiceBreakdown({
    subtotal: inv.subtotal,
    vatAmount: inv.vatAmount,
    totalAmount: inv.totalAmount,
    status: inv.status,
    items,
  });

  return {
    id: inv.id,
    invoiceNumber: inv.invoiceNumber,
    workOrderId: inv.workOrderId ?? null,
    workOrderCode: inv.workOrder?.orderNumber ?? null,
    requestCode: inv.workOrder?.serviceRequest?.trackingNumber ?? null,
    problemTitle: inv.workOrder?.serviceRequest?.problemTitle ?? null,
    customerId: inv.customerId,
    currency: inv.currency ?? "BDT",
    subtotal: Number(inv.subtotal),
    vatRate: Number(inv.vatRate),
    vatAmount: Number(inv.vatAmount),
    totalAmount: Number(inv.totalAmount),
    status: inv.status,
    issuedAt: inv.issuedAt ?? null,
    paidAt: inv.paidAt ?? null,
    dueDate: inv.dueDate ?? null,
    paymentMethod: inv.paymentMethod ?? null,
    transactionId: inv.transactionId ?? null,
    payerReference: inv.payerReference ?? null,
    createdAt: inv.createdAt,
    items,
    breakdown,
    payments: inv.payments ?? [],
  };
}

function handleBillingError(err: unknown, res: Response, next: NextFunction) {
  if (err instanceof BillingHttpError) {
    return res.status(err.status).json({ error: err.message });
  }
  return next(err);
}

/**
 * GET /api/invoices
 * Paginated list of invoices, filterable by `status`.
 * CUSTOMER sees only their own invoices; ADMIN / DISPATCHER see all.
 */
export async function listInvoices(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const user = req.user!;
    const { page, limit, skip, sortBy, sortOrder } = parsePagination(
      req.query as Record<string, unknown>,
      ["createdAt", "issuedAt", "totalAmount", "status"],
      "createdAt"
    );

    const statusParam =
      typeof req.query.status === "string" ? req.query.status : undefined;
    if (
      statusParam &&
      !Object.values(InvoiceStatus).includes(statusParam as InvoiceStatus)
    ) {
      return res.status(400).json({ error: `Invalid invoice status: ${statusParam}` });
    }

    const where: Record<string, unknown> = {};
    if (statusParam) {
      where.status = statusParam as InvoiceStatus;
    }

    if (user.role === Role.CUSTOMER) {
      const customerProfile = await prisma.customerProfile.findUnique({
        where: { userId: user.userId },
      });
      if (!customerProfile) {
        return res.status(404).json({ error: "Customer profile not found." });
      }
      where.customerId = customerProfile.id;

      // Self-heal any completed signed-off work orders missing an Invoice row
      await backfillCustomerWorkOrderInvoices(prisma, customerProfile.id);
    }

    const [invoices, total] = await Promise.all([
      prisma.invoice.findMany({
        where,
        skip,
        take: limit,
        orderBy: { [sortBy]: sortOrder },
        include: {
          items: true,
          payments: true,
          workOrder: {
            select: {
              id: true,
              orderNumber: true,
              category: true,
              extraPartsCost: true,
              extraPartsDescription: true,
              serviceRequest: {
                select: {
                  trackingNumber: true,
                  problemTitle: true,
                },
              },
            },
          },
        },
      }),
      prisma.invoice.count({ where }),
    ]);

    const formatted = invoices.map((inv) => formatInvoicePayload(inv));
    const outstandingBalance = Number(
      formatted
        .filter((inv) => !["PAID", "VOID", "REFUNDED"].includes(inv.status))
        .reduce((sum, inv) => sum + inv.totalAmount, 0)
        .toFixed(2)
    );

    return res.json({
      ...buildPaginatedResponse(formatted, total, page, limit),
      invoices: formatted,
      outstandingBalance,
    });
  } catch (err) {
    return handleBillingError(err, res, next);
  }
}

/**
 * POST /api/invoices/:id/pay (and PATCH /api/invoices/:id/pay)
 * CUSTOMER — pays their own unpaid invoice via BKASH, NAGAD, ROCKET, or SSLCOMMERZ.
 */
export async function payInvoice(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const parsed = payInvoiceDirectSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || "Invalid payment payload.",
        details: parsed.error.flatten(),
      });
    }

    const user = req.user!;
    const { id } = req.params;
    const customer = await prisma.customerProfile.findUnique({
      where: { userId: user.userId },
      select: { id: true, user: { select: { name: true, email: true } } },
    });

    if (!customer) {
      return res.status(404).json({ error: "Customer profile not found." });
    }

    const invoice = await prisma.invoice.findUnique({
      where: { id },
      include: { items: true },
    });

    if (!invoice) {
      return res.status(404).json({ error: "Invoice not found." });
    }

    if (invoice.customerId !== customer.id) {
      return res.status(403).json({
        error: "You do not have permission to pay another customer's invoice.",
      });
    }

    if (invoice.status === InvoiceStatus.PAID) {
      return res.status(409).json({
        error: `Invoice ${invoice.invoiceNumber} is already paid.`,
      });
    }

    if (
      invoice.status === InvoiceStatus.VOID ||
      invoice.status === InvoiceStatus.REFUNDED
    ) {
      return res.status(400).json({
        error: `Invoice ${invoice.invoiceNumber} cannot be paid in ${invoice.status} status.`,
      });
    }

    const { paymentMethod, payerReference, transactionId } = parsed.data;
    const txId = transactionId || generateInvoiceTransactionId(paymentMethod);
    const paidAt = new Date();

    const updated = await prisma.$transaction(async (tx) => {
      const paid = await tx.invoice.update({
        where: { id: invoice.id },
        data: {
          status: InvoiceStatus.PAID,
          paidAt,
          paymentMethod,
          transactionId: txId,
          payerReference: payerReference ?? null,
        },
        include: { items: true },
      });

      await tx.auditLog.create({
        data: {
          actorId: user.userId,
          actorName: customer.user?.name || customer.user?.email || user.email || "Customer",
          actorRole: Role.CUSTOMER,
          category: AuditCategory.BILLING,
          action: "INVOICE_PAID",
          targetEntity: invoice.invoiceNumber,
          targetId: invoice.id,
          severity: AuditSeverity.INFO,
          details: `Customer paid ৳${Number(invoice.totalAmount).toFixed(2)} for Invoice ${invoice.invoiceNumber} via ${paymentMethod}${payerReference ? ` (Ref: ${payerReference})` : ""} (TX: ${txId})`,
        },
      });

      return paid;
    });

    const formatted = formatInvoicePayload(updated);
    return res.status(200).json({
      invoice: formatted,
      transactionId: txId,
      receipt: {
        invoiceId: formatted.id,
        invoiceNumber: formatted.invoiceNumber,
        amountPaid: formatted.totalAmount,
        currency: formatted.currency,
        paymentMethod,
        payerReference: payerReference ?? null,
        transactionId: txId,
        paidAt: formatted.paidAt ?? paidAt,
      },
    });
  } catch (err) {
    return handleBillingError(err, res, next);
  }
}

/**
 * GET /api/invoices/:id
 * Returns invoice with `items` and `payments`. Enforces customer ownership.
 */
export async function getInvoiceById(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const user = req.user!;
    const invoice = await prisma.invoice.findUnique({
      where: { id: req.params.id },
      include: {
        items: true,
        payments: {
          include: { attempts: true },
        },
        refunds: true,
        customer: {
          select: { id: true, userId: true, companyName: true },
        },
      },
    });

    if (!invoice) {
      return res.status(404).json({ error: "Invoice not found." });
    }

    if (
      user.role === Role.CUSTOMER &&
      invoice.customer.userId !== user.userId
    ) {
      return res
        .status(403)
        .json({ error: "You are not allowed to view another customer's invoice." });
    }

    return res.json({ invoice });
  } catch (err) {
    return handleBillingError(err, res, next);
  }
}

/**
 * POST /api/invoices
 * ADMIN / DISPATCHER — creates an invoice for a work order in BDT + 5% VAT.
 */
export async function createInvoice(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const parsed = createInvoiceSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || "Invalid invoice payload.",
      });
    }

    const user = req.user!;
    const invoice = await generateInvoiceForWorkOrder(
      parsed.data.workOrderId,
      parsed.data.items,
      {
        status: parsed.data.status ?? InvoiceStatus.ISSUED,
        actorId: user.userId,
        actorName: user.email,
        actorRole: user.role as Role,
      }
    );

    return res.status(201).json({ invoice });
  } catch (err) {
    return handleBillingError(err, res, next);
  }
}

/**
 * PATCH /api/invoices/:id/items
 * ADMIN / DISPATCHER — updates line items on a DRAFT invoice (blocked once ISSUED/PAID).
 */
export async function patchInvoiceItems(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const parsed = updateInvoiceItemsSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || "Invalid invoice items payload.",
      });
    }

    const user = req.user!;
    const invoice = await updateDraftInvoiceItems(
      req.params.id,
      parsed.data.items,
      {
        id: user.userId,
        name: user.email,
        role: user.role as Role,
      }
    );

    return res.json({ invoice });
  } catch (err) {
    return handleBillingError(err, res, next);
  }
}

/**
 * POST /api/payments/initiate
 * CUSTOMER / ADMIN — initiates an idempotent payment for an invoice.
 */
export async function initiateInvoicePayment(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const parsed = initiatePaymentSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || "Invalid payment payload.",
      });
    }

    const user = req.user!;
    const result = await initiatePayment({
      invoiceId: parsed.data.invoiceId,
      provider: parsed.data.provider,
      idempotencyKey: parsed.data.idempotencyKey,
      actor: {
        id: user.userId,
        role: user.role as Role,
        name: user.email,
      },
    });

    return res.status(result.duplicate ? 200 : 201).json(result);
  } catch (err) {
    return handleBillingError(err, res, next);
  }
}

/**
 * POST /api/payments/webhooks/:provider
 * Public webhook endpoint with HMAC-SHA256 signature verification and eventId idempotency.
 */
export async function processPaymentWebhook(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const signatureHeader =
      (req.headers["x-webhook-signature"] as string | undefined) ||
      (req.headers["stripe-signature"] as string | undefined) ||
      (req.headers["x-sslcommerz-signature"] as string | undefined);

    const payload =
      req.body && typeof req.body === "object"
        ? (req.body as Record<string, unknown>)
        : {};
    const rawBody = JSON.stringify(payload);

    const result = await handlePaymentWebhook({
      providerParam: req.params.provider,
      signatureHeader,
      rawBody,
      payload,
    });

    return res.status(200).json(result);
  } catch (err) {
    return handleBillingError(err, res, next);
  }
}

/**
 * POST /api/payments/:id/refund
 * ADMIN only — Decimal refund with AuditLog.
 */
export async function refundInvoicePayment(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const parsed = refundPaymentSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || "Invalid refund payload.",
      });
    }

    const user = req.user!;
    const result = await refundPayment({
      paymentId: req.params.id,
      amount: parsed.data.amount,
      reason: parsed.data.reason,
      actor: {
        id: user.userId,
        role: user.role as Role,
        name: user.email,
      },
    });

    return res.status(200).json(result);
  } catch (err) {
    return handleBillingError(err, res, next);
  }
}
