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

const WORK_ORDER_SELECT = {
  id: true,
  orderNumber: true,
  status: true,
  planCodeSnapshot: true,
  slaDeadline: true,
  assignedTechnicianId: true,
  completedAt: true,
  dispatcherSignedOff: true,
  dispatcherSignedOffAt: true,
  assignedTechnician: {
    select: {
      id: true,
      employeeId: true,
      branch: true,
      department: true,
      designation: true,
      user: {
        select: {
          id: true,
          name: true,
        },
      },
    },
  },
  completionReport: {
    select: {
      id: true,
      diagnosticFindings: true,
      workPerformed: true,
      materialsUsed: true,
      partsReplaced: true,
      submittedAt: true,
    },
  },
} as const;

function attachResolutionSummary<
  T extends { workOrder?: { completionReport?: { workPerformed: string } | null } | null }
>(sr: T): T {
  if (!sr.workOrder) return sr;
  return {
    ...sr,
    workOrder: {
      ...sr.workOrder,
      resolutionSummary: sr.workOrder.completionReport?.workPerformed ?? null,
    },
  };
}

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
      let customer = await prisma.customerProfile.findUnique({
        where: { userId },
        select: { id: true },
      });
      if (!customer) {
        const user = await prisma.user.findUnique({
          where: { id: userId },
          select: { name: true },
        });
        if (!user) {
          return res.status(404).json({ error: "Customer profile not found." });
        }
        customer = await prisma.customerProfile.create({
          data: {
            userId,
            companyName: `${user.name}'s Facility`,
            contactPerson: user.name,
            phone: "",
            address: req.body.facilityAddress || "Dhaka",
            hub: "Dhaka",
          },
          select: { id: true },
        });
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

    // Verify active subscription & remaining visits (auto-provision PLAN_A if missing)
    let activeSub = await prisma.customerSubscription.findFirst({
      where: { customerId, status: SubscriptionStatus.ACTIVE },
      include: { plan: true, visitAllowance: true },
      orderBy: { createdAt: "desc" },
    });

    if (!activeSub) {
      let planA = await prisma.coveragePlan.findUnique({
        where: { code: "PLAN_A" },
      });
      if (!planA) {
        planA = await prisma.coveragePlan.create({
          data: {
            code: "PLAN_A",
            name: "Plan A — Standard",
            coverageWindow: "Sun–Thu, 9:00 AM – 6:00 PM",
            includedVisits: 15,
            arrivalSlaMinutes: null,
            isActive: true,
          },
        });
      }
      const now = new Date();
      const periodEnd = new Date(now);
      periodEnd.setMonth(periodEnd.getMonth() + 1);

      activeSub = await prisma.customerSubscription.create({
        data: {
          customerId,
          planId: planA.id,
          status: SubscriptionStatus.ACTIVE,
          startDate: now,
          renewalDate: periodEnd,
          currentPeriodStart: now,
          currentPeriodEnd: periodEnd,
          visitAllowance: {
            create: {
              periodStart: now,
              periodEnd,
              includedVisits: 15,
              consumedVisits: 0,
              remainingVisits: 15,
            },
          },
        },
        include: { plan: true, visitAllowance: true },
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

export async function listServiceRequests(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const userId = req.user!.userId;
    const role = req.user!.role;
    const { page, limit, skip, sortBy, sortOrder } = parsePagination(
      req.query as Record<string, unknown>,
      ["createdAt", "priority", "status"]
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
    }

    if (req.query.status) {
      where.status = String(req.query.status);
    }
    if (req.query.priority) {
      where.priority = String(req.query.priority);
    }
    if (req.query.category) {
      where.category = String(req.query.category);
    }

    const [requests, total] = await Promise.all([
      prisma.serviceRequest.findMany({
        where,
        skip,
        take: limit,
        orderBy: { [sortBy]: sortOrder },
        include: {
          asset: { select: { id: true, name: true, tagNumber: true } },
          workOrder: { select: WORK_ORDER_SELECT },
        },
      }),
      prisma.serviceRequest.count({ where }),
    ]);

    return res.json(
      buildPaginatedResponse(requests.map(attachResolutionSummary), total, page, limit)
    );
  } catch (err) {
    next(err);
  }
}

export async function getServiceRequestById(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { id } = req.params;
    const userId = req.user!.userId;
    const role = req.user!.role;

    const serviceRequest = await prisma.serviceRequest.findUnique({
      where: { id },
      include: {
        asset: true,
        workOrder: {
          select: WORK_ORDER_SELECT,
        },
      },
    });

    if (!serviceRequest) {
      return res.status(404).json({ error: "Service request not found." });
    }

    if (role === "CUSTOMER") {
      const customer = await prisma.customerProfile.findUnique({
        where: { userId },
        select: { id: true },
      });
      if (!customer || serviceRequest.customerId !== customer.id) {
        return res.status(403).json({
          error: "You do not have permission to view this service request.",
        });
      }
    }

    return res.json({ serviceRequest: attachResolutionSummary(serviceRequest) });
  } catch (err) {
    next(err);
  }
}

export const updateRequestStatusSchema = z.object({
  status: z.enum([ServiceRequestStatus.REVIEWING, ServiceRequestStatus.CANCELLED]),
});

const ALLOWED_TRIAGE_TRANSITIONS: Record<string, string[]> = {
  [ServiceRequestStatus.NEW]: [
    ServiceRequestStatus.REVIEWING,
    ServiceRequestStatus.CANCELLED,
  ],
  [ServiceRequestStatus.REVIEWING]: [ServiceRequestStatus.CANCELLED],
};

export async function updateServiceRequestStatus(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { id } = req.params;
    const targetStatus = req.body.status as ServiceRequestStatus;

    const existing = await prisma.serviceRequest.findUnique({
      where: { id },
    });
    if (!existing) {
      return res.status(404).json({ error: "Service request not found." });
    }

    const allowedNext = ALLOWED_TRIAGE_TRANSITIONS[existing.status] ?? [];
    if (!allowedNext.includes(targetStatus)) {
      return res.status(400).json({
        error: `Invalid triage transition from ${existing.status} to ${targetStatus}.`,
      });
    }

    const updated = await prisma.serviceRequest.update({
      where: { id },
      data: { status: targetStatus },
    });

    return res.json({ serviceRequest: updated });
  } catch (err) {
    next(err);
  }
}
