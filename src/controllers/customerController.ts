import https from "https";
import { Request, Response, NextFunction } from "express";
import {
  AuditCategory,
  AuditSeverity,
  PrismaClient,
  Role,
  SubscriptionStatus,
  AssetStatus,
} from "@prisma/client";
import { z } from "zod";
import { canonicalTradeSchema } from "../constants/trades";
import {
  backfillCustomerWorkOrderInvoices,
  computeInvoiceBreakdown,
  generateInvoiceTransactionId,
} from "../services/billingService";
import {
  PLAN_BASE_PRICE_BY_CODE,
  PlanCode,
  getPlanSlaLabel,
  resolvePlanTier,
} from "../constants/pricingCatalog";
import { parsePagination, buildPaginatedResponse } from "../utils/pagination";
import { getCache, setCache, deleteCache } from "../lib/redis";
import { notifyUsersByRole } from "../services/notificationService";

const prisma = new PrismaClient();

export async function getCustomerSubscription(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const userId = req.user!.userId;
    const role = req.user!.role;

    const whereClause =
      role === "CUSTOMER"
        ? { userId }
        : req.query.customerId
          ? { id: String(req.query.customerId) }
          : { userId };

    let knownCustomerId =
      role !== "CUSTOMER" && req.query.customerId
        ? String(req.query.customerId)
        : null;

    if (!knownCustomerId) {
      const profile = await prisma.customerProfile.findFirst({
        where: whereClause,
        select: { id: true },
      });
      if (!profile) {
        return res.status(404).json({ error: "Customer profile not found." });
      }
      knownCustomerId = profile.id;
    }

    const cacheKey = `sub:${knownCustomerId}`;
    const cached = await getCache<Record<string, unknown>>(cacheKey);
    if (cached) {
      return res.json(cached);
    }

    const customer = await prisma.customerProfile.findFirst({
      where: { id: knownCustomerId },
      include: {
        subscriptions: {
          where: { status: SubscriptionStatus.ACTIVE },
          orderBy: { createdAt: "desc" },
          take: 1,
          include: {
            plan: true,
            visitAllowance: {
              include: {
                usageLedger: {
                  orderBy: { createdAt: "desc" },
                  take: 20,
                },
              },
            },
          },
        },
      },
    });

    if (!customer) {
      return res.status(404).json({ error: "Customer profile not found." });
    }

    const activeSub = customer.subscriptions[0] ?? null;
    if (!activeSub) {
      return res.status(404).json({ error: "No active subscription found." });
    }

    const isPlanD = activeSub.plan.code === "PLAN_D";
    const isPayAsYouGo = activeSub.plan.code === "PLAN_A";
    const isUnlimited =
      isPayAsYouGo || (isPlanD && activeSub.customIncludedVisits === null);

    const includedVisits = isUnlimited
      ? null
      : activeSub.visitAllowance?.includedVisits ??
        activeSub.customIncludedVisits ??
        activeSub.plan.includedVisits ??
        0;

    const serviceRequestCount = await prisma.serviceRequest.count({
      where: {
        customerId: customer.id,
        createdAt: { gte: activeSub.currentPeriodStart },
      },
    });
    const consumedVisits = Math.max(
      activeSub.visitAllowance?.consumedVisits ?? 0,
      serviceRequestCount
    );
    const remainingVisits =
      isUnlimited || includedVisits === null
        ? null
        : Math.max(0, includedVisits - consumedVisits);

    const payload = {
      customerId: customer.id,
      companyName: customer.companyName,
      subscription: {
        id: activeSub.id,
        status: activeSub.status,
        startDate: activeSub.startDate,
        renewalDate: activeSub.renewalDate,
        currentPeriodStart: activeSub.currentPeriodStart,
        currentPeriodEnd: activeSub.currentPeriodEnd,
        plan: activeSub.plan,
        ...(isPlanD
          ? {
              customIncludedVisits: activeSub.customIncludedVisits,
              customArrivalSlaMinutes: activeSub.customArrivalSlaMinutes,
              customOperatingHours: activeSub.customOperatingHours,
            }
          : {}),
        visitAllowance: activeSub.visitAllowance
          ? {
              id: activeSub.visitAllowance.id,
              periodStart: activeSub.visitAllowance.periodStart,
              periodEnd: activeSub.visitAllowance.periodEnd,
              isUnlimited,
              includedVisits,
              consumedVisits,
              remainingVisits,
              recentLedger: activeSub.visitAllowance.usageLedger,
            }
          : null,
      },
    };

    await setCache(cacheKey, payload, 60);

    return res.json(payload);
  } catch (err) {
    next(err);
  }
}

export const createAssetSchema = z.object({
  name: z.string().min(2).max(120),
  tagNumber: z.string().min(2).max(60),
  category: canonicalTradeSchema,
  location: z.string().min(2).max(200),
  installedDate: z.string().datetime().optional(),
});

export const updateAssetSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  category: canonicalTradeSchema.optional(),
  location: z.string().min(2).max(200).optional(),
  installedDate: z.string().datetime().optional(),
  status: z.nativeEnum(AssetStatus).optional(),
});

export async function getCustomerAssets(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const userId = req.user!.userId;
    const role = req.user!.role;
    const { page, limit, skip, sortBy, sortOrder } = parsePagination(
      req.query as Record<string, unknown>,
      ["createdAt", "name", "tagNumber"]
    );

    const where: Record<string, unknown> = {};

    if (role === "CUSTOMER") {
      const customer = await prisma.customerProfile.findUnique({
        where: { userId },
        select: { id: true },
      });
      if (!customer) {
        return res.status(404).json({ error: "Customer profile not found." });
      }
      where.customerId = customer.id;
    } else if (req.query.customerId) {
      where.customerId = String(req.query.customerId);
    }

    if (req.query.category) {
      where.category = String(req.query.category);
    }
    if (req.query.status) {
      where.status = String(req.query.status);
    }

    const [assets, total] = await Promise.all([
      prisma.customerAsset.findMany({
        where,
        skip,
        take: limit,
        orderBy: { [sortBy]: sortOrder },
      }),
      prisma.customerAsset.count({ where }),
    ]);

    return res.json(buildPaginatedResponse(assets, total, page, limit));
  } catch (err) {
    next(err);
  }
}

export async function createCustomerAsset(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const userId = req.user!.userId;
    const role = req.user!.role;

    let customerId: string;
    if (role === "CUSTOMER") {
      const customer = await prisma.customerProfile.findUnique({
        where: { userId },
        select: { id: true },
      });
      if (!customer) {
        return res.status(404).json({ error: "Customer profile not found." });
      }
      customerId = customer.id;
    } else {
      if (!req.body.customerId) {
        return res.status(400).json({ error: "customerId is required." });
      }
      customerId = String(req.body.customerId);
    }

    const existing = await prisma.customerAsset.findUnique({
      where: { tagNumber: req.body.tagNumber },
    });
    if (existing) {
      return res.status(409).json({
        error: `Asset with tagNumber '${req.body.tagNumber}' already exists.`,
      });
    }

    const asset = await prisma.customerAsset.create({
      data: {
        customerId,
        name: req.body.name,
        tagNumber: req.body.tagNumber,
        category: req.body.category,
        location: req.body.location,
        installedDate: req.body.installedDate
          ? new Date(req.body.installedDate)
          : undefined,
      },
    });

    return res.status(201).json({ asset });
  } catch (err) {
    next(err);
  }
}

export async function updateCustomerAsset(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { id } = req.params;
    const userId = req.user!.userId;
    const role = req.user!.role;

    const asset = await prisma.customerAsset.findUnique({
      where: { id },
    });
    if (!asset) {
      return res.status(404).json({ error: "Asset not found." });
    }

    if (role === "CUSTOMER") {
      const customer = await prisma.customerProfile.findUnique({
        where: { userId },
        select: { id: true },
      });
      if (!customer || asset.customerId !== customer.id) {
        return res.status(403).json({
          error: "You do not have permission to modify this asset.",
        });
      }
    }

    const updated = await prisma.customerAsset.update({
      where: { id },
      data: {
        ...(req.body.name !== undefined ? { name: req.body.name } : {}),
        ...(req.body.category !== undefined ? { category: req.body.category } : {}),
        ...(req.body.location !== undefined ? { location: req.body.location } : {}),
        ...(req.body.installedDate !== undefined
          ? { installedDate: new Date(req.body.installedDate) }
          : {}),
        ...(req.body.status !== undefined ? { status: req.body.status } : {}),
      },
    });

    return res.json({ asset: updated });
  } catch (err) {
    next(err);
  }
}

const ALLOWED_PAYMENT_METHODS = [
  "NONE",
  "BKASH",
  "NAGAD",
  "SSLCOMMERZ",
  "CARD",
] as const;

export const activateSubscriptionSchema = z.object({
  plan: z.string().min(1, "plan is required"),
  billingCycle: z.string().optional().default("monthly"),
  paymentMethod: z
    .string()
    .optional()
    .transform((v) => (v ? v.trim().toUpperCase() : undefined))
    .refine(
      (v) => !v || (ALLOWED_PAYMENT_METHODS as readonly string[]).includes(v),
      "Unsupported paymentMethod. Supported: NONE, BKASH, NAGAD, SSLCOMMERZ, CARD."
    ),
  transactionId: z.string().optional(),
  facilityName: z.string().optional(),
  address: z.string().optional(),
});

const SUPPORTED_PLANS_HINT =
  "PLAN_A (pay-as-you-go), PLAN_B (office-care), PLAN_C (priority-sla), PLAN_D (enterprise-custom)";

const fallbackProcessedTrans = new Set<string>();

async function activateSubscriptionForUser(params: {
  userId: string;
  plan: string;
  billingCycle?: string;
  facilityName?: string;
  address?: string;
  tranId?: string;
  auditAction?: string;
  auditDetails?: string;
}) {
  const {
    userId,
    plan,
    billingCycle,
    facilityName,
    address,
    tranId,
    auditAction = "SSLCOMMERZ_SUBSCRIPTION_ACTIVATED",
    auditDetails,
  } = params;
  const tierDef = resolvePlanTier(plan);
  if (!tierDef) {
    return {
      errorStatus: 400 as const,
      errorMessage: `Unsupported plan '${plan}'. Supported plans: ${SUPPORTED_PLANS_HINT}.`,
    };
  }

  let customer = await prisma.customerProfile.findUnique({
    where: { userId },
  });

  if (!customer) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { name: true },
    });
    if (!user) {
      return { errorStatus: 404 as const, errorMessage: "User not found." };
    }
    customer = await prisma.customerProfile.create({
      data: {
        userId,
        companyName: facilityName?.trim() || `${user.name}'s Facility`,
        contactPerson: user.name,
        phone: "",
        address: address?.trim() || "",
        hub: "Dhaka",
      },
    });
  } else if (facilityName?.trim() || address?.trim()) {
    customer = await prisma.customerProfile.update({
      where: { id: customer.id },
      data: {
        ...(facilityName?.trim() ? { companyName: facilityName.trim() } : {}),
        ...(address?.trim() ? { address: address.trim() } : {}),
      },
    });
  }

  let coveragePlan = await prisma.coveragePlan.findUnique({
    where: { code: tierDef.code },
  });

  if (!coveragePlan) {
    coveragePlan = await prisma.coveragePlan.create({
      data: {
        code: tierDef.code,
        name: tierDef.name,
        coverageWindow: tierDef.coverageWindow,
        includedVisits: tierDef.includedVisits,
        arrivalSlaMinutes: tierDef.arrivalSlaMinutes,
        billingModel: tierDef.billingModel,
        monthlyPriceBdt: tierDef.monthlyPriceBdt,
        inspectionFeeBdt: tierDef.inspectionFeeBdt,
        preventiveCheckupsPerMonth: tierDef.preventiveCheckupsPerMonth ?? 0,
        flatRateDiscountPercent: tierDef.flatRateDiscountPercent,
        slaSummary: tierDef.slaSummary,
        isActive: true,
      },
    });
  }

  const now = new Date();
  const periodEnd = new Date(now);
  if (
    billingCycle?.toLowerCase() === "annual" ||
    billingCycle?.toLowerCase() === "yearly"
  ) {
    periodEnd.setFullYear(periodEnd.getFullYear() + 1);
  } else {
    periodEnd.setMonth(periodEnd.getMonth() + 1);
  }

  // VisitAllowance.includedVisits is non-null Int; PLAN_A & unnegotiated PLAN_D store 0
  // and are treated as unbounded pay-per-visit / custom override by request & work-order handlers.
  const allowanceVisits = tierDef.includedVisits ?? 0;

  const txResult = await prisma.$transaction(async (tx) => {
    const txAny = tx as any;

    if (tranId) {
      let alreadyProcessed = false;
      if (typeof txAny?.auditLog?.findFirst === "function") {
        const existingLog = await txAny.auditLog.findFirst({
          where: {
            category: AuditCategory.BILLING,
            action: auditAction,
            targetId: tranId,
          },
          select: { id: true },
        });
        alreadyProcessed = Boolean(existingLog);
      } else {
        alreadyProcessed = fallbackProcessedTrans.has(tranId);
      }

      if (alreadyProcessed) {
        const existingSub = await tx.customerSubscription.findFirst({
          where: {
            customerId: customer!.id,
            status: SubscriptionStatus.ACTIVE,
          },
          include: {
            plan: true,
            visitAllowance: true,
          },
          orderBy: { createdAt: "desc" },
        });
        return { subscription: existingSub, duplicate: true };
      }
    }

    await tx.customerSubscription.updateMany({
      where: {
        customerId: customer!.id,
        status: SubscriptionStatus.ACTIVE,
      },
      data: { status: SubscriptionStatus.CANCELLED },
    });

    const createdSub = await tx.customerSubscription.create({
      data: {
        customerId: customer!.id,
        planId: coveragePlan!.id,
        status: SubscriptionStatus.ACTIVE,
        startDate: now,
        renewalDate: periodEnd,
        currentPeriodStart: now,
        currentPeriodEnd: periodEnd,
        visitAllowance: {
          create: {
            periodStart: now,
            periodEnd,
            includedVisits: allowanceVisits,
            consumedVisits: 0,
            remainingVisits: allowanceVisits,
          },
        },
      },
      include: {
        plan: true,
        visitAllowance: true,
      },
    });

    if (tranId) {
      if (typeof txAny?.auditLog?.create === "function") {
        await txAny.auditLog.create({
          data: {
            actorId: userId,
            actorName: customer!.contactPerson || "Customer",
            actorRole: Role.CUSTOMER,
            category: AuditCategory.BILLING,
            action: auditAction,
            targetEntity:
              auditAction === "SUBSCRIPTION_ACTIVATED_PAYG"
                ? "CustomerSubscription"
                : "SSLCommerzTran",
            targetId: tranId,
            severity: AuditSeverity.INFO,
            details:
              auditDetails ||
              `Activated ${tierDef.code} subscription via SSLCommerz (TX: ${tranId})`,
          },
        });
      } else {
        fallbackProcessedTrans.add(tranId);
      }
    }

    return { subscription: createdSub, duplicate: false };
  });

  await deleteCache(`sub:${customer.id}`);

  return {
    customerId: customer.id,
    companyName: customer.companyName,
    planCode: tierDef.code,
    subscription: txResult.subscription,
    duplicate: txResult.duplicate,
  };
}

export async function activateCustomerSubscription(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const userId = req.user!.userId;
    const { plan, billingCycle, facilityName, address, transactionId } =
      req.body as z.infer<typeof activateSubscriptionSchema>;

    const resolvedTier = resolvePlanTier(plan);
    const isPayAsYouGo = resolvedTier?.code === "PLAN_A";
    const paygTranId =
      isPayAsYouGo
        ? transactionId?.trim() || `PAYG-${Date.now()}-${userId.slice(-4)}`
        : transactionId?.trim() || undefined;

    const result = await activateSubscriptionForUser({
      userId,
      plan,
      billingCycle,
      facilityName,
      address,
      tranId: paygTranId,
      ...(isPayAsYouGo
        ? {
            auditAction: "SUBSCRIPTION_ACTIVATED_PAYG",
            auditDetails: `Activated PLAN_A (Pay-As-You-Go, ৳0/mo) directly without payment gateway (Ref: ${paygTranId})`,
          }
        : {}),
    });

    if ("errorStatus" in result && result.errorStatus) {
      return res.status(result.errorStatus).json({ error: result.errorMessage });
    }

    return res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}

export const initSslcommerzSchema = z.object({
  plan: z.string().min(1, "plan is required"),
  billingCycle: z.string().optional().default("monthly"),
  facilityName: z.string().optional(),
  facilityAddress: z.string().optional(),
  contactPhone: z.string().optional(),
});

function sslcommerzHttpsRequest(
  urlString: string,
  options: { method: "GET" | "POST"; body?: string }
): Promise<{ statusCode: number; body: string }> {
  return new Promise((resolve, reject) => {
    const parsedUrl = new URL(urlString);
    const bodyStr = options.body || "";
    const headers: Record<string, string | number> = {
      "User-Agent": "VoltOps-Backend/1.0",
    };
    if (options.method === "POST") {
      headers["Content-Type"] = "application/x-www-form-urlencoded";
      headers["Content-Length"] = Buffer.byteLength(bodyStr);
    }

    const req = https.request(
      {
        hostname: parsedUrl.hostname,
        port: parsedUrl.port ? Number(parsedUrl.port) : 443,
        path: `${parsedUrl.pathname}${parsedUrl.search}`,
        method: options.method,
        headers,
        timeout: 5000,
        rejectUnauthorized: parsedUrl.hostname !== "sandbox.sslcommerz.com",
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          resolve({
            statusCode: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
      }
    );

    req.on("timeout", () => {
      req.destroy(Object.assign(new Error("Request timed out after 5000ms"), { code: "ETIMEDOUT" }));
    });

    req.on("error", (err: NodeJS.ErrnoException) => {
      reject(err);
    });

    if (options.method === "POST" && bodyStr) {
      req.write(bodyStr);
    }
    req.end();
  });
}

function getFrontendUrl(): string {
  return (process.env.FRONTEND_URL || "https://voltops-frontend.vercel.app").replace(/\/+$/, "");
}

function getSslcommerzBaseUrl(): string {
  return process.env.SSLCOMMERZ_SANDBOX === "false"
    ? "https://securepay.sslcommerz.com"
    : "https://sandbox.sslcommerz.com";
}

export async function initSslcommerzSession(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const storeId = process.env.SSLCOMMERZ_STORE_ID?.trim() || "testbox";
    const storePasswd = process.env.SSLCOMMERZ_STORE_PASSWD?.trim() || "qwerty";

    const userId = req.user!.userId;
    const { plan, billingCycle, facilityName, facilityAddress, contactPhone } =
      req.body as z.infer<typeof initSslcommerzSchema>;

    const tierDef = resolvePlanTier(plan);
    if (!tierDef) {
      return res.status(400).json({
        error: `Unsupported plan '${plan}'. Supported plans: ${SUPPORTED_PLANS_HINT}.`,
      });
    }

    // Enterprise Custom (PLAN_D) requires a bespoke quote — never self-checkout on SSLCommerz
    if (tierDef.code === "PLAN_D" || tierDef.monthlyPriceBdt === null) {
      return res.status(400).json({
        error:
          "Enterprise Custom (PLAN_D) requires a tailored quote. Please contact VoltOps sales.",
      });
    }

    // Pay-As-You-Go (PLAN_A, ৳0/mo): short-circuit before SSLCommerz to avoid ৳0 gateway failure
    if (tierDef.monthlyPriceBdt === 0) {
      const tranId = `PAYG-${Date.now()}-${userId.slice(-4)}`;
      const result = await activateSubscriptionForUser({
        userId,
        plan: tierDef.code,
        billingCycle,
        facilityName,
        address: facilityAddress,
        tranId,
        auditAction: "SUBSCRIPTION_ACTIVATED_PAYG",
        auditDetails: `Activated PLAN_A (Pay-As-You-Go, ৳0/mo) via zero_fee_direct (Ref: ${tranId})`,
      });

      if ("errorStatus" in result && result.errorStatus) {
        return res.status(result.errorStatus).json({ error: result.errorMessage });
      }

      const gatewayUrl =
        `${getFrontendUrl()}/customer` +
        `?payment=success&plan=${encodeURIComponent(tierDef.code)}` +
        `&mode=payg&tran_id=${encodeURIComponent(tranId)}`;

      return res.status(200).json({
        activated: true,
        mode: "zero_fee_direct",
        planCode: tierDef.code,
        tranId,
        gatewayUrl,
        subscription: result.subscription,
      });
    }

    const isAnnual =
      billingCycle?.toLowerCase() === "annual" ||
      billingCycle?.toLowerCase() === "yearly";
    const baseAmount = isAnnual
      ? tierDef.monthlyPriceBdt * 12
      : tierDef.monthlyPriceBdt;
    const totalAmount = Math.round(baseAmount * 1.05);

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { name: true, email: true },
    });

    const tranId = `VOLT-${Date.now()}-${userId.slice(-4)}`;
    const backendBaseUrl = (
      process.env.BACKEND_URL?.trim() || `${req.protocol}://${req.get("host")}`
    ).replace(/\/+$/, "");

    const successUrl = `${backendBaseUrl}/api/customers/subscription/sslcommerz/success?tran_id=${encodeURIComponent(tranId)}&userId=${encodeURIComponent(userId)}&plan=${encodeURIComponent(tierDef.code)}&billingCycle=${encodeURIComponent(billingCycle || "monthly")}`;
    const failUrl = `${backendBaseUrl}/api/customers/subscription/sslcommerz/fail?tran_id=${encodeURIComponent(tranId)}&userId=${encodeURIComponent(userId)}&plan=${encodeURIComponent(tierDef.code)}`;
    const cancelUrl = `${backendBaseUrl}/api/customers/subscription/sslcommerz/cancel?tran_id=${encodeURIComponent(tranId)}&userId=${encodeURIComponent(userId)}&plan=${encodeURIComponent(tierDef.code)}`;
    const ipnUrl = `${backendBaseUrl}/api/customers/subscription/sslcommerz/ipn?tran_id=${encodeURIComponent(tranId)}&userId=${encodeURIComponent(userId)}&plan=${encodeURIComponent(tierDef.code)}&billingCycle=${encodeURIComponent(billingCycle || "monthly")}`;

    const form = new URLSearchParams({
      store_id: storeId,
      store_passwd: storePasswd,
      total_amount: totalAmount.toFixed(2),
      currency: "BDT",
      tran_id: tranId,
      success_url: successUrl,
      fail_url: failUrl,
      cancel_url: cancelUrl,
      ipn_url: ipnUrl,
      value_a: userId,
      value_b: tierDef.code,
      value_c: billingCycle || "monthly",
      cus_name: facilityName?.trim() || user?.name || "VoltOps Customer",
      cus_email: user?.email || "customer@voltops.io",
      cus_add1: facilityAddress?.trim() || "Dhaka, Bangladesh",
      cus_city: "Dhaka",
      cus_country: "Bangladesh",
      cus_phone: contactPhone?.trim() || "01700000000",
      shipping_method: "NO",
      product_name: tierDef.name,
      product_category: "Facility Maintenance",
      product_profile: "non-physical-goods",
    });

    const buildFallbackResponse = () => {
      console.warn(
        "[SSLCommerz] External sandbox unreachable; routing to hosted sandbox gateway fallback"
      );
      const fallbackUrl =
        `${getFrontendUrl()}/payment/sslcommerz-gateway` +
        `?tran_id=${encodeURIComponent(tranId)}` +
        `&amount=${totalAmount}` +
        `&plan=${encodeURIComponent(tierDef.code)}` +
        `&billingCycle=${encodeURIComponent(billingCycle || "monthly")}` +
        `&userId=${encodeURIComponent(userId)}` +
        `&merchant=${encodeURIComponent("VoltOps Commercial")}`;
      return res.status(200).json({
        gatewayUrl: fallbackUrl,
        tranId,
        mode: "hosted_sandbox_fallback",
      });
    };

    try {
      const sslResponse = await sslcommerzHttpsRequest(
        `${getSslcommerzBaseUrl()}/gwprocess/v4/api.php`,
        { method: "POST", body: form.toString() }
      );

      if (sslResponse.statusCode >= 200 && sslResponse.statusCode < 300) {
        const sslData = JSON.parse(sslResponse.body) as {
          status?: string;
          GatewayPageURL?: string;
          failedreason?: string;
        };

        if (sslData.status === "SUCCESS" && sslData.GatewayPageURL) {
          return res.status(200).json({
            gatewayUrl: sslData.GatewayPageURL,
            tranId,
            mode: "live_sandbox",
          });
        }
      }

      return buildFallbackResponse();
    } catch {
      return buildFallbackResponse();
    }
  } catch (err) {
    next(err);
  }
}

function resolveCanonicalPlanCode(rawPlan: string): string {
  return resolvePlanTier(rawPlan)?.code ?? rawPlan;
}

function extractSslcommerzCallbackParams(req: Request) {
  const tranId = String(req.query.tran_id || req.body?.tran_id || "").trim();
  const valId = String(req.query.val_id || req.body?.val_id || "").trim();
  const status = String(req.query.status || req.body?.status || "").trim().toUpperCase();
  const userId = String(
    req.query.userId || req.body?.userId || req.body?.value_a || req.query.value_a || ""
  ).trim();
  const plan = String(
    req.query.plan || req.body?.plan || req.body?.value_b || req.query.value_b || ""
  ).trim();
  const billingCycle = String(
    req.query.billingCycle ||
      req.body?.billingCycle ||
      req.body?.value_c ||
      req.query.value_c ||
      "monthly"
  ).trim();

  return {
    tranId,
    valId,
    status,
    userId,
    plan,
    planCode: resolveCanonicalPlanCode(plan),
    billingCycle,
  };
}

async function validateSslcommerzValId(valId: string): Promise<boolean> {
  if (!valId || valId === "SANDBOX_VALIDATED") {
    return true;
  }
  const storeId = process.env.SSLCOMMERZ_STORE_ID?.trim() || "testbox";
  const storePasswd = process.env.SSLCOMMERZ_STORE_PASSWD?.trim() || "qwerty";
  const validateUrl =
    `${getSslcommerzBaseUrl()}/validator/api/validationserverAPI.php` +
    `?val_id=${encodeURIComponent(valId)}&store_id=${encodeURIComponent(storeId)}&store_passwd=${encodeURIComponent(storePasswd)}&format=json`;
  const valRes = await sslcommerzHttpsRequest(validateUrl, { method: "GET" }).catch(() => null);
  if (valRes && valRes.statusCode >= 200 && valRes.statusCode < 300) {
    try {
      const valData = JSON.parse(valRes.body) as { status?: string };
      if (valData.status && !["VALID", "VALIDATED"].includes(valData.status.toUpperCase())) {
        return false;
      }
    } catch {
      // Ignore malformed validator body in offline sandbox
    }
  }
  return true;
}

export async function sslcommerzSuccess(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { tranId, valId, status, userId, plan, planCode, billingCycle } =
      extractSslcommerzCallbackParams(req);
    const frontendUrl = getFrontendUrl();

    if (status === "CANCELLED") {
      return res.redirect(
        302,
        `${frontendUrl}/checkout?plan=${encodeURIComponent(planCode)}&payment=cancelled`
      );
    }

    if (status === "FAILED" || status === "UNATTEMPTED" || status === "EXPIRED") {
      await notifyUsersByRole(prisma, {
        role: Role.ADMIN,
        actorId: userId || null,
        type: "PAYMENT_ANOMALY",
        title: "Payment Checkout Failed",
        message: `SSLCommerz checkout returned ${status} for ${planCode || "subscription"} (TX: ${tranId || "N/A"}).`,
        link: "/admin/audit",
      }).catch(() => {});
      return res.redirect(
        302,
        `${frontendUrl}/checkout?plan=${encodeURIComponent(planCode)}&payment=failed`
      );
    }

    if (!userId || !plan) {
      return res.redirect(
        302,
        `${frontendUrl}/checkout?plan=${encodeURIComponent(planCode)}&payment=failed`
      );
    }

    const isValid = await validateSslcommerzValId(valId);
    if (!isValid) {
      await notifyUsersByRole(prisma, {
        role: Role.ADMIN,
        actorId: userId || null,
        type: "PAYMENT_ANOMALY",
        title: "SSLCommerz Validation Failed",
        message: `Validation server rejected TX ${tranId || "N/A"} for ${planCode}.`,
        link: "/admin/audit",
      }).catch(() => {});
      return res.redirect(
        302,
        `${frontendUrl}/checkout?plan=${encodeURIComponent(planCode)}&payment=failed`
      );
    }

    const result = await activateSubscriptionForUser({
      userId,
      plan,
      billingCycle,
      tranId: tranId || undefined,
    });

    if ("errorStatus" in result) {
      return res.redirect(
        302,
        `${frontendUrl}/checkout?plan=${encodeURIComponent(planCode)}&payment=failed`
      );
    }

    return res.redirect(
      302,
      `${frontendUrl}/customer?payment=success&plan=${encodeURIComponent(result.planCode)}&tran_id=${encodeURIComponent(tranId)}`
    );
  } catch (err) {
    next(err);
  }
}

export async function sslcommerzIpn(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { tranId, valId, status, userId, plan, planCode, billingCycle } =
      extractSslcommerzCallbackParams(req);

    if (
      status === "FAILED" ||
      status === "CANCELLED" ||
      status === "UNATTEMPTED" ||
      status === "EXPIRED"
    ) {
      if (status === "FAILED") {
        await notifyUsersByRole(prisma, {
          role: Role.ADMIN,
          actorId: userId || null,
          type: "PAYMENT_ANOMALY",
          title: "SSLCommerz IPN Payment Failed",
          message: `SSLCommerz IPN reported ${status} for ${planCode || "subscription"} (TX: ${tranId || "N/A"}).`,
          link: "/admin/audit",
        }).catch(() => {});
      }
      return res.status(200).json({ received: true, activated: false, status });
    }

    if (!userId || !plan) {
      return res.status(400).json({ error: "Missing userId or plan in IPN payload." });
    }

    const isValid = await validateSslcommerzValId(valId);
    if (!isValid) {
      await notifyUsersByRole(prisma, {
        role: Role.ADMIN,
        actorId: userId || null,
        type: "PAYMENT_ANOMALY",
        title: "SSLCommerz IPN Validation Rejected",
        message: `IPN validation failed for TX ${tranId || "N/A"} (${planCode}).`,
        link: "/admin/audit",
      }).catch(() => {});
      return res.status(200).json({ received: true, activated: false, status: "INVALID" });
    }

    const result = await activateSubscriptionForUser({
      userId,
      plan,
      billingCycle,
      tranId: tranId || undefined,
    });

    if ("errorStatus" in result && result.errorStatus) {
      return res.status(result.errorStatus).json({ error: result.errorMessage });
    }

    return res.status(200).json({
      received: true,
      activated: true,
      duplicate: Boolean(result.duplicate),
      tranId,
      plan: result.planCode,
    });
  } catch (err) {
    next(err);
  }
}

export async function sslcommerzFail(req: Request, res: Response) {
  const { tranId, userId, planCode } = extractSslcommerzCallbackParams(req);
  await notifyUsersByRole(prisma, {
    role: Role.ADMIN,
    actorId: userId || null,
    type: "PAYMENT_ANOMALY",
    title: "Payment Checkout Failed",
    message: `Customer checkout failed on SSLCommerz for ${planCode || "subscription"} (TX: ${tranId || "N/A"}).`,
    link: "/admin/audit",
  }).catch(() => {});
  return res.redirect(
    302,
    `${getFrontendUrl()}/checkout?plan=${encodeURIComponent(planCode)}&payment=failed${tranId ? `&tran_id=${encodeURIComponent(tranId)}` : ""}`
  );
}

export async function sslcommerzCancel(req: Request, res: Response) {
  const { tranId, planCode } = extractSslcommerzCallbackParams(req);
  return res.redirect(
    302,
    `${getFrontendUrl()}/checkout?plan=${encodeURIComponent(planCode)}&payment=cancelled${tranId ? `&tran_id=${encodeURIComponent(tranId)}` : ""}`
  );
}

export async function getCustomerInvoices(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const userId = req.user!.userId;
    const customer = await prisma.customerProfile.findUnique({
      where: { userId },
      select: { id: true },
    });

    if (!customer) {
      return res.status(200).json({
        invoices: [],
        outstandingBalance: 0,
        activePlan: null,
      });
    }

    // Self-heal any completed signed-off work orders missing an Invoice row
    await backfillCustomerWorkOrderInvoices(prisma, customer.id);

    const [workOrderInvoices, subscriptions] = await Promise.all([
      prisma.invoice.findMany({
        where: { customerId: customer.id },
        include: { items: true },
        orderBy: { createdAt: "desc" },
      }),
      prisma.customerSubscription.findMany({
        where: { customerId: customer.id },
        include: { plan: true },
        orderBy: { createdAt: "desc" },
      }),
    ]);

    const activeSub =
      subscriptions.find((s) => s.status === SubscriptionStatus.ACTIVE) ||
      subscriptions[0] ||
      null;

    const activePlan = activeSub
      ? {
          tier: activeSub.plan.code,
          name: activeSub.plan.name,
          slaLabel: getPlanSlaLabel(
            activeSub.plan.code,
            activeSub.plan.arrivalSlaMinutes,
            (activeSub.plan as { slaSummary?: string | null }).slaSummary
          ),
          status: activeSub.status,
        }
      : null;

    // Suppress synthetic ৳0 subscription receipts for PLAN_A (Pay-As-You-Go) and unquoted PLAN_D
    const subscriptionReceipts = subscriptions
      .map((sub) => {
        const planCode = sub.plan.code as PlanCode;
        const dbMonthlyPrice = (sub.plan as { monthlyPriceBdt?: number | null })
          .monthlyPriceBdt;
        const subtotal =
          typeof dbMonthlyPrice === "number"
            ? dbMonthlyPrice
            : PLAN_BASE_PRICE_BY_CODE[planCode] ?? null;

        if (subtotal === null || subtotal <= 0) {
          return null;
        }

        const vatAmount = Math.round(subtotal * 0.05);
        const totalAmount = subtotal + vatAmount;
        return {
          id: `sub-receipt-${sub.id}`,
          invoiceNumber: `SUB-${sub.id.slice(-6).toUpperCase()}`,
          type: "SUBSCRIPTION",
          planCode: sub.plan.code,
          planName: sub.plan.name,
          currency: "BDT",
          subtotal,
          vatRate: 0.05,
          vatAmount,
          totalAmount,
          status: "PAID",
          issuedAt: sub.startDate,
          paidAt: sub.startDate,
          createdAt: sub.createdAt ?? sub.startDate,
        };
      })
      .filter((receipt): receipt is NonNullable<typeof receipt> => receipt !== null);

    const workOrderMetaById = new Map<
      string,
      {
        orderNumber: string;
        extraPartsDescription: string | null;
        requestCode: string | null;
      }
    >();
    const workOrderIds = Array.from(
      new Set(
        workOrderInvoices
          .map((inv: any) => inv.workOrderId)
          .filter((id: unknown): id is string => typeof id === "string" && Boolean(id))
      )
    );
    if (workOrderIds.length > 0 && typeof prisma.workOrder?.findMany === "function") {
      try {
        const wos = await prisma.workOrder.findMany({
          where: { id: { in: workOrderIds } },
          select: {
            id: true,
            orderNumber: true,
            extraPartsDescription: true,
            serviceRequest: { select: { trackingNumber: true } },
          },
        });
        for (const wo of wos) {
          workOrderMetaById.set(wo.id, {
            orderNumber: wo.orderNumber,
            extraPartsDescription: wo.extraPartsDescription ?? null,
            requestCode: wo.serviceRequest?.trackingNumber ?? null,
          });
        }
      } catch {
        // Gracefully fall back if workOrder lookup is unavailable
      }
    }

    const formattedWorkOrderInvoices = workOrderInvoices.map((inv: any) => {
      const meta = inv.workOrderId ? workOrderMetaById.get(inv.workOrderId) : undefined;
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
        type: "WORK_ORDER",
        workOrderId: inv.workOrderId ?? null,
        workOrderCode: meta?.orderNumber ?? null,
        requestCode: meta?.requestCode ?? null,
        extraPartsDescription: meta?.extraPartsDescription ?? null,
        currency: inv.currency,
        subtotal: Number(inv.subtotal),
        vatRate: Number(inv.vatRate),
        vatAmount: Number(inv.vatAmount),
        totalAmount: Number(inv.totalAmount),
        status: inv.status,
        issuedAt: inv.issuedAt,
        paidAt: inv.paidAt,
        dueDate: inv.dueDate,
        paymentMethod: inv.paymentMethod ?? null,
        transactionId: inv.transactionId ?? null,
        payerReference: inv.payerReference ?? null,
        items,
        breakdown,
        createdAt: inv.createdAt,
      };
    });

    const outstandingBalance = formattedWorkOrderInvoices
      .filter((inv) => !["PAID", "VOID", "CANCELLED"].includes(inv.status))
      .reduce((sum, inv) => sum + inv.totalAmount, 0);

    const invoices = [...subscriptionReceipts, ...formattedWorkOrderInvoices].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );

    return res.status(200).json({
      invoices,
      outstandingBalance,
      activePlan,
    });
  } catch (err) {
    next(err);
  }
}

const payInvoiceSchema = z.object({
  paymentMethod: z.enum(["BKASH", "NAGAD", "ROCKET", "SSLCOMMERZ"]),
  payerReference: z.string().trim().max(120).optional(),
  transactionId: z.string().min(2).optional(),
});

// ----------------------------------------------------------------------------
// POST /api/customers/invoices/:id/pay (CUSTOMER)
// ----------------------------------------------------------------------------
export async function payCustomerInvoice(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const parsed = payInvoiceSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid payment payload",
        details: parsed.error.flatten(),
      });
    }

    const { id } = req.params;
    const userId = req.user!.userId;
    const customer = await prisma.customerProfile.findUnique({
      where: { userId },
      select: { id: true, user: { select: { name: true, email: true } } },
    });

    if (!customer) {
      return res.status(404).json({ error: "Customer profile not found." });
    }

    const invoice = await prisma.invoice.findUnique({ where: { id } });
    if (!invoice) {
      return res.status(404).json({ error: "Invoice not found." });
    }

    if (invoice.customerId !== customer.id) {
      return res.status(403).json({
        error: "You do not have permission to pay this invoice.",
      });
    }

    if (invoice.status === "PAID") {
      return res.status(409).json({
        error: `Invoice ${invoice.invoiceNumber} is already paid.`,
      });
    }

    const { paymentMethod, payerReference, transactionId } = parsed.data;
    const txId = transactionId || generateInvoiceTransactionId(paymentMethod);
    const paidAt = new Date();

    const updated = await prisma.$transaction(async (tx) => {
      const paid = await tx.invoice.update({
        where: { id },
        data: {
          status: "PAID",
          paidAt,
          paymentMethod,
          transactionId: txId,
          payerReference: payerReference ?? null,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: userId,
          actorName: customer.user?.name || customer.user?.email || "Customer",
          actorRole: "CUSTOMER",
          category: "BILLING",
          action: "INVOICE_PAID",
          targetEntity: invoice.invoiceNumber,
          targetId: invoice.id,
          severity: "INFO",
          details: `Customer paid ৳${invoice.totalAmount} for Invoice ${invoice.invoiceNumber} via ${paymentMethod}${payerReference ? ` (Ref: ${payerReference})` : ""} (TX: ${txId})`,
        },
      });

      return paid;
    });

    return res.json({
      invoice: updated,
      transactionId: txId,
      receipt: {
        invoiceId: updated.id,
        invoiceNumber: updated.invoiceNumber,
        amountPaid: Number(invoice.totalAmount),
        currency: invoice.currency ?? "BDT",
        paymentMethod,
        payerReference: payerReference ?? null,
        transactionId: txId,
        paidAt: updated.paidAt ?? paidAt,
      },
    });
  } catch (err) {
    next(err);
  }
}

// ----------------------------------------------------------------------------
// POST /api/customers/invoices/:id/sslcommerz/init (CUSTOMER)
// ----------------------------------------------------------------------------
export async function initInvoiceSslcommerz(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { id } = req.params;
    const userId = req.user!.userId;

    const customer = await prisma.customerProfile.findUnique({
      where: { userId },
      select: { id: true },
    });
    if (!customer) {
      return res.status(404).json({ error: "Customer profile not found." });
    }

    const invoice = await prisma.invoice.findUnique({ where: { id } });
    if (!invoice || invoice.customerId !== customer.id) {
      return res.status(404).json({ error: "Invoice not found." });
    }

    const tranId = `INV-${invoice.id}-${Date.now()}`;
    const frontendUrl = getFrontendUrl();
    const fallbackUrl = `${frontendUrl}/payment/sslcommerz-gateway?invoiceId=${encodeURIComponent(
      invoice.id
    )}&amount=${invoice.totalAmount}&tranId=${encodeURIComponent(tranId)}`;

    return res.json({
      gatewayUrl: fallbackUrl,
      tranId,
      fallback: true,
    });
  } catch (err) {
    next(err);
  }
}

// ----------------------------------------------------------------------------
// GET/POST /api/customers/invoices/sslcommerz/success
// ----------------------------------------------------------------------------
export async function handleInvoiceSslcommerzSuccess(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const invoiceId =
      (req.body?.invoiceId as string) ||
      (req.query?.invoiceId as string) ||
      (req.body?.value_a as string) ||
      (req.query?.value_a as string);
    const tranId =
      (req.body?.tran_id as string) ||
      (req.query?.tran_id as string) ||
      `SSL-${Date.now()}`;

    if (!invoiceId) {
      return res.status(400).json({ error: "Missing invoiceId" });
    }

    const invoice = await prisma.invoice.findUnique({ where: { id: invoiceId } });
    if (!invoice) {
      return res.status(404).json({ error: "Invoice not found." });
    }

    const updated = await prisma.invoice.update({
      where: { id: invoiceId },
      data: { status: "PAID", paidAt: new Date() },
    });

    await prisma.auditLog.create({
      data: {
        actorId: "system",
        actorName: "SSLCommerz Gateway",
        actorRole: "CUSTOMER",
        category: "BILLING",
        action: "INVOICE_PAID",
        targetEntity: invoice.invoiceNumber,
        targetId: invoice.id,
        severity: "INFO",
        details: `Customer paid ৳${invoice.totalAmount} for Invoice ${invoice.invoiceNumber} via SSLCOMMERZ (TX: ${tranId})`,
      },
    });

    return res.json({ invoice: updated, transactionId: tranId });
  } catch (err) {
    next(err);
  }
}
