import { Request, Response, NextFunction } from "express";
import {
  ServiceRequestStatus,
  TechnicianStatus,
  WorkOrderStatus,
} from "@prisma/client";
import { prisma } from "../lib/prisma";
import { listWorkOrders } from "./workOrderController";
import { listServiceRequests } from "./requestController";
import {
  SUPPRESSED_AUDIT_NOTIFICATION_TYPES,
  deduplicateAuditEvents,
  formatAuditLogRecord,
  formatNotificationAuditEntry,
  toActionLabel,
} from "../utils/auditFormatter";

/**
 * GET /api/dispatcher/metrics
 * Returns live operational counts and SLA compliance rate for the dispatcher dashboard.
 */
export async function getDispatcherMetrics(
  _req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const [
      activeWorkOrders,
      unassignedWorkOrders,
      pendingRequests,
      availableTechnicians,
      slaEvaluatedCount,
      slaMetCount,
    ] = await Promise.all([
      prisma.workOrder.count({
        where: {
          status: {
            notIn: [WorkOrderStatus.COMPLETED, WorkOrderStatus.CANCELLED],
          },
        },
      }),
      prisma.workOrder.count({
        where: { status: WorkOrderStatus.UNASSIGNED },
      }),
      prisma.serviceRequest.count({
        where: {
          status: {
            in: [ServiceRequestStatus.NEW, ServiceRequestStatus.REVIEWING],
          },
        },
      }),
      prisma.technicianProfile.count({
        where: { status: TechnicianStatus.AVAILABLE },
      }),
      prisma.workOrder.count({
        where: { slaMet: { not: null } },
      }),
      prisma.workOrder.count({
        where: { slaMet: true },
      }),
    ]);

    const slaComplianceRate =
      slaEvaluatedCount > 0
        ? Number(((slaMetCount / slaEvaluatedCount) * 100).toFixed(2))
        : 100;

    return res.status(200).json({
      activeWorkOrders,
      unassignedWorkOrders,
      pendingRequests,
      availableTechnicians,
      slaComplianceRate,
    });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/dispatcher/work-orders
 * Reuses the existing paginated/filtered work order query logic.
 */
export async function getDispatcherWorkOrders(
  req: Request,
  res: Response,
  next: NextFunction
) {
  return listWorkOrders(req, res, next);
}

/**
 * GET /api/dispatcher/requests
 * Reuses the existing paginated/filtered service request query logic.
 */
export async function getDispatcherRequests(
  req: Request,
  res: Response,
  next: NextFunction
) {
  return listServiceRequests(req, res, next);
}

/**
 * GET /api/dispatcher/events
 * Returns recent operational events across assignment history, audit logs, and notifications, newest-first.
 */
export async function getDispatcherEvents(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const rawLimit = Number(req.query.limit);
    const limit =
      Number.isFinite(rawLimit) && rawLimit >= 1
        ? Math.min(Math.floor(rawLimit), 100)
        : 30;

    const fetchLimit = Math.min(limit * 2, 200);

    const [assignments, auditLogs, notifications] = await Promise.all([
      prisma.workOrderAssignmentHistory.findMany({
        take: fetchLimit,
        orderBy: { createdAt: "desc" },
        include: {
          workOrder: { select: { id: true, orderNumber: true } },
          technician: {
            select: {
              id: true,
              employeeId: true,
              user: { select: { name: true } },
            },
          },
        },
      }),
      prisma.auditLog.findMany({
        take: fetchLimit,
        orderBy: { timestamp: "desc" },
      }),
      prisma.notification.findMany({
        where: {
          type: {
            notIn: Array.from(SUPPRESSED_AUDIT_NOTIFICATION_TYPES),
          },
        },
        take: fetchLimit,
        orderBy: { createdAt: "desc" },
      }),
    ]);

    const dispatcherIds = Array.from(
      new Set(
        assignments
          .map((a) => a.assignedByDispatcherId)
          .filter((id): id is string => Boolean(id))
      )
    );
    const dispatcherUsers =
      dispatcherIds.length > 0 && typeof prisma.user?.findMany === "function"
        ? await prisma.user.findMany({
            where: { id: { in: dispatcherIds } },
            select: { id: true, name: true },
          })
        : [];
    const dispatcherNameMap = new Map(
      dispatcherUsers.map((u) => [u.id, u.name?.trim() || "Dispatcher"])
    );

    const assignmentEvents = assignments.map((a) => {
      const techName = a.technician?.user?.name?.trim() || a.technician?.employeeId || "Technician";
      const orderNumber = a.workOrder?.orderNumber?.trim() || a.workOrderId;
      const actorName =
        (a.assignedByDispatcherId &&
          dispatcherNameMap.get(a.assignedByDispatcherId)) ||
        "Dispatcher";
      const actionLabel =
        a.action === "ASSIGNED"
          ? "Work Order Assigned"
          : `Work Order ${a.action.charAt(0) + a.action.slice(1).toLowerCase()}`;
      const summary = `${a.action === "ASSIGNED" ? "Assigned" : toActionLabel(a.action)} ${techName} to ${orderNumber}`;
      return {
        id: `assignment_${a.id}`,
        source: "ASSIGNMENT",
        action: a.action,
        actionLabel,
        actorName,
        actorRole: "DISPATCHER",
        targetLabel: orderNumber || null,
        targetId: orderNumber || null,
        summary,
        title: actionLabel,
        description: summary,
        severity: "INFO",
        createdAt: a.createdAt,
        timestamp: a.createdAt,
        metadata: {
          workOrderId: a.workOrderId,
          technicianId: a.technicianId,
          matchScoreSnapshot: a.matchScoreSnapshot,
        },
      };
    });

    const auditEvents = auditLogs.map((log) => {
      const formatted = formatAuditLogRecord(log, {
        idPrefix: "audit_",
        source: "AUDIT",
      });
      return {
        ...formatted,
        title: formatted.actionLabel,
        description: formatted.summary,
        metadata: {
          category: log.category,
          severity: log.severity,
          targetEntity: log.targetEntity,
          targetId: log.targetId,
        },
      };
    });

    const operationalNotificationEvents = notifications
      .filter(
        (n) =>
          !SUPPRESSED_AUDIT_NOTIFICATION_TYPES.has(
            (n.type || "").trim().toUpperCase()
          )
      )
      .map((n) => formatNotificationAuditEntry(n));

    const events = deduplicateAuditEvents([
      ...assignmentEvents,
      ...auditEvents,
      ...operationalNotificationEvents,
    ]).slice(0, limit);

    return res.status(200).json({ data: events, events });
  } catch (err) {
    next(err);
  }
}
