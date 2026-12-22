import { Request, Response, NextFunction } from "express";
import {
  AuditCategory,
  AuditSeverity,
  Role,
  TechnicianVerificationStatus,
  VerificationStatus,
} from "@prisma/client";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { parsePagination, buildPaginatedResponse } from "../utils/pagination";
import { createNotificationIfNotSelf } from "../services/notificationService";

const updateUserRoleSchema = z
  .object({
    role: z.nativeEnum(Role).optional(),
    isActive: z.boolean().optional(),
  })
  .refine((data) => data.role !== undefined || data.isActive !== undefined, {
    message: "At least one of role or isActive must be provided.",
  });

const reviewVerificationSchema = z.object({
  status: z.enum(["VERIFIED", "REJECTED"]),
  notes: z.string().trim().max(1000).optional(),
});

// ----------------------------------------------------------------------------
// GET /api/admin/users
// ----------------------------------------------------------------------------
export async function listAdminUsers(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { page, limit, skip, sortBy, sortOrder } = parsePagination(
      req.query as Record<string, unknown>,
      ["createdAt", "name", "email", "role"],
      "createdAt"
    );

    const where: Record<string, unknown> = {};

    if (typeof req.query.role === "string" && req.query.role in Role) {
      where.role = req.query.role as Role;
    }

    if (req.query.isActive === "true") {
      where.isActive = true;
    } else if (req.query.isActive === "false") {
      where.isActive = false;
    }

    const [total, users] = await Promise.all([
      prisma.user.count({ where }),
      prisma.user.findMany({
        where,
        skip,
        take: limit,
        orderBy: { [sortBy]: sortOrder },
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          isActive: true,
          createdAt: true,
          updatedAt: true,
        },
      }),
    ]);

    return res.status(200).json({
      ...buildPaginatedResponse(users, total, page, limit),
      users,
    });
  } catch (err) {
    next(err);
  }
}

// ----------------------------------------------------------------------------
// PATCH /api/admin/users/:id/role
// ----------------------------------------------------------------------------
export async function updateUserRoleOrStatus(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const parsed = updateUserRoleSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.errors[0].message });
    }

    const { id } = req.params;
    const { role, isActive } = parsed.data;
    const actorId = req.user!.userId;

    if (id === actorId) {
      if (role !== undefined && role !== Role.ADMIN) {
        return res.status(400).json({ error: "Admins cannot demote themselves." });
      }
      if (isActive === false) {
        return res
          .status(400)
          .json({ error: "Admins cannot deactivate their own account." });
      }
    }

    const result = await prisma.$transaction(async (tx) => {
      const existing = await tx.user.findUnique({
        where: { id },
        select: { id: true, name: true, email: true, role: true, isActive: true },
      });

      if (!existing) {
        return { errorStatus: 404, error: "User not found." } as const;
      }

      const updatedUser = await tx.user.update({
        where: { id },
        data: {
          ...(role !== undefined ? { role } : {}),
          ...(isActive !== undefined ? { isActive } : {}),
        },
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          isActive: true,
          createdAt: true,
          updatedAt: true,
        },
      });

      const actor = await tx.user.findUnique({
        where: { id: actorId },
        select: { name: true },
      });

      const roleChanged = role !== undefined && role !== existing.role;

      await tx.auditLog.create({
        data: {
          actorId,
          actorName: actor?.name ?? req.user!.email,
          actorRole: req.user!.role as Role,
          category: roleChanged ? AuditCategory.ROLE_CHANGE : AuditCategory.ACCOUNT,
          action: roleChanged ? "USER_ROLE_UPDATED" : "USER_STATUS_UPDATED",
          targetEntity: "User",
          targetId: id,
          severity: AuditSeverity.WARNING,
          details: `Updated user ${existing.email}: role=${updatedUser.role}, isActive=${updatedUser.isActive}`,
        },
      });

      return { user: updatedUser } as const;
    });

    if ("errorStatus" in result && typeof result.errorStatus === "number") {
      return res.status(result.errorStatus).json({ error: result.error });
    }

    return res.status(200).json({ user: result.user });
  } catch (err) {
    next(err);
  }
}

// ----------------------------------------------------------------------------
// GET /api/admin/verifications
// ----------------------------------------------------------------------------
export async function listVerifications(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { page, limit, skip, sortBy, sortOrder } = parsePagination(
      req.query as Record<string, unknown>,
      ["createdAt", "status", "verifiedAt"],
      "createdAt"
    );

    const where: Record<string, unknown> = {};
    if (
      typeof req.query.status === "string" &&
      req.query.status in TechnicianVerificationStatus
    ) {
      where.status = req.query.status as TechnicianVerificationStatus;
    }

    const [total, verifications] = await Promise.all([
      prisma.technicianVerification.count({ where }),
      prisma.technicianVerification.findMany({
        where,
        skip,
        take: limit,
        orderBy: { [sortBy]: sortOrder },
        include: {
          technician: {
            select: {
              id: true,
              employeeId: true,
              branch: true,
              verificationStatus: true,
              user: { select: { id: true, name: true, email: true } },
            },
          },
        },
      }),
    ]);

    return res.status(200).json({
      ...buildPaginatedResponse(verifications, total, page, limit),
      verifications,
    });
  } catch (err) {
    next(err);
  }
}

// ----------------------------------------------------------------------------
// PATCH /api/admin/verifications/:id
// ----------------------------------------------------------------------------
export async function reviewVerification(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const parsed = reviewVerificationSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.errors[0].message });
    }

    const { id } = req.params;
    const { status, notes } = parsed.data;
    const actorId = req.user!.userId;

    const result = await prisma.$transaction(async (tx) => {
      const existing = await tx.technicianVerification.findUnique({
        where: { id },
        include: { technician: { select: { userId: true } } },
      });

      if (!existing) {
        return { errorStatus: 404, error: "Verification record not found." } as const;
      }

      const now = new Date();
      const updatedVerification = await tx.technicianVerification.update({
        where: { id },
        data: {
          status: status as TechnicianVerificationStatus,
          verifiedByUserId: actorId,
          verifiedAt: now,
          notes: notes ?? null,
        },
      });

      await tx.technicianProfile.update({
        where: { id: existing.technicianId },
        data: {
          verificationStatus:
            status === "VERIFIED"
              ? VerificationStatus.VERIFIED
              : VerificationStatus.REJECTED,
          verifiedAt: now,
          verifiedBy: actorId,
          verificationNotes: notes ?? null,
        },
      });

      const actor = await tx.user.findUnique({
        where: { id: actorId },
        select: { name: true },
      });

      await tx.auditLog.create({
        data: {
          actorId,
          actorName: actor?.name ?? req.user!.email,
          actorRole: req.user!.role as Role,
          category: AuditCategory.VERIFICATION,
          action: `TECHNICIAN_VERIFICATION_${status}`,
          targetEntity: "TechnicianVerification",
          targetId: id,
          severity: AuditSeverity.INFO,
          details: notes
            ? `Verification ${status.toLowerCase()}: ${notes}`
            : `Verification ${status.toLowerCase()}`,
        },
      });

      return {
        verification: updatedVerification,
        technicianUserId: existing.technician?.userId ?? null,
      } as const;
    });

    if ("errorStatus" in result && typeof result.errorStatus === "number") {
      return res.status(result.errorStatus).json({ error: result.error });
    }

    if (result.technicianUserId) {
      await createNotificationIfNotSelf(prisma, {
        recipientId: result.technicianUserId,
        actorId,
        type: "VERIFICATION_STATUS_CHANGED",
        title: `Verification ${status === "VERIFIED" ? "Approved" : "Rejected"}`,
        message: notes
          ? `Your credential verification status is now ${status}: ${notes}`
          : `Your credential verification status is now ${status}.`,
        link: "/technician",
      }).catch(() => {});
    }

    return res.status(200).json({ verification: result.verification });
  } catch (err) {
    next(err);
  }
}

// ----------------------------------------------------------------------------
// GET /api/admin/audit-logs
// ----------------------------------------------------------------------------
export async function listAuditLogs(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { page, limit, skip } = parsePagination(
      req.query as Record<string, unknown>,
      ["timestamp", "createdAt"],
      "timestamp"
    );

    const where: Record<string, unknown> = {};

    if (
      typeof req.query.category === "string" &&
      req.query.category in AuditCategory
    ) {
      where.category = req.query.category as AuditCategory;
    }

    if (typeof req.query.actorUserId === "string" && req.query.actorUserId.trim()) {
      where.actorId = req.query.actorUserId.trim();
    }

    const timestampFilter: Record<string, Date> = {};
    if (typeof req.query.from === "string" && req.query.from.trim()) {
      const fromDate = new Date(req.query.from);
      if (Number.isNaN(fromDate.getTime())) {
        return res.status(400).json({ error: "Invalid 'from' date parameter." });
      }
      timestampFilter.gte = fromDate;
    }
    if (typeof req.query.to === "string" && req.query.to.trim()) {
      const toDate = new Date(req.query.to);
      if (Number.isNaN(toDate.getTime())) {
        return res.status(400).json({ error: "Invalid 'to' date parameter." });
      }
      timestampFilter.lte = toDate;
    }
    if (Object.keys(timestampFilter).length > 0) {
      where.timestamp = timestampFilter;
    }

    const [total, auditLogs] = await Promise.all([
      prisma.auditLog.count({ where }),
      prisma.auditLog.findMany({
        where,
        skip,
        take: limit,
        orderBy: { timestamp: "desc" },
      }),
    ]);

    const enrichedLogs = auditLogs.map((log) => {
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
        ...log,
        actorName,
        actorRole,
        targetLabel,
        actionLabel,
        summary,
      };
    });

    return res.status(200).json({
      ...buildPaginatedResponse(enrichedLogs, total, page, limit),
      auditLogs: enrichedLogs,
    });
  } catch (err) {
    next(err);
  }
}
