import { Request, Response, NextFunction } from "express";
import { Role } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import {
  createNotificationIfNotSelf,
  notifyUsersByRole,
} from "../services/notificationService";

const createReportSchema = z.object({
  targetName: z.string().trim().min(1, "Target name is required.").max(120),
  targetRole: z.enum(["CUSTOMER", "DISPATCHER", "TECHNICIAN"]).optional(),
  category: z.string().trim().min(1).max(100).optional().default("CONDUCT"),
  description: z.string().trim().min(1, "Description is required.").max(2000),
});

const actionReportSchema = z.object({
  status: z.enum(["RESOLVED", "DISMISSED"]),
  adminAction: z.string().trim().max(500).optional(),
  deactivateTarget: z.boolean().optional(),
});

// ----------------------------------------------------------------------------
// POST /api/reports (CUSTOMER, DISPATCHER, TECHNICIAN)
// ----------------------------------------------------------------------------
export async function createStaffReport(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const parsed = createReportSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.errors[0]?.message || "Invalid report payload",
        details: parsed.error.flatten(),
      });
    }

    const { targetName, category, description } = parsed.data;
    const reporterRole = req.user!.role as Role;

    let resolvedTargetRole: Role;
    if (reporterRole === Role.CUSTOMER || reporterRole === Role.TECHNICIAN) {
      resolvedTargetRole = Role.DISPATCHER;
    } else if (reporterRole === Role.DISPATCHER) {
      if (
        parsed.data.targetRole !== "CUSTOMER" &&
        parsed.data.targetRole !== "TECHNICIAN"
      ) {
        return res.status(400).json({
          error: "Dispatcher reports must target either CUSTOMER or TECHNICIAN.",
        });
      }
      resolvedTargetRole = parsed.data.targetRole as Role;
    } else {
      return res.status(403).json({ error: "Not authorized to submit reports." });
    }

    // Automatically look up targetUserId by case-insensitive User.name match
    const matchedUser = await prisma.user.findFirst({
      where: {
        name: { equals: targetName, mode: "insensitive" },
        role: resolvedTargetRole,
      },
      select: { id: true },
    });

    const report = await prisma.staffReport.create({
      data: {
        reporterId: req.user!.userId,
        reporterRole,
        targetUserId: matchedUser?.id ?? null,
        targetName,
        targetRole: resolvedTargetRole,
        category,
        description,
        status: "OPEN",
      },
    });

    await notifyUsersByRole(prisma, {
      role: Role.ADMIN,
      actorId: req.user!.userId,
      type: "STAFF_REPORT_SUBMITTED",
      title: `New ${category} Report (${reporterRole})`,
      message: `${reporterRole} submitted a ${category} report regarding ${targetName}.`,
      link: "/admin/reports",
    }).catch(() => {});

    if (reporterRole === Role.TECHNICIAN) {
      await notifyUsersByRole(prisma, {
        role: Role.DISPATCHER,
        actorId: req.user!.userId,
        type: "TECHNICIAN_REPORT_SUBMITTED",
        title: `Technician ${category} Report`,
        message: `Technician submitted a ${category} issue report: ${description.slice(0, 120)}`,
        link: "/dispatcher",
      }).catch(() => {});
    }

    return res.status(201).json({ report });
  } catch (err) {
    next(err);
  }
}

// ----------------------------------------------------------------------------
// GET /api/reports (ADMIN)
// ----------------------------------------------------------------------------
export async function listStaffReports(
  _req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const reports = await prisma.staffReport.findMany({
      orderBy: { createdAt: "desc" },
    });

    const userIds = Array.from(
      new Set(
        reports
          .flatMap((r) => [r.reporterId, r.targetUserId])
          .filter((id): id is string => Boolean(id))
      )
    );

    const users =
      userIds.length > 0
        ? await prisma.user.findMany({
            where: { id: { in: userIds } },
            select: { id: true, name: true, isActive: true },
          })
        : [];

    const userMap = new Map(users.map((u) => [u.id, u]));

    const data = reports.map((r) => {
      const reporter = userMap.get(r.reporterId);
      const target = r.targetUserId ? userMap.get(r.targetUserId) : undefined;
      return {
        id: r.id,
        reporterName: reporter?.name ?? "Unknown User",
        reporterRole: r.reporterRole,
        targetName: r.targetName || target?.name || "Unknown User",
        targetRole: r.targetRole,
        targetUserId: r.targetUserId,
        targetIsActive: target?.isActive ?? true,
        description: r.description,
        status: r.status,
        createdAt: r.createdAt,
      };
    });

    return res.json({ data, total: data.length });
  } catch (err) {
    next(err);
  }
}

// ----------------------------------------------------------------------------
// PATCH /api/reports/:id/action (ADMIN)
// ----------------------------------------------------------------------------
export async function actionStaffReport(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { id } = req.params;
    const parsed = actionReportSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid report action payload",
        details: parsed.error.flatten(),
      });
    }

    const existing = await prisma.staffReport.findUnique({ where: { id } });
    if (!existing) {
      return res.status(404).json({ error: "Report not found." });
    }

    const { status, adminAction, deactivateTarget } = parsed.data;

    const updated = await prisma.$transaction(async (tx) => {
      if (typeof deactivateTarget === "boolean" && existing.targetUserId) {
        await tx.user.update({
          where: { id: existing.targetUserId },
          data: { isActive: !deactivateTarget },
        });
      }

      return tx.staffReport.update({
        where: { id },
        data: {
          status,
          adminAction: adminAction ?? null,
          resolvedById: req.user!.userId,
        },
      });
    });

    if (existing.reporterId) {
      await createNotificationIfNotSelf(prisma, {
        recipientId: existing.reporterId,
        actorId: req.user!.userId,
        type: "REPORT_RESPONSE",
        title: `Report ${status === "RESOLVED" ? "Resolved" : "Dismissed"}`,
        message: adminAction
          ? `Response to your ${existing.category || "staff"} report: ${adminAction}`
          : `Your report regarding ${existing.targetName || "staff"} has been ${status.toLowerCase()}.`,
        link:
          existing.reporterRole === Role.CUSTOMER
            ? "/customer"
            : existing.reporterRole === Role.TECHNICIAN
              ? "/technician"
              : "/dispatcher",
      }).catch(() => {});
    }

    return res.json({ report: updated });
  } catch (err) {
    next(err);
  }
}
