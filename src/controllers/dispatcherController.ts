import { Request, Response, NextFunction } from "express";
import {
  ServiceRequestStatus,
  TechnicianStatus,
  WorkOrderStatus,
} from "@prisma/client";
import { prisma } from "../lib/prisma";
import { listWorkOrders } from "./workOrderController";
import { listServiceRequests } from "./requestController";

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

    const [assignments, auditLogs, notifications] = await Promise.all([
      prisma.workOrderAssignmentHistory.findMany({
        take: limit,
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
        take: limit,
        orderBy: { timestamp: "desc" },
      }),
      prisma.notification.findMany({
        take: limit,
        orderBy: { createdAt: "desc" },
      }),
    ]);

    const events = [
      ...assignments.map((a) => {
        const techName = a.technician.user.name || a.technician.employeeId;
        const actionLabel =
          a.action === "ASSIGNED"
            ? "Work Order Assigned"
            : `Work Order ${a.action.charAt(0) + a.action.slice(1).toLowerCase()}`;
        const summary = `${a.action === "ASSIGNED" ? "Assigned" : a.action} ${techName} to ${a.workOrder.orderNumber}`;
        return {
          id: `assignment_${a.id}`,
          source: "ASSIGNMENT",
          action: a.action,
          actionLabel,
          actorName: "Dispatcher",
          actorRole: "DISPATCHER",
          targetLabel: a.workOrder.orderNumber,
          summary,
          title: actionLabel,
          description: summary,
          timestamp: a.createdAt,
          metadata: {
            workOrderId: a.workOrderId,
            technicianId: a.technicianId,
            matchScoreSnapshot: a.matchScoreSnapshot,
          },
        };
      }),
      ...auditLogs.map((log) => {
        const actorName = log.actorName?.trim() || "System";
        const actorRole = log.actorRole || "SYSTEM";
        const targetLabel = log.targetEntity?.trim() || log.category;
        const actionLabel = log.action
          .split(/[_\s]+/)
          .filter(Boolean)
          .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
          .join(" ");
        const summary =
          log.details?.trim() ||
          `${actorName} (${actorRole}) performed ${actionLabel} on ${targetLabel}`;
        return {
          id: `audit_${log.id}`,
          source: "AUDIT",
          action: log.action,
          actionLabel,
          actorName,
          actorRole,
          targetLabel,
          summary,
          title: actionLabel,
          description: summary,
          timestamp: log.timestamp,
          metadata: {
            category: log.category,
            severity: log.severity,
            targetEntity: log.targetEntity,
            targetId: log.targetId,
          },
        };
      }),
      ...notifications.map((n) => ({
        id: `notification_${n.id}`,
        source: "NOTIFICATION",
        action: n.type,
        title: n.title,
        description: n.message,
        timestamp: n.createdAt,
        metadata: {
          userId: n.userId,
          link: n.link,
          read: n.read,
        },
      })),
    ]
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      .slice(0, limit);

    return res.status(200).json({ data: events, events });
  } catch (err) {
    next(err);
  }
}
