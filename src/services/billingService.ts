import {
  AuditCategory,
  AuditSeverity,
  InvoiceStatus,
  Prisma,
  Role,
} from "@prisma/client";
import { prisma } from "../lib/prisma";
import {
  HYBRID_PLANS_BY_CODE,
  INSPECTION_FEE_BDT,
  PlanCode,
  getDefaultFlatRateItemForTrade,
} from "../constants/pricingCatalog";

export const BDT_CURRENCY = "BDT";
export const VAT_RATE = new Prisma.Decimal("0.0500");

/**
 * Applies plan-specific flat-rate task discount using deterministic Decimal math.
 * PLAN_B (Office Care AMC) receives a 10% discount on Flat-Rate Price Book tasks.
 */
export function applyFlatRateDiscount(
  amount: string | number | Prisma.Decimal,
  planCode?: string | null
): Prisma.Decimal {
  const base = new Prisma.Decimal(amount).toDecimalPlaces(
    2,
    Prisma.Decimal.ROUND_HALF_UP
  );
  if (!planCode || !(planCode in HYBRID_PLANS_BY_CODE)) {
    return base;
  }
  const discountPercent =
    HYBRID_PLANS_BY_CODE[planCode as PlanCode].flatRateDiscountPercent;
  if (discountPercent <= 0) {
    return base;
  }
  const multiplier = new Prisma.Decimal(100 - discountPercent).div(100);
  return base.mul(multiplier).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

export class BillingHttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface BillingLineItemInput {
  description: string;
  quantity: number;
  unitPrice: string | Prisma.Decimal;
}

export interface ComputedLineItem {
  description: string;
  quantity: number;
  unitPrice: Prisma.Decimal;
  lineTotal: Prisma.Decimal;
}

export interface InvoiceTotals {
  currency: string;
  vatRate: Prisma.Decimal;
  subtotal: Prisma.Decimal;
  vatAmount: Prisma.Decimal;
  totalAmount: Prisma.Decimal;
  items: ComputedLineItem[];
}

export interface GenerateInvoiceOptions {
  idempotent?: boolean;
  status?: InvoiceStatus;
  actorId?: string;
  actorName?: string;
  actorRole?: Role;
  dueDate?: Date;
}

/**
 * Deterministic Decimal math for BDT invoices with 5% VAT.
 * Never uses JS floating-point `number` for currency arithmetic.
 */
export function calculateInvoiceTotals(
  items: BillingLineItemInput[]
): InvoiceTotals {
  if (!items || items.length === 0) {
    throw new BillingHttpError(400, "At least one invoice item is required.");
  }

  let subtotal = new Prisma.Decimal("0.00");
  const computedItems: ComputedLineItem[] = [];

  for (const item of items) {
    if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
      throw new BillingHttpError(400, "Item quantity must be a positive integer.");
    }

    const unitPrice = new Prisma.Decimal(item.unitPrice).toDecimalPlaces(
      2,
      Prisma.Decimal.ROUND_HALF_UP
    );

    if (unitPrice.isNegative()) {
      throw new BillingHttpError(400, "Item unitPrice cannot be negative.");
    }

    const lineTotal = unitPrice
      .mul(item.quantity)
      .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

    subtotal = subtotal.add(lineTotal);
    computedItems.push({
      description: item.description,
      quantity: item.quantity,
      unitPrice,
      lineTotal,
    });
  }

  subtotal = subtotal.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  const vatAmount = subtotal
    .mul(VAT_RATE)
    .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  const totalAmount = subtotal
    .add(vatAmount)
    .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

  return {
    currency: BDT_CURRENCY,
    vatRate: VAT_RATE,
    subtotal,
    vatAmount,
    totalAmount,
    items: computedItems,
  };
}

function buildInvoiceNumber(orderNumber?: string | null): string {
  if (orderNumber && orderNumber.startsWith("WO-")) {
    return `INV-${orderNumber.slice(3)}`;
  }
  return `INV-${Date.now().toString().slice(-6)}`;
}

/**
 * Generates an invoice for a work order inside a single database transaction.
 * Enforces unique `workOrderId` (returns existing if `idempotent: true`, else throws 409)
 * and writes an AuditLog entry.
 */
export async function generateInvoiceForWorkOrder(
  workOrderId: string,
  items?: BillingLineItemInput[],
  options: GenerateInvoiceOptions = {}
) {
  return prisma.$transaction(async (tx) => {
    const existing = await tx.invoice.findUnique({
      where: { workOrderId },
      include: { items: true },
    });

    if (existing) {
      if (options.idempotent) {
        return existing;
      }
      throw new BillingHttpError(
        409,
        `Invoice already exists for work order ${workOrderId}.`
      );
    }

    const workOrder = await tx.workOrder.findUnique({
      where: { id: workOrderId },
    });

    if (!workOrder) {
      throw new BillingHttpError(404, "Work order not found.");
    }

    const buildDefaultFairBillingItems = (): BillingLineItemInput[] => {
      const task = getDefaultFlatRateItemForTrade(workOrder.category);
      const planCode = workOrder.planCodeSnapshot;
      const taskUnitPrice = applyFlatRateDiscount(task.flatRateBdt, planCode);

      if (planCode === "PLAN_A") {
        return [
          {
            description: `Inspection / Visit Fee — ${workOrder.orderNumber} (Pay-As-You-Go)`,
            quantity: 1,
            unitPrice: new Prisma.Decimal(INSPECTION_FEE_BDT).toFixed(2),
          },
          {
            description: `Flat-Rate Task (${task.code}): ${task.taskName} — ${workOrder.orderNumber}`,
            quantity: 1,
            unitPrice: taskUnitPrice.toFixed(2),
          },
        ];
      }

      if (planCode === "PLAN_B") {
        return [
          {
            description: `Flat-Rate Task (${task.code}, 10% Office Care AMC Discount): ${task.taskName} — ${workOrder.orderNumber}`,
            quantity: 1,
            unitPrice: taskUnitPrice.toFixed(2),
          },
        ];
      }

      return [
        {
          description: `Flat-Rate Task (${task.code}): ${task.taskName} — ${workOrder.orderNumber}`,
          quantity: 1,
          unitPrice: taskUnitPrice.toFixed(2),
        },
      ];
    };

    const effectiveItems: BillingLineItemInput[] =
      items && items.length > 0 ? items : buildDefaultFairBillingItems();

    const totals = calculateInvoiceTotals(effectiveItems);
    const status = options.status ?? InvoiceStatus.ISSUED;
    const now = new Date();
    const issuedAt = status === InvoiceStatus.ISSUED ? now : null;
    const dueDate =
      options.dueDate ?? new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000);

    const invoice = await tx.invoice.create({
      data: {
        invoiceNumber: buildInvoiceNumber(workOrder.orderNumber),
        workOrderId: workOrder.id,
        customerId: workOrder.customerId,
        currency: totals.currency,
        subtotal: totals.subtotal,
        vatRate: totals.vatRate,
        vatAmount: totals.vatAmount,
        totalAmount: totals.totalAmount,
        status,
        issuedAt,
        dueDate,
        items: {
          create: totals.items.map((item) => ({
            description: item.description,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            lineTotal: item.lineTotal,
          })),
        },
      },
      include: {
        items: true,
      },
    });

    await tx.auditLog.create({
      data: {
        actorId: options.actorId ?? "SYSTEM",
        actorName: options.actorName ?? "System",
        actorRole: options.actorRole ?? Role.ADMIN,
        category: AuditCategory.BILLING,
        action: "INVOICE_CREATED",
        targetEntity: "Invoice",
        targetId: invoice.id,
        severity: AuditSeverity.INFO,
        details: `Created ${invoice.invoiceNumber} for workOrder ${workOrder.id} (${totals.currency} ${totals.totalAmount.toFixed(2)})`,
      },
    });

    return invoice;
  });
}

/**
 * Replaces line items on a DRAFT invoice.
 * Blocks any modification once `Invoice.status !== "DRAFT"` (immutable issued line items).
 */
export async function updateDraftInvoiceItems(
  invoiceId: string,
  items: BillingLineItemInput[],
  actor: { id: string; name?: string; role: Role }
) {
  return prisma.$transaction(async (tx) => {
    const invoice = await tx.invoice.findUnique({
      where: { id: invoiceId },
      include: { items: true },
    });

    if (!invoice) {
      throw new BillingHttpError(404, "Invoice not found.");
    }

    if (invoice.status !== InvoiceStatus.DRAFT) {
      throw new BillingHttpError(
        409,
        `Invoice ${invoice.invoiceNumber} is ${invoice.status}; line items are immutable once issued.`
      );
    }

    const totals = calculateInvoiceTotals(items);

    await tx.invoiceItem.deleteMany({
      where: { invoiceId: invoice.id },
    });

    const updated = await tx.invoice.update({
      where: { id: invoice.id },
      data: {
        subtotal: totals.subtotal,
        vatRate: totals.vatRate,
        vatAmount: totals.vatAmount,
        totalAmount: totals.totalAmount,
        items: {
          create: totals.items.map((item) => ({
            description: item.description,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            lineTotal: item.lineTotal,
          })),
        },
      },
      include: { items: true },
    });

    await tx.auditLog.create({
      data: {
        actorId: actor.id,
        actorName: actor.name ?? actor.role,
        actorRole: actor.role,
        category: AuditCategory.BILLING,
        action: "INVOICE_ITEMS_UPDATED",
        targetEntity: "Invoice",
        targetId: invoice.id,
        severity: AuditSeverity.INFO,
        details: `Updated DRAFT invoice ${invoice.invoiceNumber} items (${totals.currency} ${totals.totalAmount.toFixed(2)})`,
      },
    });

    return updated;
  });
}
