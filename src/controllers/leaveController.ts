import { Request, Response, NextFunction } from "express";
import {
  AuditCategory,
  AuditSeverity,
  LeaveRequestStatus,
  Role,
  TechnicianStatus,
} from "@prisma/client";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { parsePagination, buildPaginatedResponse } from "../utils/pagination";
import {
  createNotificationIfNotSelf,
  notifyUsersByRole,
} from "../services/notificationService";

const ALLOWED_ATTACHMENT_MIMES = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/jpg",
];

export const createLeaveRequestSchema = z
  .object({
    leaveType: z.enum(["ANNUAL", "MEDICAL", "EMERGENCY"]).optional().default("ANNUAL"),
    startDate: z.coerce.date(),
    endDate: z.coerce.date(),
    reason: z.string().trim().min(3, "Reason must be at least 3 characters.").max(1000),
    attachmentName: z.string().trim().max(255).optional(),
    attachmentMimeType: z
      .string()
      .refine((v) => ALLOWED_ATTACHMENT_MIMES.includes(v.toLowerCase()), {
        message: "Attachment must be PDF, PNG, JPG, or JPEG.",
      })
      .optional(),
    attachmentData: z
      .string()
      .max(4_200_000, "Attachment exceeds 3MB limit.")
      .optional(),
  })
  .refine((data) => data.endDate.getTime() >= data.startDate.getTime(), {
    message: "endDate must be greater than or equal to startDate.",
    path: ["endDate"],
  });

export const reviewLeaveRequestSchema = z.object({
  status: z.enum(["APPROVED", "REJECTED"]),
  reviewNotes: z.string().trim().max(1000).optional(),
  reviewNote: z.string().trim().max(1000).optional(),
});

// ----------------------------------------------------------------------------
// POST /api/leave-requests
// ----------------------------------------------------------------------------
export async function createLeaveRequest(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const parsed = createLeaveRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.errors[0].message });
    }

    const {
      leaveType,
      startDate,
      endDate,
      reason,
      attachmentName,
      attachmentMimeType,
      attachmentData,
    } = parsed.data;

    const profile = await prisma.technicianProfile.findUnique({
      where: { userId: req.user!.userId },
      select: { id: true, user: { select: { name: true } } },
    });

    if (!profile) {
      return res.status(404).json({ error: "Technician profile not found." });
    }

    const overlapping = await prisma.leaveRequest.findFirst({
      where: {
        technicianId: profile.id,
        status: {
          in: [LeaveRequestStatus.PENDING, LeaveRequestStatus.APPROVED],
        },
        startDate: { lte: endDate },
        endDate: { gte: startDate },
      },
    });

    if (overlapping) {
      return res.status(409).json({
        error: "You already have a pending or approved leave request overlapping these dates.",
      });
    }

    const leaveRequest = await prisma.leaveRequest.create({
      data: {
        technicianId: profile.id,
        leaveType,
        startDate,
        endDate,
        reason,
        attachmentName: attachmentName ?? null,
        attachmentMimeType: attachmentMimeType ?? null,
        attachmentData: attachmentData ?? null,
        status: LeaveRequestStatus.PENDING,
      },
    });

    const techName = profile.user?.name || "Technician";
    const startLabel = startDate.toISOString().slice(0, 10);
    const endLabel = endDate.toISOString().slice(0, 10);
    const durationDays =
      Math.ceil((endDate.getTime() - startDate.getTime()) / 86_400_000) + 1;

    await notifyUsersByRole(prisma, {
      role: Role.DISPATCHER,
      actorId: req.user!.userId,
      type: "LEAVE_REQUEST_SUBMITTED",
      title: `Leave Request Submitted — ${techName}`,
      message: `${techName} requested ${leaveType} leave (${startLabel} to ${endLabel}).`,
      link: "/dispatcher/leave",
    }).catch(() => {});

    if (leaveType === "EMERGENCY" || durationDays >= 3) {
      await notifyUsersByRole(prisma, {
        role: Role.ADMIN,
        actorId: req.user!.userId,
        type: "LEAVE_REQUEST_ESCALATED",
        title: `Escalated Leave Request (${leaveType})`,
        message: `${techName} requested ${durationDays}-day ${leaveType} leave (${startLabel} to ${endLabel}).`,
        link: "/admin",
      }).catch(() => {});
    }

    return res.status(201).json({ leaveRequest });
  } catch (err) {
    next(err);
  }
}

// ----------------------------------------------------------------------------
// GET /api/leave-requests
// ----------------------------------------------------------------------------
export async function listLeaveRequests(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { page, limit, skip, sortBy, sortOrder } = parsePagination(
      req.query as Record<string, unknown>,
      ["createdAt", "startDate", "endDate", "status"],
      "createdAt"
    );

    const where: Record<string, unknown> = {};

    if (req.user!.role === Role.TECHNICIAN) {
      const profile = await prisma.technicianProfile.findUnique({
        where: { userId: req.user!.userId },
        select: { id: true },
      });
      if (!profile) {
        return res.status(404).json({ error: "Technician profile not found." });
      }
      where.technicianId = profile.id;
    }

    if (
      typeof req.query.status === "string" &&
      req.query.status in LeaveRequestStatus
    ) {
      where.status = req.query.status as LeaveRequestStatus;
    }

    const [total, leaveRequests] = await Promise.all([
      prisma.leaveRequest.count({ where }),
      prisma.leaveRequest.findMany({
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
              status: true,
              user: { select: { id: true, name: true, email: true } },
            },
          },
        },
      }),
    ]);

    return res.status(200).json({
      ...buildPaginatedResponse(leaveRequests, total, page, limit),
      leaveRequests,
    });
  } catch (err) {
    next(err);
  }
}

// ----------------------------------------------------------------------------
// PATCH /api/leave-requests/:id/review
// ----------------------------------------------------------------------------
export async function reviewLeaveRequest(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const parsed = reviewLeaveRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.errors[0].message });
    }

    const { id } = req.params;
    const { status, reviewNotes } = parsed.data;
    const reviewerId = req.user!.userId;

    const result = await prisma.$transaction(async (tx) => {
      const existing = await tx.leaveRequest.findUnique({
        where: { id },
        include: { technician: { select: { userId: true } } },
      });

      if (!existing) {
        return { errorStatus: 404, error: "Leave request not found." } as const;
      }

      if (existing.status !== LeaveRequestStatus.PENDING) {
        return {
          errorStatus: 409,
          error: "Only pending leave requests can be reviewed.",
        } as const;
      }

      const now = new Date();
      const updatedLeave = await tx.leaveRequest.update({
        where: { id },
        data: {
          status: status as LeaveRequestStatus,
          reviewedByUserId: reviewerId,
          reviewedAt: now,
          reviewNotes: reviewNotes ?? null,
        },
      });

      const startOfToday = new Date(now);
      startOfToday.setUTCHours(0, 0, 0, 0);
      const endOfToday = new Date(now);
      endOfToday.setUTCHours(23, 59, 59, 999);

      if (
        status === "APPROVED" &&
        existing.startDate <= endOfToday &&
        existing.endDate >= startOfToday
      ) {
        await tx.technicianProfile.update({
          where: { id: existing.technicianId },
          data: { status: TechnicianStatus.ON_LEAVE },
        });
      }

      const actor = await tx.user.findUnique({
        where: { id: reviewerId },
        select: { name: true },
      });

      await tx.auditLog.create({
        data: {
          actorId: reviewerId,
          actorName: actor?.name ?? req.user!.email,
          actorRole: req.user!.role as Role,
          category: AuditCategory.ACCOUNT,
          action: `LEAVE_REQUEST_${status}`,
          targetEntity: "LeaveRequest",
          targetId: id,
          severity: AuditSeverity.INFO,
          details: reviewNotes
            ? `Leave request ${status.toLowerCase()}: ${reviewNotes}`
            : `Leave request ${status.toLowerCase()}`,
        },
      });

      return {
        leaveRequest: updatedLeave,
        technicianUserId: existing.technician?.userId ?? null,
        leaveType: existing.leaveType,
      } as const;
    });

    if ("errorStatus" in result && typeof result.errorStatus === "number") {
      return res.status(result.errorStatus).json({ error: result.error });
    }

    if (result.technicianUserId) {
      await createNotificationIfNotSelf(prisma, {
        recipientId: result.technicianUserId,
        actorId: reviewerId,
        type: status === "APPROVED" ? "LEAVE_APPROVED" : "LEAVE_REJECTED",
        title: `Leave Request ${status === "APPROVED" ? "Approved" : "Rejected"}`,
        message: reviewNotes
          ? `Your ${result.leaveType} leave request was ${status.toLowerCase()}: ${reviewNotes}`
          : `Your ${result.leaveType} leave request was ${status.toLowerCase()}.`,
        link: "/technician/leave",
      }).catch(() => {});
    }

    return res.status(200).json({ leaveRequest: result.leaveRequest });
  } catch (err) {
    next(err);
  }
}

// ----------------------------------------------------------------------------
// PATCH /api/leave-requests/:id/cancel (TECHNICIAN)
// ----------------------------------------------------------------------------
export async function cancelLeaveRequest(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { id } = req.params;
    const profile = await prisma.technicianProfile.findUnique({
      where: { userId: req.user!.userId },
      select: { id: true, user: { select: { name: true } } },
    });

    if (!profile) {
      return res.status(404).json({ error: "Technician profile not found." });
    }

    const existing = await prisma.leaveRequest.findUnique({ where: { id } });
    if (!existing) {
      return res.status(404).json({ error: "Leave request not found." });
    }

    if (existing.technicianId !== profile.id) {
      return res.status(403).json({
        error: "You do not have permission to cancel this leave request.",
      });
    }

    if (existing.status !== LeaveRequestStatus.PENDING) {
      return res.status(400).json({
        error: "Only pending leave requests can be cancelled.",
      });
    }

    const updated = await prisma.leaveRequest.update({
      where: { id },
      data: { status: LeaveRequestStatus.CANCELLED },
    });

    return res.json({ leaveRequest: updated });
  } catch (err) {
    next(err);
  }
}
