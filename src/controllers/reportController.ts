import { Request, Response, NextFunction } from "express";
import { Role } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../lib/prisma";

const createReportSchema = z.object({
  targetUserId: z.string().min(1),
  category: z.string().trim().min(2).max(100),
  description: z.string().trim().min(5).max(2000),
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
        error: "Invalid report payload",
        details: parsed.error.flatten(),
      });
    }

    const { targetUserId, category, description } = parsed.data;
    const targetUser = await prisma.user.findUnique({
      where: { id: targetUserId },
      select: { id: true, role: true },
    });

    if (!targetUser) {
      return res.status(404).json({ error: "Target user not found." });
    }

    if (
      targetUser.role !== Role.DISPATCHER &&
      targetUser.role !== Role.TECHNICIAN
    ) {
      return res.status(400).json({
        error: "Reports can only be submitted against a DISPATCHER or TECHNICIAN.",
      });
    }

    const report = await prisma.staffReport.create({
      data: {
        reporterId: req.user!.userId,
        reporterRole: req.user!.role as Role,
        targetUserId: targetUser.id,
        targetRole: targetUser.role,
        category,
        description,
        status: "OPEN",
      },
    });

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
      new Set(reports.flatMap((r) => [r.reporterId, r.targetUserId]))
    );

    const users =
      userIds.length > 0
        ? await prisma.user.findMany({
            where: { id: { in: userIds } },
            select: { id: true, name: true, email: true, role: true, isActive: true },
          })
        : [];

    const userMap = new Map(users.map((u) => [u.id, u]));

    const enriched = reports.map((r) => {
      const reporter = userMap.get(r.reporterId);
      const target = userMap.get(r.targetUserId);
      return {
        ...r,
        reporterName: reporter?.name ?? "Unknown User",
        reporterEmail: reporter?.email ?? null,
        targetName: target?.name ?? "Unknown User",
        targetEmail: target?.email ?? null,
        targetIsActive: target?.isActive ?? true,
      };
    });

    return res.json({ data: enriched, total: enriched.length });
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
      if (typeof deactivateTarget === "boolean") {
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

    return res.json({ report: updated });
  } catch (err) {
    next(err);
  }
}
