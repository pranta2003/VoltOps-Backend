import { Request, Response, NextFunction } from "express";
import {
  LeaveRequestStatus,
  Role,
  TechnicianStatus,
  VerificationStatus,
  WorkOrderStatus,
} from "@prisma/client";
import bcrypt from "bcryptjs";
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

const createPassportSchema = z.object({
  name: z.string().min(2),
  email: z.string().email(),
  password: z.string().min(6).optional(),
  phone: z.string().min(3),
  hub: z.string().min(1).optional(),
  zone: z.string().min(1).optional(),
  primaryTrade: z.string().min(1),
  licenseName: z.string().optional(),
  certificationName: z.string().optional(),
  certificationTier: z.string().optional(),
  licenseExpiryDate: z.string().optional(),
  skills: z.array(z.string()).optional(),
  status: z.enum(["AVAILABLE", "BUSY", "OFF_DUTY", "ON_LEAVE"]).optional(),
});

const updatePassportSchema = z.object({
  name: z.string().min(2).optional(),
  phone: z.string().min(3).optional(),
  hub: z.string().min(1).optional(),
  zone: z.string().min(1).optional(),
  primaryTrade: z.string().min(1).optional(),
  licenseName: z.string().optional(),
  certificationName: z.string().optional(),
  certificationTier: z.string().optional(),
  licenseExpiryDate: z.string().nullable().optional(),
  skills: z.array(z.string()).optional(),
  status: z.enum(["AVAILABLE", "BUSY", "OFF_DUTY", "ON_LEAVE"]).optional(),
});

// ----------------------------------------------------------------------------
// POST /api/technicians (DISPATCHER / ADMIN)
// ----------------------------------------------------------------------------
export async function createTechnicianPassport(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const parsed = createPassportSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid technician passport payload",
        details: parsed.error.flatten(),
      });
    }

    const data = parsed.data;
    const existing = await prisma.user.findUnique({
      where: { email: data.email.toLowerCase() },
    });
    if (existing) {
      return res.status(409).json({ error: "Email is already registered." });
    }

    const passwordHash = await bcrypt.hash(data.password ?? "VoltOpsTech123!", 10);
    const employeeId = `TECH-${Date.now().toString().slice(-6)}`;
    const branch = data.hub ?? data.zone ?? "Central Hub";
    const certification =
      data.certificationName ?? data.licenseName ?? "Standard Electrical";
    const expiryDate = data.licenseExpiryDate
      ? new Date(data.licenseExpiryDate)
      : null;

    const created = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          name: data.name,
          email: data.email.toLowerCase(),
          password: passwordHash,
          role: Role.TECHNICIAN,
          isActive: true,
        },
      });

      const profile = await tx.technicianProfile.create({
        data: {
          userId: user.id,
          employeeId,
          branch,
          skills: {
            create: (data.skills ?? [data.primaryTrade]).map((name) => ({
              skill: {
                connectOrCreate: {
                  where: { name },
                  create: { name },
                },
              },
            })),
          },
          status: (data.status as TechnicianStatus) ?? TechnicianStatus.AVAILABLE,
        },
        include: {
          user: {
            select: { id: true, name: true, email: true, role: true, isActive: true },
          },
        },
      });

      return profile;
    });

    return res.status(201).json({ technician: created });
  } catch (err) {
    next(err);
  }
}

// ----------------------------------------------------------------------------
// PATCH /api/technicians/:id/passport (DISPATCHER / ADMIN)
// ----------------------------------------------------------------------------
export async function updateTechnicianPassport(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { id } = req.params;
    const parsed = updatePassportSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid passport update payload",
        details: parsed.error.flatten(),
      });
    }

    const existing = await prisma.technicianProfile.findUnique({
      where: { id },
      include: { user: true },
    });
    if (!existing) {
      return res.status(404).json({ error: "Technician profile not found." });
    }

    const data = parsed.data;
    const updated = await prisma.$transaction(async (tx) => {
      if (data.name) {
        await tx.user.update({
          where: { id: existing.userId },
          data: { name: data.name },
        });
      }

      return tx.technicianProfile.update({
        where: { id },
        data: {
          ...(data.hub !== undefined || data.zone !== undefined
            ? { branch: data.hub ?? data.zone }
            : {}),
          ...(data.skills !== undefined
            ? {
                skills: {
                  deleteMany: {},
                  create: data.skills.map((name) => ({
                    skill: {
                      connectOrCreate: {
                        where: { name },
                        create: { name },
                      },
                    },
                  })),
                },
              }
            : {}),
          ...(data.status !== undefined
            ? { status: data.status as TechnicianStatus }
            : {}),
        },
        include: {
          user: {
            select: { id: true, name: true, email: true, role: true, isActive: true },
          },
        },
      });
    });

    return res.json({ technician: updated });
  } catch (err) {
    next(err);
  }
}
