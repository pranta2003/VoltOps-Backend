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
import { deleteCache } from "../lib/redis";
import { computeSlaDeadline, evaluateArrivalSla } from "../services/slaService";
import {
  assertValidWorkOrderTransition,
  InvalidWorkOrderTransitionError,
} from "../services/workOrderStateMachine";
import { onWorkOrderCompleted } from "../services/workOrderHooks";
import { emitToRole, emitToUser } from "../lib/socket";

const prisma = new PrismaClient();

function mapWorkOrderStatusToServiceRequestStatus(
  status: WorkOrderStatus
): ServiceRequestStatus {
  switch (status) {
    case WorkOrderStatus.COMPLETED:
      return ServiceRequestStatus.RESOLVED;
    case WorkOrderStatus.CANCELLED:
      return ServiceRequestStatus.CANCELLED;
    default:
      return ServiceRequestStatus.CONVERTED;
  }
}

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
              problemDescription: true,
              category: true,
              priority: true,
              facilityAddress: true,
              contactPhone: true,
            },
          },
          customer: {
            select: {
              id: true,
              companyName: true,
              contactPerson: true,
              phone: true,
              address: true,
              hub: true,
            },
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

    await deleteCache(`sub:${workOrder.customerId}`);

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

export const assignWorkOrderSchema = z.object({
  technicianId: z.string().min(1),
  matchScoreSnapshot: z.number().int().min(0).max(100).optional(),
  reason: z.string().max(500).optional(),
});

export async function assignWorkOrder(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { id } = req.params;
    const { technicianId, matchScoreSnapshot, reason } = req.body as {
      technicianId: string;
      matchScoreSnapshot?: number;
      reason?: string;
    };
    const dispatcherId = req.user!.userId;

    const result = await prisma.$transaction(async (tx) => {
      const workOrder = await tx.workOrder.findUnique({ where: { id } });
      if (!workOrder) {
        throw new HttpError(404, "Work order not found.");
      }

      if (
        workOrder.status !== WorkOrderStatus.UNASSIGNED &&
        workOrder.status !== WorkOrderStatus.ASSIGNED
      ) {
        throw new HttpError(
          400,
          `Cannot assign technician when work order is in ${workOrder.status} status.`
        );
      }

      const technician = await tx.technicianProfile.findUnique({
        where: { id: technicianId },
        include: { user: { select: { id: true, name: true, isActive: true } } },
      });

      if (!technician) {
        throw new HttpError(404, "Technician profile not found.");
      }

      if (
        !technician.user.isActive ||
        technician.status === TechnicianStatus.ON_LEAVE ||
        technician.status === TechnicianStatus.OFF_DUTY
      ) {
        throw new HttpError(
          400,
          `Technician is not eligible for assignment (status: ${technician.status}).`
        );
      }

      const action = workOrder.assignedTechnicianId
        ? AssignmentAction.REASSIGNED
        : AssignmentAction.ASSIGNED;

      const updated = await tx.workOrder.update({
        where: { id: workOrder.id },
        data: {
          assignedTechnicianId: technician.id,
          assignedByDispatcherId: dispatcherId,
          status: WorkOrderStatus.ASSIGNED,
        },
      });

      if (workOrder.serviceRequestId) {
        await tx.serviceRequest.update({
          where: { id: workOrder.serviceRequestId },
          data: { status: mapWorkOrderStatusToServiceRequestStatus(updated.status) },
        });
      }

      await tx.workOrderAssignmentHistory.create({
        data: {
          workOrderId: workOrder.id,
          technicianId: technician.id,
          assignedByDispatcherId: dispatcherId,
          action,
          matchScoreSnapshot: matchScoreSnapshot ?? null,
          reason: reason ?? null,
        },
      });

      await tx.notification.create({
        data: {
          userId: technician.user.id,
          title: `Work Order ${workOrder.orderNumber} Assigned`,
          message: `You have been assigned to ${workOrder.orderNumber} (${workOrder.category}).`,
          type: "WORK_ORDER_ASSIGNED",
          link: `/work-orders/${workOrder.id}`,
        },
      });

      return { workOrder: updated, technicianUserId: technician.user.id, action };
    });

    emitToUser(result.technicianUserId, "work-order:assigned", {
      workOrderId: result.workOrder.id,
      orderNumber: result.workOrder.orderNumber,
      action: result.action,
      slaDeadline: result.workOrder.slaDeadline,
    });
    emitToRole("dispatcher", "work-order:assigned", {
      workOrderId: result.workOrder.id,
      orderNumber: result.workOrder.orderNumber,
      assignedTechnicianId: result.workOrder.assignedTechnicianId,
      action: result.action,
    });

    return res.json({ workOrder: result.workOrder });
  } catch (err) {
    if (err instanceof HttpError) {
      return res.status(err.status).json({ error: err.message });
    }
    next(err);
  }
}

export const updateWorkOrderStatusSchema = z.object({
  status: z.nativeEnum(WorkOrderStatus),
  cancellationReason: z.string().max(500).optional(),
});

export async function updateWorkOrderStatus(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { id } = req.params;
    const { status: nextStatus, cancellationReason } = req.body as {
      status: WorkOrderStatus;
      cancellationReason?: string;
    };
    const userId = req.user!.userId;
    const role = req.user!.role;

    const workOrder = await prisma.workOrder.findUnique({
      where: { id },
      include: {
        customer: { select: { userId: true } },
      },
    });

    if (!workOrder) {
      return res.status(404).json({ error: "Work order not found." });
    }

    if (role === "TECHNICIAN") {
      const technician = await prisma.technicianProfile.findUnique({
        where: { userId },
        select: { id: true },
      });
      if (!technician || workOrder.assignedTechnicianId !== technician.id) {
        return res.status(403).json({
          error: "You do not have permission to update a work order not assigned to you.",
        });
      }
    }

    if (nextStatus === WorkOrderStatus.COMPLETED) {
      return res.status(400).json({
        error: "Work orders must be completed via dispatcher sign-off.",
      });
    }

    try {
      assertValidWorkOrderTransition(workOrder.status, nextStatus);
    } catch (err) {
      if (err instanceof InvalidWorkOrderTransitionError) {
        return res.status(400).json({ error: err.message });
      }
      throw err;
    }

    const now = new Date();
    const updateData: Record<string, unknown> = { status: nextStatus };

    if (nextStatus === WorkOrderStatus.TRAVELLING) {
      updateData.travelStartedAt = now;
    } else if (nextStatus === WorkOrderStatus.ON_SITE) {
      updateData.arrivedAt = now;
      updateData.slaMet = evaluateArrivalSla(now, workOrder.slaDeadline);
    } else if (nextStatus === WorkOrderStatus.WORK_COMPLETED_AWAITING_CONFIRMATION) {
      updateData.completedAt = now;
    } else if (nextStatus === WorkOrderStatus.UNASSIGNED) {
      updateData.assignedTechnicianId = null;
    } else if (nextStatus === WorkOrderStatus.CANCELLED && cancellationReason) {
      updateData.cancellationReason = cancellationReason;
    }

    const updated = await prisma.$transaction(async (tx) => {
      const wo = await tx.workOrder.update({
        where: { id: workOrder.id },
        data: updateData,
      });

      if (workOrder.serviceRequestId) {
        await tx.serviceRequest.update({
          where: { id: workOrder.serviceRequestId },
          data: { status: mapWorkOrderStatusToServiceRequestStatus(nextStatus) },
        });
      }

      return wo;
    });

    emitToUser(workOrder.customer.userId, "work-order:status-changed", {
      workOrderId: updated.id,
      orderNumber: updated.orderNumber,
      status: updated.status,
      slaMet: updated.slaMet,
    });
    emitToRole("dispatcher", "work-order:status-changed", {
      workOrderId: updated.id,
      orderNumber: updated.orderNumber,
      status: updated.status,
      slaMet: updated.slaMet,
    });

    return res.json({ workOrder: updated });
  } catch (err) {
    next(err);
  }
}

export const completionReportSchema = z.object({
  diagnosticFindings: z.string().min(3).max(2000),
  workPerformed: z.string().min(3).max(2000),
  materialsUsed: z.unknown().optional(),
  partsReplaced: z.unknown().optional(),
});

export async function submitCompletionReport(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { id } = req.params;
    const userId = req.user!.userId;

    const technician = await prisma.technicianProfile.findUnique({
      where: { userId },
      select: { id: true },
    });
    if (!technician) {
      return res.status(404).json({ error: "Technician profile not found." });
    }

    const workOrder = await prisma.workOrder.findUnique({
      where: { id },
      include: { completionReport: true },
    });

    if (!workOrder) {
      return res.status(404).json({ error: "Work order not found." });
    }

    if (workOrder.assignedTechnicianId !== technician.id) {
      return res.status(403).json({
        error: "You can only submit completion reports for work orders assigned to you.",
      });
    }

    if (workOrder.completionReport) {
      return res.status(409).json({
        error: "A completion report has already been submitted for this work order.",
      });
    }

    const extraPartsCost =
      typeof req.body.extraPartsCost === "number" && req.body.extraPartsCost > 0
        ? req.body.extraPartsCost
        : 0;
    const extraPartsDescription =
      typeof req.body.extraPartsDescription === "string" &&
      req.body.extraPartsDescription.trim()
        ? req.body.extraPartsDescription.trim()
        : null;

    const report = await prisma.workCompletionReport.create({
      data: {
        workOrderId: workOrder.id,
        technicianId: technician.id,
        diagnosticFindings: req.body.diagnosticFindings,
        workPerformed: req.body.workPerformed,
        materialsUsed: req.body.materialsUsed ?? undefined,
        partsReplaced: req.body.partsReplaced ?? undefined,
      },
    });

    if (extraPartsCost > 0 || extraPartsDescription) {
      await prisma.workOrder.update({
        where: { id: workOrder.id },
        data: {
          extraPartsCost,
          extraPartsDescription,
        },
      });
    }

    return res.status(201).json({ completionReport: report });
  } catch (err) {
    next(err);
  }
}

export async function signOffWorkOrder(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { id } = req.params;
    const dispatcherId = req.user!.userId;

    const result = await prisma.$transaction(async (tx) => {
      const workOrder = await tx.workOrder.findUnique({
        where: { id },
        include: {
          completionReport: true,
          customer: {
            select: {
              userId: true,
              user: { select: { name: true } },
            },
          },
        },
      });

      if (!workOrder) {
        throw new HttpError(404, "Work order not found.");
      }

      if (workOrder.status !== WorkOrderStatus.WORK_COMPLETED_AWAITING_CONFIRMATION) {
        throw new HttpError(
          400,
          `Work order must be in WORK_COMPLETED_AWAITING_CONFIRMATION status before sign-off (current: ${workOrder.status}).`
        );
      }

      if (!workOrder.completionReport) {
        throw new HttpError(
          400,
          "A technician completion report is required before dispatcher sign-off."
        );
      }

      const bodyExtraCost =
        typeof req.body?.extraPartsCost === "number"
          ? req.body.extraPartsCost
          : undefined;
      const bodyExtraDesc =
        typeof req.body?.extraPartsDescription === "string"
          ? req.body.extraPartsDescription.trim()
          : undefined;

      const finalExtraPartsCost =
        bodyExtraCost !== undefined ? Math.max(0, bodyExtraCost) : workOrder.extraPartsCost ?? 0;
      const finalExtraPartsDescription =
        bodyExtraDesc !== undefined
          ? bodyExtraDesc || null
          : workOrder.extraPartsDescription ?? null;

      const updated = await tx.workOrder.update({
        where: { id: workOrder.id },
        data: {
          dispatcherSignedOff: true,
          dispatcherSignedOffAt: new Date(),
          dispatcherSignedOffBy: dispatcherId,
          status: WorkOrderStatus.COMPLETED,
          extraPartsCost: finalExtraPartsCost,
          extraPartsDescription: finalExtraPartsDescription,
        },
      });

      if (finalExtraPartsCost > 0) {
        const desc = finalExtraPartsDescription || "Extra parts";
        const invoiceNumber = `INV-EP-${Date.now().toString().slice(-6)}`;
        await tx.invoice.create({
          data: {
            invoiceNumber,
            workOrderId: workOrder.id,
            customerId: workOrder.customerId,
            subtotal: finalExtraPartsCost,
            vatAmount: 0,
            totalAmount: finalExtraPartsCost,
            items: {
              create: [
                {
                  description: `${desc} (${workOrder.orderNumber})`,
                  quantity: 1,
                  unitPrice: finalExtraPartsCost,
                  lineTotal: finalExtraPartsCost,
                },
              ],
            },
          },
        });

        const customerName = workOrder.customer.user?.name || "Customer";
        await tx.auditLog.create({
          data: {
            actorId: dispatcherId,
            actorName: req.user?.email || "Dispatcher",
            actorRole: "DISPATCHER",
            category: "BILLING",
            action: "EXTRA_PARTS_BILLED",
            targetEntity: workOrder.orderNumber,
            targetId: workOrder.id,
            severity: "INFO",
            details: `Dispatcher billed ৳${finalExtraPartsCost} for extra parts (${desc}) on ${workOrder.orderNumber} for ${customerName}`,
          },
        });
      }

      if (workOrder.serviceRequestId) {
        await tx.serviceRequest.update({
          where: { id: workOrder.serviceRequestId },
          data: { status: ServiceRequestStatus.RESOLVED },
        });
      }

      await tx.notification.create({
        data: {
          userId: workOrder.customer.userId,
          title: `Work Order ${workOrder.orderNumber} Completed`,
          message: `Your service work order ${workOrder.orderNumber} has been signed off and completed.`,
          type: "WORK_ORDER_COMPLETED",
          link: `/work-orders/${workOrder.id}`,
        },
      });

      return { workOrder: updated, customerUserId: workOrder.customer.userId };
    });

    emitToUser(result.customerUserId, "work-order:completed", {
      workOrderId: result.workOrder.id,
      orderNumber: result.workOrder.orderNumber,
      status: result.workOrder.status,
      dispatcherSignedOff: result.workOrder.dispatcherSignedOff,
    });
    emitToRole("dispatcher", "work-order:completed", {
      workOrderId: result.workOrder.id,
      orderNumber: result.workOrder.orderNumber,
      status: result.workOrder.status,
    });

    await onWorkOrderCompleted(result.workOrder);

    return res.json({ workOrder: result.workOrder });
  } catch (err) {
    if (err instanceof HttpError) {
      return res.status(err.status).json({ error: err.message });
    }
    next(err);
  }
}
