import { Request, Response, NextFunction } from "express";
import {
  AuditCategory,
  AuditSeverity,
  LeaveRequestStatus,
  Role,
  TechnicianStatus,
  TechnicianVerificationStatus,
  VerificationStatus,
  WorkOrderStatus,
} from "@prisma/client";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { parsePagination, buildPaginatedResponse } from "../utils/pagination";
import { CANONICAL_TRADES } from "../constants/trades";
import { normalizeZoneName } from "../constants/zones";
import { queryZoneTradeAvailability } from "../services/availabilityService";
import {
  createNotificationIfNotSelf,
  notifyUsersByRole,
} from "../services/notificationService";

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

    if (typeof req.query.zone === "string" && req.query.zone.trim()) {
      const resolvedZone = normalizeZoneName(req.query.zone) ?? req.query.zone.trim();
      where.OR = [
        { currentArea: { equals: resolvedZone, mode: "insensitive" } },
        { branch: { equals: resolvedZone, mode: "insensitive" } },
      ];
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
// GET /api/technicians/availability (DISPATCHER / ADMIN)
// ----------------------------------------------------------------------------
export async function getTechnicianAvailability(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const zone = typeof req.query.zone === "string" ? req.query.zone : null;
    const trade = typeof req.query.trade === "string" ? req.query.trade : null;
    const serviceRequestId =
      typeof req.query.serviceRequestId === "string"
        ? req.query.serviceRequestId.trim() || null
        : null;
    const workOrderId =
      typeof req.query.workOrderId === "string"
        ? req.query.workOrderId.trim() || null
        : null;

    const result = await queryZoneTradeAvailability(prisma, {
      zone,
      trade,
      serviceRequestId,
      workOrderId,
    });

    return res.status(200).json(result);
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
        name: profile.user.name,
        email: profile.user.email,
        primaryTrade: profile.department,
        activeWorkOrderCount,
        activeJobCount: activeWorkOrderCount,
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

const TECHNICIAN_STATUS_ALIASES: Record<string, TechnicianStatus> = {
  AVAILABLE: TechnicianStatus.AVAILABLE,
  BUSY: TechnicianStatus.UNAVAILABLE,
  UNAVAILABLE: TechnicianStatus.UNAVAILABLE,
  ON_JOB: TechnicianStatus.ON_JOB,
  ONJOB: TechnicianStatus.ON_JOB,
  TRAVELLING: TechnicianStatus.TRAVELLING,
  TRAVELING: TechnicianStatus.TRAVELLING,
  BREAK: TechnicianStatus.BREAK,
  ON_BREAK: TechnicianStatus.BREAK,
  OFF_DUTY: TechnicianStatus.OFF_DUTY,
  OFFDUTY: TechnicianStatus.OFF_DUTY,
  ON_LEAVE: TechnicianStatus.ON_LEAVE,
  ONLEAVE: TechnicianStatus.ON_LEAVE,
};

function normalizeAvailabilityStatus(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const key = trimmed.toUpperCase().replace(/[\s-]+/g, "_");
  return TECHNICIAN_STATUS_ALIASES[key] ?? trimmed;
}

function normalizePrimaryTrade(raw: unknown): unknown {
  if (typeof raw !== "string") return raw;
  const trimmed = raw.trim();
  if (!trimmed) return trimmed;
  const matched = CANONICAL_TRADES.find(
    (t) => t.toLowerCase() === trimmed.toLowerCase()
  );
  return matched ?? trimmed;
}

function normalizeSkillsInput(raw: unknown): string[] | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (Array.isArray(raw)) {
    return raw
      .map((s) => (typeof s === "string" ? s.trim() : ""))
      .filter(Boolean);
  }
  if (typeof raw === "string") {
    return raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return undefined;
}

function normalizeTechnicianBody(raw: unknown): Record<string, unknown> {
  const body =
    raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const rawName = body.name ?? body.fullName;
  const rawStatus = body.status ?? body.availabilityStatus;
  const rawHub = body.hub ?? body.zone;
  const rawTrade = body.primaryTrade ?? body.trade ?? body.department;
  const rawCert = body.certificationName ?? body.licenseName;
  const rawExpiry = body.licenseExpiryDate;

  const normalized: Record<string, unknown> = {
    ...body,
    name: typeof rawName === "string" ? rawName.trim() : rawName,
    email: typeof body.email === "string" ? body.email.trim().toLowerCase() : body.email,
    phone: typeof body.phone === "string" ? body.phone.trim() : body.phone,
    hub: typeof rawHub === "string" ? rawHub.trim() : rawHub,
    zone: typeof body.zone === "string" ? body.zone.trim() : body.zone,
    primaryTrade: normalizePrimaryTrade(rawTrade),
    certificationName:
      typeof rawCert === "string" ? rawCert.trim() || undefined : rawCert,
    certificationTier:
      typeof body.certificationTier === "string"
        ? body.certificationTier.trim() || undefined
        : body.certificationTier,
    licenseExpiryDate:
      typeof rawExpiry === "string"
        ? rawExpiry.trim() || null
        : rawExpiry ?? null,
    skills: normalizeSkillsInput(body.skills),
  };

  const normalizedStatus = normalizeAvailabilityStatus(rawStatus);
  if (normalizedStatus !== undefined) {
    normalized.status = normalizedStatus;
  } else {
    delete normalized.status;
  }

  return normalized;
}

const technicianStatusSchema = z.nativeEnum(TechnicianStatus, {
  errorMap: () => ({
    message:
      "Invalid availabilityStatus. Allowed: Available, Busy, On Job, Travelling, Break, Off Duty, On Leave, Unavailable.",
  }),
});

const licenseExpirySchema = z
  .string()
  .nullable()
  .optional()
  .refine(
    (val) => {
      if (!val) return true;
      const d = new Date(val);
      return !Number.isNaN(d.getTime());
    },
    { message: "Invalid licenseExpiryDate. Use YYYY-MM-DD or ISO date format." }
  );

const createPassportSchema = z.object({
  name: z
    .string({ required_error: "Name (or fullName) is required." })
    .min(2, "Name must be at least 2 characters."),
  email: z
    .string({ required_error: "Email is required." })
    .email("Please enter a valid email address."),
  password: z
    .string()
    .min(6, "Password must be at least 6 characters.")
    .optional(),
  phone: z
    .string()
    .min(3, "Phone must be at least 3 characters.")
    .optional()
    .or(z.literal("")),
  hub: z.string().min(1).optional(),
  zone: z.string().min(1).optional(),
  primaryTrade: z
    .string({ required_error: "primaryTrade is required." })
    .min(1, "primaryTrade cannot be empty."),
  licenseName: z.string().optional(),
  certificationName: z.string().optional(),
  certificationTier: z.string().optional(),
  licenseExpiryDate: licenseExpirySchema,
  skills: z.array(z.string()).optional(),
  status: technicianStatusSchema.optional(),
});

const updatePassportSchema = z.object({
  name: z.string().min(2, "Name must be at least 2 characters.").optional(),
  phone: z.string().min(3).optional().or(z.literal("")),
  hub: z.string().min(1).optional(),
  zone: z.string().min(1).optional(),
  primaryTrade: z.string().min(1).optional(),
  licenseName: z.string().optional(),
  certificationName: z.string().optional(),
  certificationTier: z.string().optional(),
  licenseExpiryDate: licenseExpirySchema,
  skills: z.array(z.string()).optional(),
  status: technicianStatusSchema.optional(),
});

function formatZodValidationError(error: z.ZodError) {
  const errors: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const key = issue.path.join(".") || "_root";
    if (!errors[key]) errors[key] = [];
    errors[key].push(issue.message);
  }
  const first = error.issues[0];
  const message = first
    ? `${first.path.length > 0 ? `${first.path.join(".")}: ` : ""}${first.message}`
    : "Invalid technician payload";
  return {
    error: message,
    message,
    errors,
    details: error.flatten(),
  };
}

// ----------------------------------------------------------------------------
// POST /api/technicians (DISPATCHER / ADMIN)
// ----------------------------------------------------------------------------
export async function createTechnicianPassport(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const normalizedBody = normalizeTechnicianBody(req.body);
    const parsed = createPassportSchema.safeParse(normalizedBody);
    if (!parsed.success) {
      return res.status(400).json(formatZodValidationError(parsed.error));
    }

    const data = parsed.data;
    const existing = await prisma.user.findUnique({
      where: { email: data.email.toLowerCase() },
    });
    if (existing) {
      const msg = `A user with email '${data.email}' is already registered.`;
      return res.status(409).json({ error: msg, message: msg });
    }

    const passwordHash = await bcrypt.hash(data.password ?? "VoltOpsTech123!", 10);
    const employeeId = `TECH-${Date.now().toString().slice(-6)}`;
    const branch = data.hub || data.zone || "Central Hub";
    const certification = data.certificationName || data.licenseName || undefined;
    const expiryDate = data.licenseExpiryDate
      ? new Date(data.licenseExpiryDate)
      : null;

    const mergedSkills = Array.from(
      new Set([data.primaryTrade, ...(data.skills ?? [])].map((s) => s.trim()).filter(Boolean))
    );

    const defaultCertExpiry = new Date();
    defaultCertExpiry.setFullYear(defaultCertExpiry.getFullYear() + 1);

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
          currentArea: data.zone || branch,
          department: data.primaryTrade,
          designation: data.certificationTier || null,
          licenseNumber: certification || null,
          issuingAuthority: data.certificationTier || null,
          licenseExpiryDate: expiryDate,
          skills: {
            create: mergedSkills.map((name) => ({
              skill: {
                connectOrCreate: {
                  where: { name },
                  create: { name },
                },
              },
            })),
          },
          ...(certification
            ? {
                certifications: {
                  create: [
                    {
                      certification: {
                        connectOrCreate: {
                          where: { name: certification },
                          create: { name: certification },
                        },
                      },
                      expiryDate: expiryDate ?? defaultCertExpiry,
                    },
                  ],
                },
              }
            : {}),
          status: data.status ?? TechnicianStatus.AVAILABLE,
        },
        include: {
          user: {
            select: { id: true, name: true, email: true, role: true, isActive: true },
          },
        },
      });

      return { profile, userId: user.id };
    });

    const actorId = req.user?.userId ?? null;
    await notifyUsersByRole(prisma, {
      role: Role.ADMIN,
      actorId,
      type: "VERIFICATION_NEEDED",
      title: "Technician Verification Needed",
      message: `${data.name} (${branch} — ${data.primaryTrade}) was added and requires credential verification.`,
      link: "/admin/verifications",
    }).catch(() => {});

    if (expiryDate) {
      const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;
      if (expiryDate.getTime() - Date.now() <= thirtyDaysMs) {
        await createNotificationIfNotSelf(prisma, {
          recipientId: created.userId,
          actorId,
          type: "CREDENTIAL_EXPIRING",
          title: "Credential Expiry Alert",
          message: `Your license/certification${certification ? ` (${certification})` : ""} expires on ${expiryDate.toISOString().slice(0, 10)}.`,
          link: "/technician",
        }).catch(() => {});
        await notifyUsersByRole(prisma, {
          role: Role.ADMIN,
          actorId,
          type: "CREDENTIAL_EXPIRING",
          title: "Technician Credential Expiry Alert",
          message: `${data.name}'s credential${certification ? ` (${certification})` : ""} expires on ${expiryDate.toISOString().slice(0, 10)}.`,
          link: "/admin/verifications",
        }).catch(() => {});
      }
    }

    return res.status(201).json({ technician: created.profile });
  } catch (err: any) {
    if (err?.code === "P2002") {
      const target = Array.isArray(err?.meta?.target)
        ? err.meta.target.join(", ")
        : "record";
      const msg = `Duplicate ${target}: a technician with these details already exists.`;
      return res.status(409).json({ error: msg, message: msg });
    }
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
    const rawBody =
      req.body && typeof req.body === "object"
        ? (req.body as Record<string, unknown>)
        : {};
    const partialNormalized: Record<string, unknown> = {};
    if (rawBody.name !== undefined || rawBody.fullName !== undefined) {
      const n = rawBody.name ?? rawBody.fullName;
      partialNormalized.name = typeof n === "string" ? n.trim() : n;
    }
    if (rawBody.phone !== undefined) {
      partialNormalized.phone =
        typeof rawBody.phone === "string" ? rawBody.phone.trim() : rawBody.phone;
    }
    if (rawBody.hub !== undefined) {
      partialNormalized.hub =
        typeof rawBody.hub === "string" ? rawBody.hub.trim() : rawBody.hub;
    }
    if (rawBody.zone !== undefined) {
      partialNormalized.zone =
        typeof rawBody.zone === "string" ? rawBody.zone.trim() : rawBody.zone;
    }
    if (
      rawBody.primaryTrade !== undefined ||
      rawBody.trade !== undefined ||
      rawBody.department !== undefined
    ) {
      partialNormalized.primaryTrade = normalizePrimaryTrade(
        rawBody.primaryTrade ?? rawBody.trade ?? rawBody.department
      );
    }
    if (rawBody.certificationName !== undefined || rawBody.licenseName !== undefined) {
      const cert = rawBody.certificationName ?? rawBody.licenseName;
      partialNormalized.certificationName =
        typeof cert === "string" ? cert.trim() : cert;
    }
    if (rawBody.certificationTier !== undefined) {
      partialNormalized.certificationTier =
        typeof rawBody.certificationTier === "string"
          ? rawBody.certificationTier.trim()
          : rawBody.certificationTier;
    }
    if (rawBody.licenseExpiryDate !== undefined) {
      partialNormalized.licenseExpiryDate =
        typeof rawBody.licenseExpiryDate === "string"
          ? rawBody.licenseExpiryDate.trim() || null
          : rawBody.licenseExpiryDate;
    }
    if (rawBody.skills !== undefined) {
      partialNormalized.skills = normalizeSkillsInput(rawBody.skills);
    }
    if (rawBody.status !== undefined || rawBody.availabilityStatus !== undefined) {
      partialNormalized.status = normalizeAvailabilityStatus(
        rawBody.status ?? rawBody.availabilityStatus
      );
    }

    const parsed = updatePassportSchema.safeParse(partialNormalized);
    if (!parsed.success) {
      return res.status(400).json(formatZodValidationError(parsed.error));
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
            ? {
                branch: data.hub ?? data.zone,
                ...(data.zone !== undefined ? { currentArea: data.zone } : {}),
              }
            : {}),
          ...(data.primaryTrade !== undefined
            ? { department: data.primaryTrade }
            : {}),
          ...(data.certificationTier !== undefined
            ? {
                designation: data.certificationTier,
                issuingAuthority: data.certificationTier,
              }
            : {}),
          ...(data.certificationName !== undefined || data.licenseName !== undefined
            ? { licenseNumber: data.certificationName ?? data.licenseName }
            : {}),
          ...(data.licenseExpiryDate !== undefined
            ? {
                licenseExpiryDate: data.licenseExpiryDate
                  ? new Date(data.licenseExpiryDate)
                  : null,
              }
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
          ...(data.status !== undefined ? { status: data.status } : {}),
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

function resolveVerificationDecision(
  rawBody: Record<string, unknown>
): "VERIFIED" | "REJECTED" | null {
  const rawStatus =
    typeof rawBody.status === "string"
      ? rawBody.status.trim().toUpperCase()
      : typeof rawBody.action === "string"
        ? rawBody.action.trim().toUpperCase()
        : null;

  if (
    rawStatus === "VERIFIED" ||
    rawStatus === "APPROVED" ||
    rawStatus === "APPROVE" ||
    rawStatus === "VERIFY"
  ) {
    return "VERIFIED";
  }
  if (rawStatus === "REJECTED" || rawStatus === "REJECT") {
    return "REJECTED";
  }
  if (typeof rawBody.verified === "boolean") {
    return rawBody.verified ? "VERIFIED" : "REJECTED";
  }
  return null;
}

function findExpiredCredentialDate(profile: {
  licenseExpiryDate?: Date | string | null;
  certifications?: Array<{ expiryDate?: Date | string | null }>;
}): Date | null {
  const now = Date.now();
  if (profile.licenseExpiryDate) {
    const d = new Date(profile.licenseExpiryDate);
    if (!Number.isNaN(d.getTime()) && d.getTime() < now) {
      return d;
    }
    return null;
  }

  const certs = Array.isArray(profile.certifications)
    ? profile.certifications
    : [];
  if (certs.length === 0) return null;

  const parsedDates = certs
    .map((c) => (c.expiryDate ? new Date(c.expiryDate) : null))
    .filter((d): d is Date => Boolean(d && !Number.isNaN(d.getTime())));

  if (
    parsedDates.length > 0 &&
    parsedDates.every((d) => d.getTime() < now)
  ) {
    return parsedDates[0];
  }

  return null;
}

// ----------------------------------------------------------------------------
// PATCH /api/technicians/:id/verify (ADMIN)
// ----------------------------------------------------------------------------
export async function verifyTechnicianCredentials(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { id } = req.params;
    const rawBody =
      req.body && typeof req.body === "object"
        ? (req.body as Record<string, unknown>)
        : {};

    const targetStatus = resolveVerificationDecision(rawBody);
    if (!targetStatus) {
      const msg =
        "Invalid verification decision. Provide status ('VERIFIED' | 'REJECTED'), action ('APPROVE' | 'REJECT'), or verified (boolean).";
      return res.status(400).json({ error: msg, message: msg });
    }

    const rawNote =
      rawBody.notes ??
      rawBody.auditNote ??
      rawBody.note ??
      rawBody.verificationNotes ??
      rawBody.reason;
    const note =
      typeof rawNote === "string" ? rawNote.trim().slice(0, 1000) || null : null;

    const existing = await prisma.technicianProfile.findUnique({
      where: { id },
      include: {
        user: { select: { id: true, name: true, email: true, role: true, isActive: true } },
        certifications: { include: { certification: true } },
      },
    });

    if (!existing) {
      const msg = "Technician profile not found.";
      return res.status(404).json({ error: msg, message: msg });
    }

    if (targetStatus === "VERIFIED") {
      const expiredDate = findExpiredCredentialDate(existing);
      if (expiredDate) {
        const dateLabel = expiredDate.toISOString().slice(0, 10);
        const msg = `Cannot approve expired credential (expired on ${dateLabel}). Renew the license or certification before verifying.`;
        return res.status(400).json({ error: msg, message: msg });
      }
    }

    const actorId = req.user!.userId;
    const now = new Date();
    const prismaVerificationStatus =
      targetStatus === "VERIFIED"
        ? VerificationStatus.VERIFIED
        : VerificationStatus.REJECTED;
    const techVerStatus =
      targetStatus === "VERIFIED"
        ? TechnicianVerificationStatus.VERIFIED
        : TechnicianVerificationStatus.REJECTED;

    const updated = await prisma.$transaction(async (tx) => {
      const updatedProfile = await tx.technicianProfile.update({
        where: { id: existing.id },
        data: {
          verificationStatus: prismaVerificationStatus,
          verifiedAt: now,
          verifiedBy: actorId,
          verificationNotes: note,
        },
        include: {
          user: {
            select: { id: true, name: true, email: true, role: true, isActive: true },
          },
          skills: { include: { skill: true } },
          certifications: { include: { certification: true } },
        },
      });

      if (typeof (tx as any).technicianVerification?.updateMany === "function") {
        await (tx as any).technicianVerification.updateMany({
          where: { technicianId: existing.id },
          data: {
            status: techVerStatus,
            verifiedByUserId: actorId,
            verifiedAt: now,
            notes: note,
          },
        });
      }

      const actor = await tx.user.findUnique({
        where: { id: actorId },
        select: { name: true, email: true },
      });
      const actorName =
        actor?.name?.trim() || actor?.email || req.user!.email || "Admin";
      const techName =
        existing.user?.name?.trim() || existing.employeeId || existing.id;

      await tx.auditLog.create({
        data: {
          actorId,
          actorName,
          actorRole: req.user!.role as Role,
          category: AuditCategory.VERIFICATION,
          action:
            targetStatus === "VERIFIED"
              ? "TECHNICIAN_VERIFICATION_VERIFIED"
              : "TECHNICIAN_VERIFICATION_REJECTED",
          targetEntity: techName,
          targetId: existing.id,
          severity:
            targetStatus === "VERIFIED"
              ? AuditSeverity.INFO
              : AuditSeverity.WARNING,
          details: note
            ? `${actorName} ${targetStatus === "VERIFIED" ? "approved" : "rejected"} credential for ${techName}: ${note}`
            : `${actorName} ${targetStatus === "VERIFIED" ? "approved" : "rejected"} credential for ${techName}`,
        },
      });

      return updatedProfile;
    });

    if (existing.userId) {
      await createNotificationIfNotSelf(prisma, {
        recipientId: existing.userId,
        actorId,
        type: "VERIFICATION_STATUS_CHANGED",
        title: `Credential Verification ${targetStatus === "VERIFIED" ? "Approved" : "Rejected"}`,
        message: note
          ? `Your credential verification status is now ${targetStatus}: ${note}`
          : `Your credential verification status is now ${targetStatus}.`,
        link: "/technician",
      }).catch(() => {});
    }

    return res.status(200).json({
      technician: updated,
      profile: updated,
    });
  } catch (err) {
    next(err);
  }
}
