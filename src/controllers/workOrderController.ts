import { Request, Response, NextFunction } from "express";
import {
  AssignmentAction,
  PrismaClient,
  ServiceRequestPriority,
  ServiceRequestStatus,
  SubscriptionStatus,
  TechnicianStatus,
  VisitUsageReason,
  WorkOrderStatus,
} from "@prisma/client";
import { z } from "zod";
import { parsePagination, buildPaginatedResponse } from "../utils/pagination";
import { computeSlaDeadline, evaluateArrivalSla } from "../services/slaService";
import {
  assertValidWorkOrderTransition,
  InvalidWorkOrderTransitionError,
} from "../services/workOrderStateMachine";
import { onWorkOrderCompleted } from "../services/workOrderHooks";
import { emitToRole, emitToUser } from "../lib/socket";

const prisma = new PrismaClient();

export async function listWorkOrders(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { page, limit, skip, sortBy, sortOrder } = parsePagination(
      req.query as Record<string, unknown>,
      ["createdAt", "updatedAt", "priority", "status", "slaDeadline"],
      "createdAt"
    );

    const where: Record<string, unknown> = {};
    const role = req.user!.role;
    const userId = req.user!.userId;

    if (role === "CUSTOMER") {
      const customer = await prisma.customerProfile.findUnique({
        where: { userId },
        select: { id: true },
      });
      if (!customer) {
        return res.status(404).json({ error: "Customer profile not found." });
      }
      where.customerId = customer.id;
    } else if (role === "TECHNICIAN") {
      const technician = await prisma.technicianProfile.findUnique({
        where: { userId },
        select: { id: true },
      });
      if (!technician) {
        return res.status(404).json({ error: "Technician profile not found." });
      }
      where.assignedTechnicianId = technician.id;
    }

    if (typeof req.query.status === "string" && req.query.status in WorkOrderStatus) {
      where.status = req.query.status as WorkOrderStatus;
    }
    if (
      typeof req.query.priority === "string" &&
      req.query.priority in ServiceRequestPriority
    ) {
      where.priority = req.query.priority as ServiceRequestPriority;
    }
    if (typeof req.query.category === "string" && req.query.category.trim()) {
      where.category = req.query.category.trim();
    }

    const [total, workOrders] = await Promise.all([
      prisma.workOrder.count({ where }),
      prisma.workOrder.findMany({
        where,
        skip,
        take: limit,
        orderBy: { [sortBy]: sortOrder },
        include: {
          serviceRequest: {
            select: {
              id: true,
              trackingNumber: true,
              problemTitle: true,
              facilityAddress: true,
            },
          },
          customer: {
            select: { id: true, companyName: true, hub: true },
          },
          assignedTechnician: {
            select: {
              id: true,
              employeeId: true,
              branch: true,
              status: true,
              user: { select: { id: true, name: true, email: true } },
            },
          },
          completionReport: true,
          serviceConfirmation: true,
        },
      }),
    ]);

    return res.json(buildPaginatedResponse(workOrders, total, page, limit));
  } catch (err) {
    next(err);
  }
}

export const createWorkOrderSchema = z.object({
  serviceRequestId: z.string().min(1),
});

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function createWorkOrderFromRequest(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { serviceRequestId } = req.body as { serviceRequestId: string };
    const actorId = req.user!.userId;

    const workOrder = await prisma.$transaction(async (tx) => {
      const sr = await tx.serviceRequest.findUnique({
        where: { id: serviceRequestId },
        include: { workOrder: { select: { id: true } } },
      });

      if (!sr) {
        throw new HttpError(404, "Service request not found.");
      }

      if (
        sr.workOrder ||
        (sr.status !== ServiceRequestStatus.NEW &&
          sr.status !== ServiceRequestStatus.REVIEWING)
      ) {
        throw new HttpError(
          409,
          `Service request cannot be converted from status ${sr.status}.`
        );
      }

      const activeSub = await tx.customerSubscription.findFirst({
        where: {
          customerId: sr.customerId,
          status: SubscriptionStatus.ACTIVE,
        },
        include: {
          plan: true,
          visitAllowance: true,
        },
        orderBy: { createdAt: "desc" },
      });

      if (!activeSub) {
        throw new HttpError(
          403,
          "Customer does not have an active subscription."
        );
      }

      const isPlanDOverride =
        activeSub.plan.code === "PLAN_D" &&
        activeSub.customIncludedVisits === null;

      if (!isPlanDOverride) {
        if (!activeSub.visitAllowance || activeSub.visitAllowance.remainingVisits <= 0) {
          throw new HttpError(
            403,
            "Customer visit allowance is exhausted for the current period."
          );
        }

        await tx.visitAllowance.update({
          where: { id: activeSub.visitAllowance.id },
          data: {
            consumedVisits: { increment: 1 },
            remainingVisits: { decrement: 1 },
          },
        });
      }

      const slaStartAt = new Date();
      const slaDeadline = computeSlaDeadline({
        planCode: activeSub.plan.code,
        slaStartAt,
        customArrivalSlaMinutes: activeSub.customArrivalSlaMinutes,
        planArrivalSlaMinutes: activeSub.plan.arrivalSlaMinutes,
      });

      const orderNumber = `WO-${Date.now().toString().slice(-6)}-${Math.floor(
        100 + Math.random() * 900
      )}`;

      const created = await tx.workOrder.create({
        data: {
          orderNumber,
          serviceRequestId: sr.id,
          customerId: sr.customerId,
          category: sr.category,
          priority: sr.priority,
          status: WorkOrderStatus.UNASSIGNED,
          planCodeSnapshot: activeSub.plan.code,
          slaStartAt,
          slaDeadline,
        },
      });

      if (activeSub.visitAllowance) {
        const ledgerIdempotencyKey = `wo-conversion:${sr.id}`;
        const existingLedger = await tx.visitUsageLedger.findUnique({
          where: { idempotencyKey: ledgerIdempotencyKey },
        });
        if (!existingLedger) {
          await tx.visitUsageLedger.create({
            data: {
              allowanceId: activeSub.visitAllowance.id,
              serviceRequestId: sr.id,
              workOrderId: created.id,
              delta: -1,
              reason: VisitUsageReason.WORK_ORDER_CONVERSION,
              idempotencyKey: ledgerIdempotencyKey,
              actorId,
              notes: `Converted service request ${sr.trackingNumber} to ${orderNumber}`,
            },
          });
        }
      }

      await tx.serviceRequest.update({
        where: { id: sr.id },
        data: { status: ServiceRequestStatus.CONVERTED },
      });

      return created;
    });

    emitToRole("dispatcher", "work-order:created", {
      workOrderId: workOrder.id,
      orderNumber: workOrder.orderNumber,
      category: workOrder.category,
      priority: workOrder.priority,
      slaDeadline: workOrder.slaDeadline,
    });

    return res.status(201).json({ workOrder });
  } catch (err) {
    if (err instanceof HttpError) {
      return res.status(err.status).json({ error: err.message });
    }
    next(err);
  }
}
