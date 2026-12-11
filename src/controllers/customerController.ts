import { Request, Response, NextFunction } from "express";
import { PrismaClient, SubscriptionStatus, AssetStatus } from "@prisma/client";
import { z } from "zod";
import { canonicalTradeSchema } from "../constants/trades";
import { parsePagination, buildPaginatedResponse } from "../utils/pagination";
import { getCache, setCache, deleteCache } from "../lib/redis";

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
    const includedVisits =
      activeSub.visitAllowance?.includedVisits ??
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
    const remainingVisits = Math.max(0, includedVisits - consumedVisits);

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

const ALLOWED_PAYMENT_METHODS = ["BKASH", "NAGAD", "SSLCOMMERZ", "CARD"] as const;

export const activateSubscriptionSchema = z.object({
  plan: z.string().min(1, "plan is required"),
  billingCycle: z.string().optional().default("monthly"),
  paymentMethod: z
    .string()
    .optional()
    .transform((v) => (v ? v.trim().toUpperCase() : undefined))
    .refine(
      (v) => !v || (ALLOWED_PAYMENT_METHODS as readonly string[]).includes(v),
      "Unsupported paymentMethod. Supported: BKASH, NAGAD, SSLCOMMERZ, CARD."
    ),
  transactionId: z.string().optional(),
  facilityName: z.string().optional(),
  address: z.string().optional(),
});

interface PlanTierDef {
  code: string;
  name: string;
  coverageWindow: string;
  includedVisits: number;
  arrivalSlaMinutes: number | null;
}

const TIER_PLAN_A: PlanTierDef = {
  code: "PLAN_A",
  name: "Plan A — 8-Hour Daily",
  coverageWindow: "Sun–Thu, 9:00 AM – 6:00 PM",
  includedVisits: 15,
  arrivalSlaMinutes: null,
};

const TIER_PLAN_A_12HR: PlanTierDef = {
  code: "PLAN_A",
  name: "Plan A — 12-Hour Coverage",
  coverageWindow: "Sun–Thu, 8:00 AM – 8:00 PM",
  includedVisits: 20,
  arrivalSlaMinutes: null,
};

const TIER_PLAN_B: PlanTierDef = {
  code: "PLAN_B",
  name: "Plan B — 24/7 Standard",
  coverageWindow: "24/7",
  includedVisits: 25,
  arrivalSlaMinutes: 40,
};

const TIER_PLAN_C: PlanTierDef = {
  code: "PLAN_C",
  name: "Plan C — 24/7 Priority",
  coverageWindow: "24/7",
  includedVisits: 30,
  arrivalSlaMinutes: 20,
};

const TIER_PLAN_D: PlanTierDef = {
  code: "PLAN_D",
  name: "Plan D — Custom Coverage",
  coverageWindow: "Custom",
  includedVisits: 30,
  arrivalSlaMinutes: null,
};

const PLAN_TIER_MAP: Record<string, PlanTierDef> = {
  "8hr": TIER_PLAN_A,
  "8hr-daily": TIER_PLAN_A,
  "8-hour-daily": TIER_PLAN_A,
  "plan-a": TIER_PLAN_A,
  plan_a: TIER_PLAN_A,
  "12hr": TIER_PLAN_A_12HR,
  "12hr-standard": TIER_PLAN_A_12HR,
  "24hr": TIER_PLAN_B,
  standard: TIER_PLAN_B,
  "247-standard": TIER_PLAN_B,
  "24-7-standard": TIER_PLAN_B,
  "plan-b": TIER_PLAN_B,
  plan_b: TIER_PLAN_B,
  priority: TIER_PLAN_C,
  "247-priority": TIER_PLAN_C,
  "24-7-priority": TIER_PLAN_C,
  "plan-c": TIER_PLAN_C,
  plan_c: TIER_PLAN_C,
  enterprise: TIER_PLAN_D,
  custom: TIER_PLAN_D,
  "custom-coverage": TIER_PLAN_D,
  "plan-d": TIER_PLAN_D,
  plan_d: TIER_PLAN_D,
};

export async function activateCustomerSubscription(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const userId = req.user!.userId;
    const { plan, billingCycle, facilityName, address } = req.body as z.infer<
      typeof activateSubscriptionSchema
    >;

    const tierKey = plan.trim().toLowerCase();
    const tierDef = PLAN_TIER_MAP[tierKey];
    if (!tierDef) {
      return res.status(400).json({
        error: `Unsupported plan '${plan}'. Supported plans: 8hr, 12hr, 24hr, standard, priority, enterprise, custom.`,
      });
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
        return res.status(404).json({ error: "User not found." });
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

    const includedVisits = tierDef.includedVisits;

    const subscription = await prisma.$transaction(async (tx) => {
      await tx.customerSubscription.updateMany({
        where: {
          customerId: customer!.id,
          status: SubscriptionStatus.ACTIVE,
        },
        data: { status: SubscriptionStatus.CANCELLED },
      });

      return tx.customerSubscription.create({
        data: {
          customerId: customer!.id,
          planId: coveragePlan!.id,
          status: SubscriptionStatus.ACTIVE,
          startDate: now,
          renewalDate: periodEnd,
          currentPeriodStart: now,
          currentPeriodEnd: periodEnd,
          ...(tierDef.code === "PLAN_D"
            ? { customIncludedVisits: includedVisits }
            : {}),
          visitAllowance: {
            create: {
              periodStart: now,
              periodEnd,
              includedVisits,
              consumedVisits: 0,
              remainingVisits: includedVisits,
            },
          },
        },
        include: {
          plan: true,
          visitAllowance: true,
        },
      });
    });

    await deleteCache(`sub:${customer.id}`);

    return res.status(200).json({
      customerId: customer.id,
      companyName: customer.companyName,
      subscription,
    });
  } catch (err) {
    next(err);
  }
}
