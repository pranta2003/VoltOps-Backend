import { Request, Response, NextFunction } from "express";
import {
  LeaveRequestStatus,
  TechnicianStatus,
  VerificationStatus,
  WorkOrderStatus,
} from "@prisma/client";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { parsePagination, buildPaginatedResponse } from "../utils/pagination";

const updateMyStatusSchema = z.object({
  status: z.enum(["AVAILABLE", "BUSY", "OFF_DUTY"]),
});

// ----------------------------------------------------------------------------
// GET /api/technicians
// ----------------------------------------------------------------------------
export async function listTechnicians(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { page, limit, skip, sortBy, sortOrder } = parsePagination(
      req.query as Record<string, unknown>,
      ["createdAt", "joiningDate", "status", "employeeId"],
      "createdAt"
    );

    const where: Record<string, unknown> = {};

    if (typeof req.query.status === "string" && req.query.status in TechnicianStatus) {
      where.status = req.query.status as TechnicianStatus;
    }

    if (typeof req.query.trade === "string" && req.query.trade.trim()) {
      where.skills = {
        some: {
          skill: {
            name: { equals: req.query.trade.trim(), mode: "insensitive" },
          },
        },
      };
    }

    if (req.query.verified === "true") {
      where.verificationStatus = VerificationStatus.VERIFIED;
    } else if (req.query.verified === "false") {
      where.verificationStatus = { not: VerificationStatus.VERIFIED };
    }

    const [total, technicians] = await Promise.all([
      prisma.technicianProfile.count({ where }),
      prisma.technicianProfile.findMany({
        where,
        skip,
        take: limit,
        orderBy: { [sortBy]: sortOrder },
        include: {
          user: { select: { id: true, name: true, email: true, isActive: true } },
          skills: { include: { skill: true } },
          certifications: { include: { certification: true } },
        },
      }),
    ]);

    return res.status(200).json({
      ...buildPaginatedResponse(technicians, total, page, limit),
      technicians,
    });
  } catch (err) {
    next(err);
  }
}

// ----------------------------------------------------------------------------
// GET /api/technicians/me
// ----------------------------------------------------------------------------
export async function getMyTechnicianProfile(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const profile = await prisma.technicianProfile.findUnique({
      where: { userId: req.user!.userId },
      include: {
        user: { select: { id: true, name: true, email: true } },
        skills: { include: { skill: true } },
        certifications: { include: { certification: true } },
        verifications: { orderBy: { createdAt: "desc" } },
      },
    });

    if (!profile) {
      return res.status(404).json({
        error: "No technician profile found for this account. Ask an Admin to set one up.",
      });
    }

    const activeWorkOrderCount = await prisma.workOrder.count({
      where: {
        assignedTechnicianId: profile.id,
        status: {
          notIn: [WorkOrderStatus.COMPLETED, WorkOrderStatus.CANCELLED],
        },
      },
    });

    return res.status(200).json({
      profile: {
        ...profile,
        activeWorkOrderCount,
      },
      activeWorkOrderCount,
    });
  } catch (err) {
    next(err);
  }
}

// ----------------------------------------------------------------------------
// PATCH /api/technicians/me/status
// ----------------------------------------------------------------------------
export async function updateMyTechnicianStatus(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const parsed = updateMyStatusSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.errors[0].message });
    }

    const profile = await prisma.technicianProfile.findUnique({
      where: { userId: req.user!.userId },
    });

    if (!profile) {
      return res.status(404).json({ error: "Technician profile not found." });
    }

    const now = new Date();
    const activeLeave = await prisma.leaveRequest.findFirst({
      where: {
        technicianId: profile.id,
        status: LeaveRequestStatus.APPROVED,
        startDate: { lte: now },
        endDate: { gte: now },
      },
    });

    if (activeLeave) {
      return res.status(409).json({
        error: "Cannot override ON_LEAVE status while an approved leave is active today.",
      });
    }

    const statusMap: Record<"AVAILABLE" | "BUSY" | "OFF_DUTY", TechnicianStatus> = {
      AVAILABLE: TechnicianStatus.AVAILABLE,
      BUSY: TechnicianStatus.UNAVAILABLE,
      OFF_DUTY: TechnicianStatus.OFF_DUTY,
    };

    const updated = await prisma.technicianProfile.update({
      where: { id: profile.id },
      data: { status: statusMap[parsed.data.status] },
    });

    return res.status(200).json({ profile: updated });
  } catch (err) {
    next(err);
  }
}
