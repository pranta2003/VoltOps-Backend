import { Request, Response, NextFunction } from "express";
import { PrismaClient, SubscriptionStatus, AssetStatus } from "@prisma/client";
import { z } from "zod";
import { canonicalTradeSchema } from "../constants/trades";
import { parsePagination, buildPaginatedResponse } from "../utils/pagination";
import { getCache, setCache } from "../lib/redis";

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
              includedVisits: activeSub.visitAllowance.includedVisits,
              consumedVisits: activeSub.visitAllowance.consumedVisits,
              remainingVisits: activeSub.visitAllowance.remainingVisits,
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
