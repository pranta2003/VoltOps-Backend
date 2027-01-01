import {
  AuditCategory,
  AuditSeverity,
  InvoiceStatus,
  Prisma,
  Role,
  SubscriptionStatus,
  WorkOrderStatus,
} from "@prisma/client";
import { prisma } from "../lib/prisma";
import {
  HYBRID_PLANS_BY_CODE,
  INSPECTION_FEE_BDT,
  PlanCode,
  getDefaultFlatRateItemForTrade,
  resolvePlanTier,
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
export interface WorkOrderInvoiceDraft {
  laborFee: number;
  extraPartsCost: number;
  subtotal: number;
  vatRate: number;
  vatAmount: number;
  totalAmount: number;
  status: InvoiceStatus;
  items: Array<{
    description: string;
    quantity: number;
    unitPrice: number;
    lineTotal: number;
  }>;
}

/**
 * Returns true if an InvoiceItem description represents a technician visit,
 * labor, inspection, or flat-rate service fee (as opposed to extra parts/equipment).
 */
export function isLaborOrVisitLineItem(description?: string | null): boolean {
  const lower = (description || "").toLowerCase();
  return (
    lower.includes("visit") ||
    lower.includes("labor") ||
    lower.includes("labour") ||
    lower.includes("inspection") ||
    lower.includes("flat-rate") ||
    lower.includes("diagnostic") ||
    lower.includes("service fee")
  );
}

const PREPAID_AMC_PLAN_CODES = new Set<PlanCode>(["PLAN_B", "PLAN_C", "PLAN_D"]);

/**
 * Resolves the canonical billing plan code (`PLAN_A`..`PLAN_D`) for a work order.
 * Normalizes aliases/casing via `resolvePlanTier()`, falls back to the customer's
 * active subscription plan code (or `hasActivePrepaidAmc` flag), and defaults to
 * `PLAN_A` (Pay-As-You-Go) when no active paid subscription exists.
 */
export function resolveEffectiveBillingPlan(params: {
  planCodeSnapshot?: string | null;
  activeSubPlanCode?: string | null;
  hasActivePrepaidAmc?: boolean;
}): PlanCode {
  if (params.planCodeSnapshot) {
    const resolvedSnapshot = resolvePlanTier(params.planCodeSnapshot);
    if (resolvedSnapshot) {
      return resolvedSnapshot.code;
    }
  }

  if (params.activeSubPlanCode) {
    const resolvedActive = resolvePlanTier(params.activeSubPlanCode);
    if (resolvedActive) {
      return resolvedActive.code;
    }
  }

  if (params.hasActivePrepaidAmc === true) {
    return "PLAN_B";
  }

  return "PLAN_A";
}

export function isPayAsYouGoPlan(params: {
  planCodeSnapshot?: string | null;
  activeSubPlanCode?: string | null;
  hasActivePrepaidAmc?: boolean;
}): boolean {
  return !PREPAID_AMC_PLAN_CODES.has(resolveEffectiveBillingPlan(params));
}

/**
 * Builds the deterministic itemized invoice draft for a completed WorkOrder:
 * - Pay-As-You-Go (PLAN_A or no active prepaid AMC): includes standard ৳350
 *   (or dispatcher-confirmed `laborFee`) Technician Visit / Labor Fee.
 * - Active Monthly AMC / Priority / Enterprise (PLAN_B / PLAN_C / PLAN_D):
 *   Visit / Labor Fee is ৳0 (covered by plan).
 * - Extra Parts / Equipment: added as a separate line item whenever extraPartsCost > 0.
 */
export function buildWorkOrderInvoiceDraft(workOrder: {
  orderNumber: string;
  planCodeSnapshot?: string | null;
  activeSubPlanCode?: string | null;
  hasActivePrepaidAmc?: boolean;
  laborFee?: number | null;
  extraPartsCost?: number | null;
  extraPartsDescription?: string | null;
}): WorkOrderInvoiceDraft {
  const isPayAsYouGo = isPayAsYouGoPlan({
    planCodeSnapshot: workOrder.planCodeSnapshot,
    activeSubPlanCode: workOrder.activeSubPlanCode,
    hasActivePrepaidAmc: workOrder.hasActivePrepaidAmc,
  });

  const rawLaborFee =
    isPayAsYouGo
      ? typeof workOrder.laborFee === "number" &&
        Number.isFinite(workOrder.laborFee) &&
        workOrder.laborFee >= 0
        ? workOrder.laborFee
        : INSPECTION_FEE_BDT
      : 0;

  const laborFeeDecimal = new Prisma.Decimal(rawLaborFee).toDecimalPlaces(
    2,
    Prisma.Decimal.ROUND_HALF_UP
  );
  const laborFee = Number(laborFeeDecimal.toFixed(2));

  const rawExtraParts =
    typeof workOrder.extraPartsCost === "number" &&
    Number.isFinite(workOrder.extraPartsCost) &&
    workOrder.extraPartsCost > 0
      ? workOrder.extraPartsCost
      : 0;

  const extraPartsDecimal = new Prisma.Decimal(rawExtraParts).toDecimalPlaces(
    2,
    Prisma.Decimal.ROUND_HALF_UP
  );
  const extraPartsCost = Number(extraPartsDecimal.toFixed(2));

  const items: WorkOrderInvoiceDraft["items"] = [];

  if (laborFee > 0) {
    items.push({
      description: `Technician Visit / Labor Fee (Pay-As-You-Go) — ${workOrder.orderNumber}`,
      quantity: 1,
      unitPrice: laborFee,
      lineTotal: laborFee,
    });
  }

  if (extraPartsCost > 0) {
    const desc = workOrder.extraPartsDescription?.trim();
    items.push({
      description: desc
        ? `Extra Parts / Equipment: ${desc} (${workOrder.orderNumber})`
        : `Extra Parts / Equipment (${workOrder.orderNumber})`,
      quantity: 1,
      unitPrice: extraPartsCost,
      lineTotal: extraPartsCost,
    });
  }

  const subtotalDecimal = laborFeeDecimal
    .add(extraPartsDecimal)
    .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  const subtotal = Number(subtotalDecimal.toFixed(2));
  const totalAmount = subtotal;
  const status = totalAmount > 0 ? InvoiceStatus.ISSUED : InvoiceStatus.PAID;

  return {
    laborFee,
    extraPartsCost,
    subtotal,
    vatRate: 0,
    vatAmount: 0,
    totalAmount,
    status,
    items,
  };
}

export interface InvoiceBreakdown {
  laborFee: number;
  extraPartsCost: number;
  subtotal: number;
  vatAmount: number;
  totalDue: number;
}

export function computeInvoiceBreakdown(inv: {
  subtotal: Prisma.Decimal | number | string;
  vatAmount: Prisma.Decimal | number | string;
  totalAmount: Prisma.Decimal | number | string;
  status: string;
  items?: Array<{
    description: string;
    lineTotal: Prisma.Decimal | number | string;
  }>;
}): InvoiceBreakdown {
  let laborFee = 0;
  let extraPartsCost = 0;

  for (const item of inv.items ?? []) {
    const amt = Number(item.lineTotal) || 0;
    if (isLaborOrVisitLineItem(item.description)) {
      laborFee += amt;
    } else {
      extraPartsCost += amt;
    }
  }

  const subtotal = Number(inv.subtotal) || 0;
  const vatAmount = Number(inv.vatAmount) || 0;
  const totalAmount = Number(inv.totalAmount) || 0;
  const isSettled = ["PAID", "VOID", "REFUNDED"].includes(inv.status);

  return {
    laborFee: Number(laborFee.toFixed(2)),
    extraPartsCost: Number(extraPartsCost.toFixed(2)),
    subtotal: Number(subtotal.toFixed(2)),
    vatAmount: Number(vatAmount.toFixed(2)),
    totalDue: isSettled ? 0 : Number(totalAmount.toFixed(2)),
  };
}

export function generateInvoiceTransactionId(paymentMethod: string): string {
  const method = paymentMethod.trim().toUpperCase();
  const stamp = Date.now().toString(36).toUpperCase();
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `TXN-${method}-${stamp}-${rand}`;
}

export const DIRECT_PAYMENT_METHODS = [
  "BKASH",
  "NAGAD",
  "ROCKET",
  "SSLCOMMERZ",
] as const;

export type DirectPaymentMethod = (typeof DIRECT_PAYMENT_METHODS)[number];

const SETTLED_INVOICE_STATUSES: InvoiceStatus[] = [
  InvoiceStatus.PAID,
  InvoiceStatus.VOID,
  InvoiceStatus.REFUNDED,
];

export function formatInvoicePayload(inv: any) {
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
    currency: inv.currency ?? BDT_CURRENCY,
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

/**
 * Computes total unpaid balance across ALL unpaid invoices for a customer
 * (or globally when customerId is omitted for admin/dispatcher views),
 * excluding PAID, VOID, and REFUNDED invoices.
 */
export async function computeCustomerOutstandingBalance(
  client: any,
  customerId?: string,
  fallbackInvoices?: Array<{ status: string; totalAmount: number }>
): Promise<number> {
  if (typeof client?.invoice?.aggregate === "function") {
    const agg = await client.invoice.aggregate({
      where: {
        ...(customerId ? { customerId } : {}),
        status: { notIn: SETTLED_INVOICE_STATUSES },
      },
      _sum: { totalAmount: true },
    });
    const raw = agg?._sum?.totalAmount;
    if (raw !== undefined && raw !== null) {
      return Number(new Prisma.Decimal(raw).toFixed(2));
    }
    return 0;
  }

  if (Array.isArray(fallbackInvoices)) {
    return Number(
      fallbackInvoices
        .filter((inv) => !SETTLED_INVOICE_STATUSES.includes(inv.status as InvoiceStatus))
        .reduce((sum, inv) => sum + (Number(inv.totalAmount) || 0), 0)
        .toFixed(2)
    );
  }

  return 0;
}

/**
 * Unified customer invoice payment handler supporting BKASH, NAGAD, ROCKET,
 * and SSLCOMMERZ. Enforces ownership (403), blocks double-pay (409), blocks
 * VOID/REFUNDED (400), updates Invoice + AuditLog atomically, recalculates
 * customer outstandingBalance, and returns a clean receipt payload.
 */
export async function payWorkOrderInvoice(
  client: any,
  params: {
    invoiceId: string;
    userId: string;
    userEmail?: string;
    paymentMethod: DirectPaymentMethod;
    payerReference?: string;
    transactionId?: string;
  }
) {
  const customer = await client.customerProfile.findUnique({
    where: { userId: params.userId },
    select: { id: true, user: { select: { name: true, email: true } } },
  });

  if (!customer) {
    throw new BillingHttpError(404, "Customer profile not found.");
  }

  const invoice = await client.invoice.findUnique({
    where: { id: params.invoiceId },
    include: { items: true },
  });

  if (!invoice) {
    throw new BillingHttpError(404, "Invoice not found.");
  }

  if (invoice.customerId !== customer.id) {
    throw new BillingHttpError(
      403,
      "You do not have permission to pay another customer's invoice."
    );
  }

  if (invoice.status === InvoiceStatus.PAID) {
    throw new BillingHttpError(
      409,
      `Invoice ${invoice.invoiceNumber} is already paid.`
    );
  }

  if (
    invoice.status === InvoiceStatus.VOID ||
    invoice.status === InvoiceStatus.REFUNDED
  ) {
    throw new BillingHttpError(
      400,
      `Invoice ${invoice.invoiceNumber} cannot be paid in ${invoice.status} status.`
    );
  }

  const txId =
    params.transactionId || generateInvoiceTransactionId(params.paymentMethod);
  const paidAt = new Date();

  const updated = await client.$transaction(async (tx: any) => {
    const paid = await tx.invoice.update({
      where: { id: invoice.id },
      data: {
        status: InvoiceStatus.PAID,
        paidAt,
        paymentMethod: params.paymentMethod,
        transactionId: txId,
        payerReference: params.payerReference ?? null,
      },
      include: { items: true },
    });

    await tx.auditLog.create({
      data: {
        actorId: params.userId,
        actorName:
          customer.user?.name ||
          customer.user?.email ||
          params.userEmail ||
          "Customer",
        actorRole: Role.CUSTOMER,
        category: AuditCategory.BILLING,
        action: "INVOICE_PAID",
        targetEntity: invoice.invoiceNumber,
        targetId: invoice.id,
        severity: AuditSeverity.INFO,
        details: `Customer paid ৳${Number(invoice.totalAmount).toFixed(2)} for Invoice ${invoice.invoiceNumber} via ${params.paymentMethod}${params.payerReference ? ` (Ref: ${params.payerReference})` : ""} (TX: ${txId})`,
      },
    });

    return paid;
  });

  const formatted = formatInvoicePayload(updated);
  const outstandingBalance = await computeCustomerOutstandingBalance(
    client,
    customer.id
  );

  return {
    invoice: formatted,
    transactionId: txId,
    outstandingBalance,
    receipt: {
      invoiceId: formatted.id,
      invoiceNumber: formatted.invoiceNumber,
      amountPaid: formatted.totalAmount,
      currency: formatted.currency,
      paymentMethod: params.paymentMethod,
      payerReference: params.payerReference ?? null,
      transactionId: txId,
      paidAt: formatted.paidAt ?? paidAt,
    },
  };
}

/**
 * Idempotently ensures an itemized Invoice exists for a completed WorkOrder
 * whenever it has a billable amount (Pay-As-You-Go visit fee or extra parts).
 */
export async function ensureWorkOrderInvoice(
  client: any,
  workOrder: {
    id: string;
    orderNumber: string;
    customerId: string;
    planCodeSnapshot?: string | null;
    activeSubPlanCode?: string | null;
    hasActivePrepaidAmc?: boolean;
    laborFee?: number | null;
    extraPartsCost?: number | null;
    extraPartsDescription?: string | null;
  }
) {
  if (
    typeof client?.invoice?.findUnique !== "function" ||
    typeof client?.invoice?.create !== "function"
  ) {
    return null;
  }

  const existing = await client.invoice.findUnique({
    where: { workOrderId: workOrder.id },
    include: { items: true },
  });

  let activeSubPlanCode = workOrder.activeSubPlanCode ?? null;
  const snapshotResolved = workOrder.planCodeSnapshot
    ? resolvePlanTier(workOrder.planCodeSnapshot)
    : null;

  if (
    !snapshotResolved &&
    activeSubPlanCode === null &&
    workOrder.hasActivePrepaidAmc === undefined &&
    typeof client?.customerSubscription?.findFirst === "function"
  ) {
    const activeSub = await client.customerSubscription.findFirst({
      where: {
        customerId: workOrder.customerId,
        status: SubscriptionStatus.ACTIVE,
      },
      include: { plan: { select: { code: true } } },
      orderBy: { createdAt: "desc" },
    });
    activeSubPlanCode = activeSub?.plan?.code ?? null;
  }

  const draft = buildWorkOrderInvoiceDraft({
    ...workOrder,
    activeSubPlanCode,
  });
  if (draft.totalAmount <= 0 || draft.items.length === 0) {
    return existing ?? null;
  }

  const now = new Date();

  if (existing) {
    if (
      existing.status === InvoiceStatus.DRAFT &&
      typeof client?.invoice?.update === "function"
    ) {
      if (typeof client?.invoiceItem?.deleteMany === "function") {
        await client.invoiceItem.deleteMany({ where: { invoiceId: existing.id } });
      }
      return client.invoice.update({
        where: { id: existing.id },
        data: {
          subtotal: draft.subtotal,
          vatRate: draft.vatRate,
          vatAmount: draft.vatAmount,
          totalAmount: draft.totalAmount,
          status: InvoiceStatus.ISSUED,
          issuedAt: now,
          items: {
            create: draft.items.map((item) => ({
              description: item.description,
              quantity: item.quantity,
              unitPrice: item.unitPrice,
              lineTotal: item.lineTotal,
            })),
          },
        },
        include: { items: true },
      });
    }
    return existing;
  }

  let invoiceNumber = buildInvoiceNumber(workOrder.orderNumber);
  if (typeof client?.invoice?.findFirst === "function") {
    const collision = await client.invoice.findFirst({
      where: { invoiceNumber },
      select: { id: true },
    });
    if (collision) {
      invoiceNumber = `${invoiceNumber}-${workOrder.id.slice(-4).toUpperCase()}`;
    }
  }

  return client.invoice.create({
    data: {
      invoiceNumber,
      workOrderId: workOrder.id,
      customerId: workOrder.customerId,
      currency: BDT_CURRENCY,
      subtotal: draft.subtotal,
      vatRate: draft.vatRate,
      vatAmount: draft.vatAmount,
      totalAmount: draft.totalAmount,
      status: draft.status,
      issuedAt: now,
      dueDate: new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000),
      items: {
        create: draft.items.map((item) => ({
          description: item.description,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          lineTotal: item.lineTotal,
        })),
      },
    },
    include: { items: true },
  });
}

/**
 * Reconciles existing UNPAID / ISSUED work-order invoices (such as legacy
 * `INV-EP-*` parts-only invoices) for Pay-As-You-Go customers where the
 * ৳350 Technician Visit / Labor Fee line item is missing.
 * Idempotent: never alters PAID/VOID/REFUNDED invoices and never double-adds labor.
 */
export async function reconcilePaygWorkOrderInvoices(
  client: any,
  customerId: string,
  knownActiveSubPlanCode?: string | null
): Promise<number> {
  if (
    typeof client?.invoice?.findMany !== "function" ||
    typeof client?.invoice?.update !== "function"
  ) {
    return 0;
  }

  let activeSubPlanCode = knownActiveSubPlanCode ?? null;
  if (
    knownActiveSubPlanCode === undefined &&
    typeof client?.customerSubscription?.findFirst === "function"
  ) {
    const activeSub = await client.customerSubscription.findFirst({
      where: {
        customerId,
        status: SubscriptionStatus.ACTIVE,
      },
      include: { plan: { select: { code: true } } },
      orderBy: { createdAt: "desc" },
    });
    activeSubPlanCode = activeSub?.plan?.code ?? null;
  }

  const unpaidInvoices = await client.invoice.findMany({
    where: {
      customerId,
      workOrderId: { not: null },
      status: { in: [InvoiceStatus.ISSUED, InvoiceStatus.DRAFT] },
    },
    include: {
      items: true,
      workOrder: {
        select: {
          id: true,
          orderNumber: true,
          planCodeSnapshot: true,
          laborFee: true,
          extraPartsCost: true,
          extraPartsDescription: true,
        },
      },
    },
  });

  if (!Array.isArray(unpaidInvoices) || unpaidInvoices.length === 0) {
    return 0;
  }

  let reconciledCount = 0;
  for (const inv of unpaidInvoices) {
    if (
      inv.status !== InvoiceStatus.ISSUED &&
      inv.status !== InvoiceStatus.DRAFT
    ) {
      continue;
    }

    const isPayg = isPayAsYouGoPlan({
      planCodeSnapshot: inv.workOrder?.planCodeSnapshot ?? null,
      activeSubPlanCode,
    });
    if (!isPayg) {
      continue;
    }

    const existingItems = Array.isArray(inv.items) ? inv.items : [];
    const hasLaborItem = existingItems.some((item: any) =>
      isLaborOrVisitLineItem(item?.description)
    );
    if (hasLaborItem) {
      continue;
    }

    const laborFee =
      typeof inv.workOrder?.laborFee === "number" &&
      Number.isFinite(inv.workOrder.laborFee) &&
      inv.workOrder.laborFee >= 0
        ? inv.workOrder.laborFee
        : INSPECTION_FEE_BDT;
    if (laborFee <= 0) {
      continue;
    }

    const orderLabel = inv.workOrder?.orderNumber || inv.invoiceNumber;
    const currentSubtotal = Number(inv.subtotal) || 0;
    const currentVatAmount = Number(inv.vatAmount) || 0;
    const newSubtotal = Number((currentSubtotal + laborFee).toFixed(2));
    const newTotalAmount = Number((newSubtotal + currentVatAmount).toFixed(2));

    await client.invoice.update({
      where: { id: inv.id },
      data: {
        subtotal: newSubtotal,
        totalAmount: newTotalAmount,
        items: {
          create: [
            {
              description: `Technician Visit / Labor Fee (Pay-As-You-Go) — ${orderLabel}`,
              quantity: 1,
              unitPrice: laborFee,
              lineTotal: laborFee,
            },
          ],
        },
      },
    });
    reconciledCount += 1;
  }

  return reconciledCount;
}

/**
 * Self-heals ANY already-completed work orders for a customer that have no
 * Invoice row yet (regardless of legacy/missing `planCodeSnapshot`), using
 * canonical plan normalization + active subscription fallback, and reconciles
 * any existing unpaid parts-only Pay-As-You-Go invoices.
 */
export async function backfillCustomerWorkOrderInvoices(
  client: any,
  customerId: string
): Promise<number> {
  let healedCount = 0;

  let activeSubPlanCode: string | null = null;
  if (typeof client?.customerSubscription?.findFirst === "function") {
    const activeSub = await client.customerSubscription.findFirst({
      where: {
        customerId,
        status: SubscriptionStatus.ACTIVE,
      },
      include: { plan: { select: { code: true } } },
      orderBy: { createdAt: "desc" },
    });
    activeSubPlanCode = activeSub?.plan?.code ?? null;
  }

  if (
    typeof client?.workOrder?.findMany === "function" &&
    typeof client?.invoice?.create === "function"
  ) {
    const uninvoicedCompleted = await client.workOrder.findMany({
      where: {
        customerId,
        status: WorkOrderStatus.COMPLETED,
        invoice: { is: null },
      },
      select: {
        id: true,
        orderNumber: true,
        customerId: true,
        planCodeSnapshot: true,
        laborFee: true,
        extraPartsCost: true,
        extraPartsDescription: true,
      },
    });

    if (Array.isArray(uninvoicedCompleted)) {
      for (const wo of uninvoicedCompleted) {
        const created = await ensureWorkOrderInvoice(client, {
          ...wo,
          activeSubPlanCode,
        });
        if (created) healedCount += 1;
      }
    }
  }

  healedCount += await reconcilePaygWorkOrderInvoices(
    client,
    customerId,
    activeSubPlanCode
  );
  return healedCount;
}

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
