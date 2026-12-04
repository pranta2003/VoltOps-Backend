import { Request, Response, NextFunction } from "express";
import { PrismaClient } from "@prisma/client";
import { parsePagination, buildPaginatedResponse } from "../utils/pagination";

const prisma = new PrismaClient();

export async function listNotifications(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const userId = req.user!.userId;
    const { page, limit, skip, sortBy, sortOrder } = parsePagination(
      req.query as Record<string, unknown>,
      ["createdAt", "read"],
      "createdAt"
    );

    const where: Record<string, unknown> = { userId };
    if (req.query.unreadOnly === "true") {
      where.read = false;
    }

    const [total, notifications, unreadCount] = await Promise.all([
      prisma.notification.count({ where }),
      prisma.notification.findMany({
        where,
        skip,
        take: limit,
        orderBy: { [sortBy]: sortOrder },
      }),
      prisma.notification.count({ where: { userId, read: false } }),
    ]);

    return res.json({
      ...buildPaginatedResponse(notifications, total, page, limit),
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
      return res.status(404).json({ error: "Notification not found." });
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
