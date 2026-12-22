import { Request, Response, NextFunction } from "express";
import { PrismaClient, Role } from "@prisma/client";
import { parsePagination, buildPaginatedResponse } from "../utils/pagination";
import { isNotificationRelevantForRole } from "../services/notificationService";

const prisma = new PrismaClient();

export async function listNotifications(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const userId = req.user!.userId;
    const role = req.user!.role as Role;
    const { page, limit, skip } = parsePagination(
      req.query as Record<string, unknown>,
      ["createdAt", "read"],
      "createdAt"
    );

    const rows =
      typeof prisma.notification?.findMany === "function"
        ? await prisma.notification.findMany({
            where: { userId },
            orderBy: { createdAt: "desc" },
            take: 100,
          })
        : [];

    // Enforce role relevance and suppress legacy self-action spam (e.g. DISPATCHER
    // "Work Order ... Assigned" rows) without destructive SQL deletes.
    const roleFiltered = rows.filter((n) =>
      isNotificationRelevantForRole(n, role)
    );

    const filtered =
      req.query.unreadOnly === "true"
        ? roleFiltered.filter((n) => !n.read)
        : roleFiltered;

    const total = filtered.length;
    const paginated = filtered.slice(skip, skip + limit);
    const unreadCount = roleFiltered.filter((n) => !n.read).length;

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
