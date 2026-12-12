import { Request, Response, NextFunction } from "express";
import { PrismaClient, Role, SubscriptionStatus } from "@prisma/client";
import { parsePagination, buildPaginatedResponse } from "../utils/pagination";

const prisma = new PrismaClient();

export interface DerivedNotification {
  id: string;
  userId: string;
  title: string;
  message: string;
  type: "SUBSCRIPTION" | "SERVICE_REQUEST" | "WORK_ORDER" | "SYSTEM";
  read: boolean;
  createdAt: Date;
  metadata?: Record<string, unknown>;
}

function formatStatusLabel(status: string): string {
  switch (status) {
    case "PENDING":
    case "SUBMITTED":
      return "Logged";
    case "UNASSIGNED":
      return "Pending Dispatch";
    case "ASSIGNED":
      return "Assigned";
    case "IN_PROGRESS":
    case "EN_ROUTE":
    case "ON_SITE":
      return "In Progress";
    case "COMPLETED":
      return "Completed";
    case "CANCELLED":
      return "Cancelled";
    default:
      return status
        .toLowerCase()
        .split("_")
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join(" ");
  }
}

export async function listNotifications(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const userId = req.user!.userId;
    const role = req.user!.role;
    const { page, limit, skip } = parsePagination(
      req.query as Record<string, unknown>,
      ["createdAt", "read"],
      "createdAt"
    );

    const derived: DerivedNotification[] = [];

    if (role === Role.CUSTOMER) {
      const customerProfile = await prisma.customerProfile.findUnique({
        where: { userId },
        select: { id: true },
      });

      if (customerProfile) {
        const [activeSub, serviceRequests, workOrders] = await Promise.all([
          prisma.customerSubscription.findFirst({
            where: {
              customerId: customerProfile.id,
              status: SubscriptionStatus.ACTIVE,
            },
            include: { plan: true },
            orderBy: { createdAt: "desc" },
          }),
          prisma.serviceRequest.findMany({
            where: { customerId: customerProfile.id },
            orderBy: { updatedAt: "desc" },
            take: 20,
          }),
          prisma.workOrder.findMany({
            where: { customerId: customerProfile.id },
            orderBy: { updatedAt: "desc" },
            take: 20,
          }),
        ]);

        if (activeSub) {
          const windowLabel = activeSub.plan.coverageWindow
            ? ` — ${activeSub.plan.coverageWindow}`
            : "";
          derived.push({
            id: `sub-${activeSub.id}`,
            userId,
            title: `${activeSub.plan.name}${windowLabel} Active`,
            message: `Your ${activeSub.plan.name} subscription is active.`,
            type: "SUBSCRIPTION",
            read: false,
            createdAt: activeSub.startDate ?? activeSub.createdAt,
            metadata: {
              subscriptionId: activeSub.id,
              planCode: activeSub.plan.code,
            },
          });
        }

        for (const sr of serviceRequests) {
          const statusLabel = formatStatusLabel(sr.status);
          derived.push({
            id: `sr-${sr.id}-${sr.status}`,
            userId,
            title: `Service Request ${sr.trackingNumber} ${statusLabel}`,
            message: `${sr.category} (${sr.priority}) — ${statusLabel}`,
            type: "SERVICE_REQUEST",
            read: false,
            createdAt: sr.updatedAt ?? sr.createdAt,
            metadata: {
              serviceRequestId: sr.id,
              trackingNumber: sr.trackingNumber,
              status: sr.status,
            },
          });
        }

        for (const wo of workOrders) {
          const statusLabel = formatStatusLabel(wo.status);
          const hasExtraParts =
            wo.status === "COMPLETED" && (wo.extraPartsCost ?? 0) > 0;
          const title = hasExtraParts
            ? `Work Order ${wo.orderNumber} Completed — Extra part needed (${wo.extraPartsDescription || "Extra parts"}): ৳${wo.extraPartsCost} due`
            : `Work Order ${wo.orderNumber} ${statusLabel}`;
          derived.push({
            id: `wo-${wo.id}-${wo.status}`,
            userId,
            title,
            message: `${wo.category} (${wo.priority}) — ${statusLabel}`,
            type: "WORK_ORDER",
            read: false,
            createdAt: wo.updatedAt ?? wo.createdAt,
            metadata: {
              workOrderId: wo.id,
              orderNumber: wo.orderNumber,
              status: wo.status,
              extraPartsCost: wo.extraPartsCost,
            },
          });
        }
      }
    } else if (role === Role.TECHNICIAN) {
      const techProfile = await prisma.technicianProfile.findUnique({
        where: { userId },
        select: { id: true },
      });

      if (techProfile) {
        const workOrders = await prisma.workOrder.findMany({
          where: { assignedTechnicianId: techProfile.id },
          orderBy: { updatedAt: "desc" },
          take: 25,
        });

        for (const wo of workOrders) {
          const statusLabel = formatStatusLabel(wo.status);
          const hasExtraParts =
            wo.status === "COMPLETED" && (wo.extraPartsCost ?? 0) > 0;
          const title = hasExtraParts
            ? `Work Order ${wo.orderNumber} Completed — Extra part needed (${wo.extraPartsDescription || "Extra parts"}): ৳${wo.extraPartsCost} due`
            : `Work Order ${wo.orderNumber} ${statusLabel}`;
          derived.push({
            id: `wo-${wo.id}-${wo.status}`,
            userId,
            title,
            message: `${wo.category} (${wo.priority}) — ${statusLabel}`,
            type: "WORK_ORDER",
            read: false,
            createdAt: wo.updatedAt ?? wo.createdAt,
            metadata: {
              workOrderId: wo.id,
              orderNumber: wo.orderNumber,
              status: wo.status,
              extraPartsCost: wo.extraPartsCost,
            },
          });
        }
      }
    } else if (role === Role.DISPATCHER || role === Role.ADMIN) {
      const workOrders = await prisma.workOrder.findMany({
        orderBy: { updatedAt: "desc" },
        take: 25,
      });

      for (const wo of workOrders) {
        const statusLabel = formatStatusLabel(wo.status);
        const hasExtraParts =
          role === Role.ADMIN &&
          wo.status === "COMPLETED" &&
          (wo.extraPartsCost ?? 0) > 0;
        const title = hasExtraParts
          ? `Extra parts charge ৳${wo.extraPartsCost} billed on ${wo.orderNumber}`
          : `Work Order ${wo.orderNumber} ${statusLabel}`;
        derived.push({
          id: `wo-${wo.id}-${wo.status}`,
          userId,
          title,
          message: `${wo.category} (${wo.priority}) — ${statusLabel}`,
          type: "WORK_ORDER",
          read: false,
          createdAt: wo.updatedAt ?? wo.createdAt,
          metadata: {
            workOrderId: wo.id,
            orderNumber: wo.orderNumber,
            status: wo.status,
            extraPartsCost: wo.extraPartsCost,
          },
        });
      }
    }

    // Sort newest first
    derived.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

    const filtered =
      req.query.unreadOnly === "true"
        ? derived.filter((n) => !n.read)
        : derived;

    const total = filtered.length;
    const paginated = filtered.slice(skip, skip + limit);
    const unreadCount = derived.filter((n) => !n.read).length;

    return res.json({
      ...buildPaginatedResponse(paginated, total, page, limit),
      unreadCount,
    });
  } catch (err) {
    next(err);
  }
}

export async function markNotificationRead(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { id } = req.params;
    const userId = req.user!.userId;

    const notification = await prisma.notification.findUnique({
      where: { id },
    });

    if (!notification) {
      // Derived notifications use composite IDs (e.g. sub-..., sr-..., wo-...)
      // Acknowledge cleanly so clients can persist read state without 404 errors.
      return res.json({
        notification: { id, userId, read: true },
      });
    }

    if (notification.userId !== userId) {
      return res.status(403).json({
        error: "You do not have permission to modify this notification.",
      });
    }

    const updated = await prisma.notification.update({
      where: { id },
      data: { read: true },
    });

    return res.json({ notification: updated });
  } catch (err) {
    next(err);
  }
}

export async function markAllNotificationsRead(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const userId = req.user!.userId;
    const result = await prisma.notification.updateMany({
      where: { userId, read: false },
      data: { read: true },
    });

    return res.json({
      success: true,
      markedRead: result.count,
    });
  } catch (err) {
    next(err);
  }
}
