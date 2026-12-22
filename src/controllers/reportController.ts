import { Request, Response, NextFunction } from "express";
import { AuditCategory, AuditSeverity, Role } from "@prisma/client";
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
  status: z.enum(["RESOLVED", "DISMISSED"]).optional(),
  action: z
    .enum(["RESOLVE", "RESOLVED", "DISMISS", "DISMISSED", "DEACTIVATE"])
    .optional(),
  adminAction: z.string().trim().max(500).optional(),
  note: z.string().trim().max(500).optional(),
  notes: z.string().trim().max(500).optional(),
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
      const targetActive = target?.isActive ?? true;
      return {
        id: r.id,
        reporterName: reporter?.name ?? "Unknown User",
        reporterRole: r.reporterRole,
        targetName: r.targetName || target?.name || "Unknown User",
        targetRole: r.targetRole,
        targetUserId: r.targetUserId,
        targetActive,
        targetIsActive: targetActive,
        category: r.category,
        description: r.description,
        status: r.status,
        adminAction: r.adminAction ?? null,
        resolvedById: r.resolvedById ?? null,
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
      const msg = parsed.error.errors[0]?.message || "Invalid report action payload";
      return res.status(400).json({
        error: msg,
        message: msg,
        details: parsed.error.flatten(),
      });
    }

    const rawAction = parsed.data.action;
    const resolvedStatus: "RESOLVED" | "DISMISSED" | undefined =
      parsed.data.status ??
      (rawAction === "DISMISS" || rawAction === "DISMISSED"
        ? "DISMISSED"
        : rawAction === "RESOLVE" ||
            rawAction === "RESOLVED" ||
            rawAction === "DEACTIVATE"
          ? "RESOLVED"
          : undefined);

    if (!resolvedStatus) {
      const msg = "status ('RESOLVED' | 'DISMISSED') or action is required.";
      return res.status(400).json({ error: msg, message: msg });
    }

    const deactivateTarget =
      parsed.data.deactivateTarget ?? (rawAction === "DEACTIVATE" ? true : undefined);
    const adminAction =
      parsed.data.adminAction ?? parsed.data.note ?? parsed.data.notes;

    const existing = await prisma.staffReport.findUnique({ where: { id } });
    if (!existing) {
      return res.status(404).json({
        error: "Report not found.",
        message: "Report not found.",
      });
    }

    if (existing.status === "RESOLVED" || existing.status === "DISMISSED") {
      const msg = `Report is already ${existing.status.toLowerCase()} and cannot be modified.`;
      return res.status(409).json({ error: msg, message: msg });
    }

    const actorId = req.user!.userId;

    let resolvedTargetUserId = existing.targetUserId ?? null;
    if (deactivateTarget === true && !resolvedTargetUserId && existing.targetName) {
      const matched = await prisma.user.findFirst({
        where: {
          name: { equals: existing.targetName.trim(), mode: "insensitive" },
          ...(existing.targetRole ? { role: existing.targetRole } : {}),
        },
        select: { id: true },
      });
      resolvedTargetUserId = matched?.id ?? null;
    }

    if (deactivateTarget === true && !resolvedTargetUserId) {
      const msg =
        "Cannot deactivate target: matching user account could not be found for this report.";
      return res.status(400).json({ error: msg, message: msg });
    }

    if (deactivateTarget === true && resolvedTargetUserId === actorId) {
      const msg = "Admins cannot deactivate their own account.";
      return res.status(400).json({ error: msg, message: msg });
    }

    const updated = await prisma.$transaction(async (tx) => {
      if (typeof deactivateTarget === "boolean" && resolvedTargetUserId) {
        await tx.user.update({
          where: { id: resolvedTargetUserId },
          data: { isActive: !deactivateTarget },
        });
      }

      const updatedReport = await tx.staffReport.update({
        where: { id },
        data: {
          status: resolvedStatus,
          adminAction: adminAction ?? null,
          resolvedById: actorId,
          ...(resolvedTargetUserId && !existing.targetUserId
            ? { targetUserId: resolvedTargetUserId }
            : {}),
        },
      });

      const actor =
        typeof tx.user?.findUnique === "function"
          ? await tx.user.findUnique({
              where: { id: actorId },
              select: { name: true, email: true },
            })
          : null;
      const actorName =
        actor?.name?.trim() || actor?.email || req.user!.email || "Admin";
      const targetLabel =
        existing.targetName?.trim() ||
        existing.targetRole ||
        "Staff Report";

      if (typeof (tx as any).auditLog?.create === "function") {
        await (tx as any).auditLog.create({
          data: {
            actorId,
            actorName,
            actorRole: req.user!.role as Role,
            category: deactivateTarget
              ? AuditCategory.ACCOUNT
              : AuditCategory.SECURITY,
            action: deactivateTarget
              ? "STAFF_REPORT_RESOLVED_AND_DEACTIVATED"
              : resolvedStatus === "RESOLVED"
                ? "STAFF_REPORT_RESOLVED"
                : "STAFF_REPORT_DISMISSED",
            targetEntity: targetLabel,
            targetId: existing.id,
            severity: deactivateTarget
              ? AuditSeverity.WARNING
              : AuditSeverity.INFO,
            details: `${actorName} ${resolvedStatus.toLowerCase()} report against ${targetLabel}${
              deactivateTarget ? " and deactivated account" : ""
            }${adminAction ? `: ${adminAction}` : ""}`,
          },
        });
      }

      return updatedReport;
    });

    if (existing.reporterId) {
      await createNotificationIfNotSelf(prisma, {
        recipientId: existing.reporterId,
        actorId,
        type: "REPORT_RESPONSE",
        title: `Report ${resolvedStatus === "RESOLVED" ? "Resolved" : "Dismissed"}`,
        message: adminAction
          ? `Response to your ${existing.category || "staff"} report: ${adminAction}`
          : `Your report regarding ${existing.targetName || "staff"} has been ${resolvedStatus.toLowerCase()}.`,
        link:
          existing.reporterRole === Role.CUSTOMER
            ? "/customer"
            : existing.reporterRole === Role.TECHNICIAN
              ? "/technician"
              : "/dispatcher",
      }).catch(() => {});
    }

    return res.json({
      report: updated,
      message: `Report ${resolvedStatus.toLowerCase()} successfully.`,
    });
  } catch (err) {
    next(err);
  }
}
