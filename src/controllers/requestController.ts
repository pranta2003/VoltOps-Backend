import { Request, Response, NextFunction } from "express";
import {
  PrismaClient,
  ServiceRequestPriority,
  ServiceRequestStatus,
  SubscriptionStatus,
} from "@prisma/client";
import { z } from "zod";
import { canonicalTradeSchema } from "../constants/trades";
import { parsePagination, buildPaginatedResponse } from "../utils/pagination";

const prisma = new PrismaClient();

export const createServiceRequestSchema = z.object({
  category: canonicalTradeSchema,
  problemTitle: z.string().min(3).max(160),
  problemDescription: z.string().min(5).max(2000),
  priority: z.nativeEnum(ServiceRequestPriority).default(ServiceRequestPriority.MEDIUM),
  facilityAddress: z.string().min(3).max(300),
  assetId: z.string().cuid().optional(),
  contactPhone: z.string().min(5).max(30).optional(),
  idempotencyKey: z.string().min(4).max(120).optional(),
  customerId: z.string().cuid().optional(),
});

export async function createServiceRequest(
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

    // Idempotency check
    if (req.body.idempotencyKey) {
      const existing = await prisma.serviceRequest.findFirst({
        where: {
          customerId,
          idempotencyKey: req.body.idempotencyKey,
        },
      });
      if (existing) {
        return res.status(200).json({ serviceRequest: existing, idempotent: true });
      }
    }

    // Verify active subscription & remaining visits
    const activeSub = await prisma.customerSubscription.findFirst({
      where: { customerId, status: SubscriptionStatus.ACTIVE },
      include: { plan: true, visitAllowance: true },
      orderBy: { createdAt: "desc" },
    });

    if (!activeSub) {
      return res.status(403).json({
        error: "An active subscription is required to submit a service request.",
      });
    }

    const isPlanDOverride =
      activeSub.plan.code === "PLAN_D" && activeSub.customIncludedVisits === null;

    if (!isPlanDOverride) {
      const remaining = activeSub.visitAllowance?.remainingVisits ?? 0;
      if (remaining <= 0) {
        return res.status(403).json({
          error:
            "Your visit allowance for the current period is exhausted. Please upgrade or renew your plan.",
        });
      }
    }

    // Verify assetId ownership if provided
    if (req.body.assetId) {
      const asset = await prisma.customerAsset.findUnique({
        where: { id: req.body.assetId },
        select: { id: true, customerId: true },
      });
      if (!asset) {
        return res.status(404).json({ error: "Referenced asset not found." });
      }
      if (asset.customerId !== customerId) {
        return res.status(403).json({
          error: "You do not have permission to reference this asset.",
        });
      }
    }

    const trackingNumber = `SR-${Date.now().toString().slice(-6)}-${Math.floor(
      100 + Math.random() * 900
    )}`;

    const serviceRequest = await prisma.serviceRequest.create({
      data: {
        trackingNumber,
        customerId,
        assetId: req.body.assetId ?? null,
        category: req.body.category,
        problemTitle: req.body.problemTitle,
        problemDescription: req.body.problemDescription,
        priority: req.body.priority,
        status: ServiceRequestStatus.NEW,
        facilityAddress: req.body.facilityAddress,
        contactPhone: req.body.contactPhone ?? null,
        idempotencyKey: req.body.idempotencyKey ?? null,
      },
    });

    return res.status(201).json({ serviceRequest });
  } catch (err) {
    next(err);
  }
}
