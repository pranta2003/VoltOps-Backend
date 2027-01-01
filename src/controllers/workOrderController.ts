import { Request, Response, NextFunction } from "express";
import {
  AssignmentAction,
  InvoiceStatus,
  LeaveRequestStatus,
  Role,
  ServiceRequestPriority,
  ServiceRequestStatus,
  SubscriptionStatus,
  TechnicianStatus,
  VisitUsageReason,
  WorkOrderStatus,
} from "@prisma/client";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { parsePagination, buildPaginatedResponse } from "../utils/pagination";
import { deleteCache } from "../lib/redis";
import { computeSlaDeadline, evaluateArrivalSla } from "../services/slaService";
import {
  assertValidWorkOrderTransition,
  InvalidWorkOrderTransitionError,
} from "../services/workOrderStateMachine";
import { onWorkOrderCompleted } from "../services/workOrderHooks";
import {
  ensureWorkOrderInvoice,
  formatInvoicePayload,
  isPayAsYouGoPlan,
} from "../services/billingService";
import { INSPECTION_FEE_BDT } from "../constants/pricingCatalog";
import { emitToRole, emitToUser } from "../lib/socket";
import {
  createNotificationIfNotSelf,
  notifyUsersByRole,
} from "../services/notificationService";
import {
  formatWorkOrderForCustomer,
  resolveDispatcherMap,
  stripLaborSuffix,
} from "../services/customerContactSanitizer";

async function hasActiveApprovedLeave(
  tx: { leaveRequest?: { findFirst?: (...args: any[]) => Promise<any> } },
  technicianId: string,
  now: Date
): Promise<boolean> {
  if (typeof tx.leaveRequest?.findFirst !== "function") {
    return false;
  }
  const startOfToday = new Date(now);
  startOfToday.setUTCHours(0, 0, 0, 0);
  const endOfToday = new Date(now);
  endOfToday.setUTCHours(23, 59, 59, 999);

  const activeLeave = await tx.leaveRequest.findFirst({
    where: {
      technicianId,
      status: LeaveRequestStatus.APPROVED,
      startDate: { lte: endOfToday },
      endDate: { gte: startOfToday },
    },
    select: { id: true },
  });
  return Boolean(activeLeave);
}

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
              zone: true,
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
              department: true,
              designation: true,
              status: true,
              user:
                role === "CUSTOMER"
                  ? { select: { id: true, name: true } }
                  : { select: { id: true, name: true, email: true } },
            },
          },
          completionReport: true,
          serviceConfirmation: true,
          invoice: {
            select: {
              id: true,
              invoiceNumber: true,
              status: true,
              totalAmount: true,
              currency: true,
              issuedAt: true,
              paidAt: true,
            },
          },
        },
      }),
    ]);

    if (role === "CUSTOMER") {
      const dispatcherMap = await resolveDispatcherMap(
        prisma,
        workOrders.flatMap((wo) => [
          wo.assignedByDispatcherId,
          wo.dispatcherSignedOffBy,
        ])
      );
      const customerOrders = workOrders.map((wo) =>
        formatWorkOrderForCustomer(wo, dispatcherMap)
      );
      return res.json(buildPaginatedResponse(customerOrders, total, page, limit));
    }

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

      const isPayAsYouGo = activeSub.plan.code === "PLAN_A";
      const isPlanDOverride =
        activeSub.plan.code === "PLAN_D" &&
        activeSub.customIncludedVisits === null;

      if (!isPayAsYouGo && !isPlanDOverride) {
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
      } else if (isPayAsYouGo && activeSub.visitAllowance) {
        await tx.visitAllowance.update({
          where: { id: activeSub.visitAllowance.id },
          data: {
            consumedVisits: { increment: 1 },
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
      const workOrder = await tx.workOrder.findUnique({
        where: { id },
        include: {
          serviceRequest: { select: { facilityAddress: true, zone: true } },
          customer: { select: { userId: true } },
          assignedTechnician: { select: { id: true, userId: true, status: true } },
        },
      });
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

      const previousTechnicianId = workOrder.assignedTechnicianId ?? null;
      const previousTechUserId = workOrder.assignedTechnician?.userId ?? null;
      const previousTechStatus = workOrder.assignedTechnician?.status ?? null;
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

      if (typeof tx.technicianProfile?.update === "function") {
        await Promise.resolve(
          tx.technicianProfile.update({
            where: { id: technician.id },
            data: { status: TechnicianStatus.ON_JOB },
          })
        ).catch(() => {});
      }

      if (
        previousTechnicianId &&
        previousTechnicianId !== technician.id &&
        typeof tx.workOrder?.count === "function" &&
        typeof tx.technicianProfile?.update === "function"
      ) {
        const prevRemainingActive = await tx.workOrder.count({
          where: {
            id: { not: workOrder.id },
            assignedTechnicianId: previousTechnicianId,
            status: {
              notIn: [WorkOrderStatus.COMPLETED, WorkOrderStatus.CANCELLED],
            },
          },
        });
        if (
          prevRemainingActive === 0 &&
          previousTechStatus !== TechnicianStatus.ON_LEAVE
        ) {
          const prevOnLeave = await hasActiveApprovedLeave(
            tx,
            previousTechnicianId,
            new Date()
          );
          if (!prevOnLeave) {
            await Promise.resolve(
              tx.technicianProfile.update({
                where: { id: previousTechnicianId },
                data: { status: TechnicianStatus.AVAILABLE },
              })
            ).catch(() => {});
          }
        }
      }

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

      const location = workOrder.serviceRequest?.facilityAddress || "assigned site";
      const isReassigned =
        action === AssignmentAction.REASSIGNED &&
        previousTechUserId &&
        previousTechUserId !== technician.user.id;

      // Notify assigned technician (with urgency & location), never self
      await createNotificationIfNotSelf(tx, {
        recipientId: technician.user.id,
        actorId: dispatcherId,
        title: `New Work Order ${workOrder.orderNumber} Assigned`,
        message: `${workOrder.category} (${workOrder.priority}) at ${location}.`,
        type: "WORK_ORDER_ASSIGNED",
        link: `/technician`,
        emitSocket: false,
      });

      // Notify previously assigned technician if reassigned away
      if (isReassigned && previousTechUserId) {
        await createNotificationIfNotSelf(tx, {
          recipientId: previousTechUserId,
          actorId: dispatcherId,
          title: `Work Order ${workOrder.orderNumber} Reassigned`,
          message: `Work order ${workOrder.orderNumber} has been reassigned to another technician.`,
          type: "WORK_ORDER_REASSIGNED",
          link: `/technician`,
          emitSocket: false,
        });
      }

      // Notify customer with technician name & trade only (no personal phone/email)
      if (workOrder.customer?.userId) {
        await createNotificationIfNotSelf(tx, {
          recipientId: workOrder.customer.userId,
          actorId: dispatcherId,
          title: `Technician Assigned — ${workOrder.orderNumber}`,
          message: `${technician.user.name} (${workOrder.category}) has been assigned to your service request.`,
          type: "TECHNICIAN_ASSIGNED",
          link: `/customer`,
          emitSocket: false,
        });
      }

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
    emitToRole("dispatcher", "technician:availability-changed", {
      technicianId: result.workOrder.assignedTechnicianId,
      status: "BUSY",
      workOrderId: result.workOrder.id,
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
        assignedTechnician: { select: { userId: true, status: true } },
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

      if (
        workOrder.assignedTechnicianId &&
        typeof tx.technicianProfile?.update === "function"
      ) {
        if (nextStatus === WorkOrderStatus.TRAVELLING) {
          await tx.technicianProfile
            .update({
              where: { id: workOrder.assignedTechnicianId },
              data: { status: TechnicianStatus.TRAVELLING },
            })
            .catch(() => {});
        } else if (nextStatus === WorkOrderStatus.ON_SITE) {
          await tx.technicianProfile
            .update({
              where: { id: workOrder.assignedTechnicianId },
              data: { status: TechnicianStatus.ON_JOB },
            })
            .catch(() => {});
        } else if (
          (nextStatus === WorkOrderStatus.CANCELLED ||
            nextStatus === WorkOrderStatus.UNASSIGNED) &&
          typeof tx.workOrder?.count === "function"
        ) {
          const otherActive = await tx.workOrder.count({
            where: {
              id: { not: workOrder.id },
              assignedTechnicianId: workOrder.assignedTechnicianId,
              status: {
                notIn: [WorkOrderStatus.COMPLETED, WorkOrderStatus.CANCELLED],
              },
            },
          });
          if (
            otherActive === 0 &&
            workOrder.assignedTechnician?.status !== TechnicianStatus.ON_LEAVE
          ) {
            const onLeaveToday = await hasActiveApprovedLeave(
              tx,
              workOrder.assignedTechnicianId,
              now
            );
            if (!onLeaveToday) {
              await Promise.resolve(
                tx.technicianProfile.update({
                  where: { id: workOrder.assignedTechnicianId },
                  data: { status: TechnicianStatus.AVAILABLE },
                })
              ).catch(() => {});
            }
          }
        }
      }

      return wo;
    });

    // Role-relevant, non-self-action notifications after status transition
    if (nextStatus === WorkOrderStatus.TRAVELLING) {
      await createNotificationIfNotSelf(prisma, {
        recipientId: workOrder.customer.userId,
        actorId: userId,
        type: "TECHNICIAN_ON_THE_WAY",
        title: `Technician On the Way — ${updated.orderNumber}`,
        message: `Your assigned technician is on the way for ${updated.category}.`,
        link: "/customer",
      }).catch(() => {});
    } else if (nextStatus === WorkOrderStatus.ON_SITE) {
      await createNotificationIfNotSelf(prisma, {
        recipientId: workOrder.customer.userId,
        actorId: userId,
        type: "TECHNICIAN_ARRIVED",
        title: `Technician Arrived — ${updated.orderNumber}`,
        message: `Your assigned technician has arrived on site for ${updated.orderNumber}.`,
        link: "/customer",
      }).catch(() => {});

      if (updated.slaMet === false) {
        await notifyUsersByRole(prisma, {
          role: Role.DISPATCHER,
          actorId: userId,
          type: "SLA_BREACH",
          title: `SLA Breach — ${updated.orderNumber}`,
          message: `Technician arrived after SLA deadline on ${updated.orderNumber} (${updated.priority}).`,
          link: "/dispatcher",
        }).catch(() => {});
        await notifyUsersByRole(prisma, {
          role: Role.ADMIN,
          actorId: userId,
          type: "SLA_BREACH",
          title: `Critical SLA Breach — ${updated.orderNumber}`,
          message: `Arrival SLA was breached on ${updated.orderNumber} (${updated.category}).`,
          link: "/admin/audit",
        }).catch(() => {});
      }
    } else if (
      nextStatus === WorkOrderStatus.WORK_COMPLETED_AWAITING_CONFIRMATION
    ) {
      await notifyUsersByRole(prisma, {
        role: Role.DISPATCHER,
        actorId: userId,
        type: "COMPLETION_AWAITING_APPROVAL",
        title: `Completion Awaiting Sign-Off — ${updated.orderNumber}`,
        message: `Technician marked ${updated.orderNumber} complete and ready for dispatcher approval.`,
        link: "/dispatcher",
      }).catch(() => {});
    } else if (nextStatus === WorkOrderStatus.CANCELLED) {
      if (workOrder.assignedTechnician?.userId) {
        await createNotificationIfNotSelf(prisma, {
          recipientId: workOrder.assignedTechnician.userId,
          actorId: userId,
          type: "WORK_ORDER_CANCELLED",
          title: `Work Order ${updated.orderNumber} Cancelled`,
          message: cancellationReason
            ? `Cancelled: ${cancellationReason}`
            : `Work order ${updated.orderNumber} has been cancelled.`,
          link: "/technician",
        }).catch(() => {});
      }
      await createNotificationIfNotSelf(prisma, {
        recipientId: workOrder.customer.userId,
        actorId: userId,
        type: "WORK_ORDER_CANCELLED",
        title: `Work Order ${updated.orderNumber} Cancelled`,
        message: cancellationReason
          ? `Your work order was cancelled: ${cancellationReason}`
          : `Your work order ${updated.orderNumber} has been cancelled.`,
        link: "/customer",
      }).catch(() => {});
    }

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

export const completionReportSchema = z
  .object({
    diagnosticFindings: z.string().max(2000).optional(),
    workPerformed: z.string().max(2000).optional(),
    notes: z.string().max(2000).optional(),
    completionNotes: z.string().max(2000).optional(),
    laborHours: z.unknown().optional(),
    materialsUsed: z.unknown().optional(),
    partsUsed: z.unknown().optional(),
    partsReplaced: z.unknown().optional(),
    extraPartsCost: z.coerce.number().min(0).optional(),
    extraPartsDescription: z.string().max(1000).nullable().optional(),
  })
  .refine(
    (data) => {
      const candidate =
        stripLaborSuffix(data.workPerformed) ||
        stripLaborSuffix(data.diagnosticFindings) ||
        stripLaborSuffix(data.completionNotes) ||
        stripLaborSuffix(data.notes) ||
        "";
      return candidate.length >= 3;
    },
    {
      message:
        "Completion notes / workPerformed / diagnosticFindings must be at least 3 characters.",
    }
  );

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

    const rawWorkPerformed =
      req.body.workPerformed ??
      req.body.completionNotes ??
      req.body.notes ??
      req.body.diagnosticFindings;
    const rawDiagnostic =
      req.body.diagnosticFindings ??
      req.body.completionNotes ??
      req.body.notes ??
      req.body.workPerformed;

    const cleanWorkPerformed =
      stripLaborSuffix(rawWorkPerformed) || "Service work completed.";
    const cleanDiagnostic =
      stripLaborSuffix(rawDiagnostic) || cleanWorkPerformed;

    const resolvedMaterials =
      req.body.materialsUsed !== undefined
        ? req.body.materialsUsed
        : req.body.partsUsed !== undefined
          ? req.body.partsUsed
          : undefined;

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
        diagnosticFindings: cleanDiagnostic,
        workPerformed: cleanWorkPerformed,
        materialsUsed: resolvedMaterials ?? undefined,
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

    const hasPartsText =
      typeof resolvedMaterials === "string" && resolvedMaterials.trim().length > 0;

    await notifyUsersByRole(prisma, {
      role: Role.DISPATCHER,
      actorId: userId,
      type: extraPartsCost > 0 ? "EXTRA_PARTS_SUBMITTED" : "COMPLETION_REPORT_SUBMITTED",
      title:
        extraPartsCost > 0
          ? `Extra-Parts Cost Awaiting Approval — ${workOrder.orderNumber}`
          : `Completion Report Submitted — ${workOrder.orderNumber}`,
      message:
        extraPartsCost > 0
          ? `Technician submitted extra parts (৳${extraPartsCost}${extraPartsDescription ? ` — ${extraPartsDescription}` : ""}) for ${workOrder.orderNumber}.`
          : hasPartsText
            ? `Technician submitted completion report with parts used ("${String(resolvedMaterials).trim()}") for ${workOrder.orderNumber} — confirm extra parts cost at sign-off.`
            : `Technician submitted completion report for ${workOrder.orderNumber} awaiting dispatcher sign-off.`,
      link: "/dispatcher",
    }).catch(() => {});

    return res.status(201).json({ completionReport: report });
  } catch (err) {
    next(err);
  }
}

const optionalNonNegativeNumber = z.preprocess(
  (val) => (val === "" || val === null || val === undefined ? undefined : val),
  z.coerce.number().min(0, "Amount must be non-negative.").optional()
);

export const signOffWorkOrderSchema = z.object({
  laborFee: optionalNonNegativeNumber,
  extraPartsCost: optionalNonNegativeNumber,
  extraPartsDescription: z.string().max(1000).nullable().optional(),
  materialsUsed: z.unknown().optional(),
  partsUsed: z.unknown().optional(),
  dispatcherNote: z.string().max(2000).nullable().optional(),
  approvalNote: z.string().max(2000).nullable().optional(),
});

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
          assignedTechnician: {
            select: { userId: true, status: true },
          },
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

      let activeSubPlanCode: string | null = null;
      if (typeof tx.customerSubscription?.findFirst === "function") {
        const activeSub = await tx.customerSubscription.findFirst({
          where: {
            customerId: workOrder.customerId,
            status: SubscriptionStatus.ACTIVE,
          },
          include: { plan: { select: { code: true } } },
          orderBy: { createdAt: "desc" },
        });
        activeSubPlanCode = activeSub?.plan?.code ?? null;
      }

      const isPayg = isPayAsYouGoPlan({
        planCodeSnapshot: workOrder.planCodeSnapshot,
        activeSubPlanCode,
      });

      const parsedLaborFee =
        req.body?.laborFee !== undefined &&
        req.body?.laborFee !== null &&
        req.body?.laborFee !== ""
          ? Number(req.body.laborFee)
          : undefined;
      const bodyLaborFee =
        parsedLaborFee !== undefined && Number.isFinite(parsedLaborFee)
          ? Math.max(0, parsedLaborFee)
          : undefined;

      const finalLaborFee = isPayg
        ? (bodyLaborFee ??
          (typeof workOrder.laborFee === "number" && Number.isFinite(workOrder.laborFee)
            ? workOrder.laborFee
            : INSPECTION_FEE_BDT))
        : 0;

      const parsedExtraCost =
        req.body?.extraPartsCost !== undefined &&
        req.body?.extraPartsCost !== null &&
        req.body?.extraPartsCost !== ""
          ? Number(req.body.extraPartsCost)
          : undefined;
      const bodyExtraCost =
        parsedExtraCost !== undefined && Number.isFinite(parsedExtraCost)
          ? parsedExtraCost
          : undefined;

      const rawMaterials =
        req.body?.materialsUsed !== undefined
          ? req.body.materialsUsed
          : req.body?.partsUsed;

      const bodyExtraDesc =
        typeof req.body?.extraPartsDescription === "string"
          ? req.body.extraPartsDescription.trim()
          : typeof rawMaterials === "string"
            ? rawMaterials.trim()
            : undefined;

      const rawDispatcherNote =
        typeof req.body?.dispatcherNote === "string"
          ? req.body.dispatcherNote
          : typeof req.body?.approvalNote === "string"
            ? req.body.approvalNote
            : undefined;
      const finalDispatcherNote =
        rawDispatcherNote !== undefined
          ? rawDispatcherNote.trim() || null
          : undefined;

      const finalExtraPartsCost =
        bodyExtraCost !== undefined ? Math.max(0, bodyExtraCost) : workOrder.extraPartsCost ?? 0;
      const finalExtraPartsDescription =
        bodyExtraDesc !== undefined
          ? bodyExtraDesc || null
          : workOrder.extraPartsDescription ?? null;

      if (
        rawMaterials !== undefined &&
        typeof tx.workCompletionReport?.update === "function"
      ) {
        await tx.workCompletionReport.update({
          where: { id: workOrder.completionReport.id },
          data: { materialsUsed: rawMaterials },
        });
      }

      const now = new Date();
      const updated = await tx.workOrder.update({
        where: { id: workOrder.id },
        data: {
          dispatcherSignedOff: true,
          dispatcherSignedOffAt: now,
          dispatcherSignedOffBy: dispatcherId,
          status: WorkOrderStatus.COMPLETED,
          laborFee: finalLaborFee,
          extraPartsCost: finalExtraPartsCost,
          extraPartsDescription: finalExtraPartsDescription,
          ...(finalDispatcherNote !== undefined
            ? { dispatcherNote: finalDispatcherNote }
            : {}),
        },
      });

      // Unified single invoice creation path for Pay-As-You-Go labor + approved extra parts
      const invoice = await ensureWorkOrderInvoice(tx, {
        id: workOrder.id,
        orderNumber: workOrder.orderNumber,
        customerId: workOrder.customerId,
        planCodeSnapshot: workOrder.planCodeSnapshot,
        activeSubPlanCode,
        laborFee: finalLaborFee,
        extraPartsCost: finalExtraPartsCost,
        extraPartsDescription: finalExtraPartsDescription,
      });

      if (finalExtraPartsCost > 0) {
        const desc = finalExtraPartsDescription || "Extra parts";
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

      if (
        workOrder.assignedTechnicianId &&
        typeof tx.workOrder?.count === "function" &&
        typeof tx.technicianProfile?.update === "function"
      ) {
        const remainingActive = await tx.workOrder.count({
          where: {
            id: { not: workOrder.id },
            assignedTechnicianId: workOrder.assignedTechnicianId,
            status: {
              notIn: [WorkOrderStatus.COMPLETED, WorkOrderStatus.CANCELLED],
            },
          },
        });
        if (
          remainingActive === 0 &&
          workOrder.assignedTechnician?.status !== TechnicianStatus.ON_LEAVE
        ) {
          const onLeaveToday = await hasActiveApprovedLeave(
            tx,
            workOrder.assignedTechnicianId,
            now
          );
          if (!onLeaveToday) {
            await Promise.resolve(
              tx.technicianProfile.update({
                where: { id: workOrder.assignedTechnicianId },
                data: { status: TechnicianStatus.AVAILABLE },
              })
            ).catch(() => {});
          }
        }
      }

      await createNotificationIfNotSelf(tx, {
        recipientId: workOrder.customer.userId,
        actorId: dispatcherId,
        title:
          finalExtraPartsCost > 0
            ? `Work Order ${workOrder.orderNumber} Completed — Parts Invoice Ready`
            : `Work Order ${workOrder.orderNumber} Completed`,
        message:
          finalExtraPartsCost > 0
            ? `Your service work order ${workOrder.orderNumber} is complete. Extra parts (${finalExtraPartsDescription || "parts"}) cost ৳${finalExtraPartsCost} — invoice is ready to pay.`
            : `Your service work order ${workOrder.orderNumber} has been signed off and completed.`,
        type: "WORK_ORDER_COMPLETED",
        link: `/work-orders/${workOrder.id}`,
        emitSocket: false,
      });

      if (workOrder.assignedTechnician?.userId) {
        await createNotificationIfNotSelf(tx, {
          recipientId: workOrder.assignedTechnician.userId,
          actorId: dispatcherId,
          title:
            finalExtraPartsCost > 0
              ? `Completion & Extra Parts Approved — ${workOrder.orderNumber}`
              : `Work Order ${workOrder.orderNumber} Signed Off`,
          message:
            finalExtraPartsCost > 0
              ? `Dispatcher approved your completion report and extra parts (৳${finalExtraPartsCost}) on ${workOrder.orderNumber}.`
              : `Dispatcher approved and signed off ${workOrder.orderNumber}.`,
          type:
            finalExtraPartsCost > 0
              ? "EXTRA_PARTS_APPROVED"
              : "COMPLETION_APPROVED",
          link: `/technician`,
          emitSocket: false,
        });
      }

      return {
        workOrder: updated,
        invoice,
        customerUserId: workOrder.customer.userId,
      };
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
    if (result.workOrder.assignedTechnicianId) {
      emitToRole("dispatcher", "technician:availability-changed", {
        technicianId: result.workOrder.assignedTechnicianId,
        workOrderId: result.workOrder.id,
      });
    }

    await onWorkOrderCompleted(result.workOrder);

    return res.json({
      workOrder: result.workOrder,
      invoice: result.invoice ? formatInvoicePayload(result.invoice) : null,
    });
  } catch (err) {
    if (err instanceof HttpError) {
      return res.status(err.status).json({ error: err.message });
    }
    next(err);
  }
}
