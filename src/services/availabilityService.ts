import {
  LeaveRequestStatus,
  PrismaClient,
  TechnicianStatus,
  VerificationStatus,
  WorkOrderStatus,
} from "@prisma/client";
import { CANONICAL_TRADES } from "../constants/trades";
import {
  PRIMARY_DEMO_ZONES,
  normalizeZoneName,
  resolveZoneFromContext,
} from "../constants/zones";

export const ACTIVE_WORK_ORDER_STATUSES: WorkOrderStatus[] = [
  WorkOrderStatus.ASSIGNED,
  WorkOrderStatus.TRAVELLING,
  WorkOrderStatus.ON_SITE,
  WorkOrderStatus.WORK_COMPLETED_AWAITING_CONFIRMATION,
];

export type LiveAvailabilityStatus = "AVAILABLE" | "BUSY" | "ON_LEAVE";

export interface ActiveWorkOrderSummary {
  id: string;
  code: string;
  title: string;
  location: string;
  status: string;
}

export interface TechnicianAvailabilityItem {
  id: string;
  userId: string;
  name: string;
  zone: string;
  trades: string[];
  status: LiveAvailabilityStatus;
  rating: number;
  activeWorkOrder: ActiveWorkOrderSummary | null;
}

export interface AvailabilitySummary {
  totalCount: number;
  availableCount: number;
  busyCount: number;
  onLeaveCount: number;
}

export interface ZoneAvailabilityResponse {
  zone: string | null;
  trade: string | null;
  zones: string[];
  summary: AvailabilitySummary;
  recommendedTechnicianId: string | null;
  available: TechnicianAvailabilityItem[];
  busy: TechnicianAvailabilityItem[];
  onLeave: TechnicianAvailabilityItem[];
}

export interface TechnicianAvailabilityRecord {
  id: string;
  userId: string;
  employeeId: string;
  branch: string;
  currentArea: string | null;
  department: string | null;
  status: TechnicianStatus;
  verificationStatus: VerificationStatus;
  licenseExpiryDate: Date | null;
  user: {
    id: string;
    name: string;
    isActive: boolean;
  };
  skills: Array<{ skill: { name: string } }>;
  certifications?: Array<{ expiryDate: Date }>;
  workOrders?: Array<{
    id: string;
    orderNumber: string;
    category: string;
    status: WorkOrderStatus;
    serviceRequest?: {
      problemTitle: string;
      facilityAddress: string;
      zone?: string | null;
    } | null;
    customer?: {
      companyName: string;
      hub: string;
    } | null;
  }>;
  leaveRequests?: Array<{
    id: string;
    startDate: Date;
    endDate: Date;
  }>;
}

export function normalizeCanonicalTrade(raw?: string | null): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const exact = CANONICAL_TRADES.find(
    (trade) => trade.toLowerCase() === trimmed.toLowerCase()
  );
  return exact ?? trimmed;
}

function mapActiveWorkOrderStatus(status: WorkOrderStatus): string {
  switch (status) {
    case WorkOrderStatus.ON_SITE:
    case WorkOrderStatus.TRAVELLING:
      return "IN_PROGRESS";
    case WorkOrderStatus.ASSIGNED:
      return "ASSIGNED";
    case WorkOrderStatus.WORK_COMPLETED_AWAITING_CONFIRMATION:
      return "AWAITING_CONFIRMATION";
    default:
      return status;
  }
}

function computeDeterministicRating(seedKey: string): number {
  let hash = 0;
  for (let i = 0; i < seedKey.length; i += 1) {
    hash = (hash * 31 + seedKey.charCodeAt(i)) >>> 0;
  }
  const steps = [4.6, 4.7, 4.8, 4.9];
  return steps[hash % steps.length];
}

function hasValidCredential(
  tech: TechnicianAvailabilityRecord,
  now: Date
): boolean {
  if (tech.licenseExpiryDate) {
    return tech.licenseExpiryDate.getTime() > now.getTime();
  }
  const certs = tech.certifications ?? [];
  if (certs.length === 0) return true;
  return certs.some((c) => c.expiryDate.getTime() > now.getTime());
}

export function deriveTechnicianAvailability(
  tech: TechnicianAvailabilityRecord,
  now: Date = new Date()
): {
  item: TechnicianAvailabilityItem;
  isVerifiedAndValid: boolean;
  employeeId: string;
  activeWorkOrderCount: number;
} {
  const activeWorkOrders = tech.workOrders ?? [];
  const activeLeaves = tech.leaveRequests ?? [];

  const resolvedZone =
    normalizeZoneName(tech.currentArea) ??
    normalizeZoneName(tech.branch) ??
    tech.currentArea ??
    tech.branch;

  const tradeSet = new Set<string>();
  if (tech.department && tech.department.trim()) {
    const normalizedDept = normalizeCanonicalTrade(tech.department);
    if (normalizedDept) tradeSet.add(normalizedDept);
  }
  for (const s of tech.skills ?? []) {
    const normalizedSkill = normalizeCanonicalTrade(s.skill?.name);
    if (normalizedSkill) tradeSet.add(normalizedSkill);
  }
  const trades = Array.from(tradeSet);

  const primaryWo = activeWorkOrders[0] ?? null;
  const activeWorkOrder: ActiveWorkOrderSummary | null = primaryWo
    ? {
        id: primaryWo.id,
        code: primaryWo.orderNumber,
        title: primaryWo.serviceRequest?.problemTitle || primaryWo.category,
        location:
          primaryWo.serviceRequest?.facilityAddress ||
          primaryWo.serviceRequest?.zone ||
          primaryWo.customer?.hub ||
          resolvedZone,
        status: mapActiveWorkOrderStatus(primaryWo.status),
      }
    : null;

  let liveStatus: LiveAvailabilityStatus;
  if (
    tech.status === TechnicianStatus.ON_LEAVE ||
    activeLeaves.length > 0
  ) {
    liveStatus = "ON_LEAVE";
  } else if (
    activeWorkOrders.length > 0 ||
    tech.status === TechnicianStatus.ON_JOB ||
    tech.status === TechnicianStatus.TRAVELLING ||
    tech.status === TechnicianStatus.UNAVAILABLE ||
    tech.status === TechnicianStatus.BREAK ||
    tech.status === TechnicianStatus.OFF_DUTY
  ) {
    liveStatus = "BUSY";
  } else {
    liveStatus = "AVAILABLE";
  }

  const isVerifiedAndValid =
    tech.verificationStatus === VerificationStatus.VERIFIED &&
    hasValidCredential(tech, now);

  return {
    item: {
      id: tech.id,
      userId: tech.userId,
      name: tech.user.name,
      zone: resolvedZone,
      trades,
      status: liveStatus,
      rating: computeDeterministicRating(tech.employeeId || tech.id),
      activeWorkOrder,
    },
    isVerifiedAndValid,
    employeeId: tech.employeeId,
    activeWorkOrderCount: activeWorkOrders.length,
  };
}

export async function queryZoneTradeAvailability(
  prisma: PrismaClient,
  params: {
    zone?: string | null;
    trade?: string | null;
    serviceRequestId?: string | null;
    workOrderId?: string | null;
    now?: Date;
  }
): Promise<ZoneAvailabilityResponse> {
  const now = params.now ?? new Date();
  let resolvedZone = normalizeZoneName(params.zone);
  let resolvedTrade = normalizeCanonicalTrade(params.trade);

  if (params.serviceRequestId && (!resolvedZone || !resolvedTrade)) {
    const sr = await prisma.serviceRequest.findUnique({
      where: { id: params.serviceRequestId },
      select: {
        category: true,
        zone: true,
        facilityAddress: true,
        customer: { select: { hub: true } },
      },
    });
    if (sr) {
      resolvedZone =
        resolvedZone ??
        resolveZoneFromContext({
          zone: sr.zone,
          facilityAddress: sr.facilityAddress,
          customerHub: sr.customer?.hub,
        });
      resolvedTrade = resolvedTrade ?? normalizeCanonicalTrade(sr.category);
    }
  } else if (params.workOrderId && (!resolvedZone || !resolvedTrade)) {
    const wo = await prisma.workOrder.findUnique({
      where: { id: params.workOrderId },
      select: {
        category: true,
        serviceRequest: {
          select: {
            zone: true,
            facilityAddress: true,
          },
        },
        customer: { select: { hub: true } },
      },
    });
    if (wo) {
      resolvedZone =
        resolvedZone ??
        resolveZoneFromContext({
          zone: wo.serviceRequest?.zone,
          facilityAddress: wo.serviceRequest?.facilityAddress,
          customerHub: wo.customer?.hub,
        });
      resolvedTrade = resolvedTrade ?? normalizeCanonicalTrade(wo.category);
    }
  }

  const startOfToday = new Date(now);
  startOfToday.setUTCHours(0, 0, 0, 0);
  const endOfToday = new Date(now);
  endOfToday.setUTCHours(23, 59, 59, 999);

  const andFilters: Record<string, unknown>[] = [];

  if (resolvedZone) {
    andFilters.push({
      OR: [
        { currentArea: { equals: resolvedZone, mode: "insensitive" } },
        { branch: { equals: resolvedZone, mode: "insensitive" } },
      ],
    });
  }

  if (resolvedTrade) {
    andFilters.push({
      OR: [
        { department: { equals: resolvedTrade, mode: "insensitive" } },
        {
          skills: {
            some: {
              skill: {
                name: { equals: resolvedTrade, mode: "insensitive" },
              },
            },
          },
        },
      ],
    });
  }

  const where: Record<string, unknown> = {
    user: { isActive: true },
    ...(andFilters.length > 0 ? { AND: andFilters } : {}),
  };

  const profiles = await prisma.technicianProfile.findMany({
    where,
    include: {
      user: { select: { id: true, name: true, isActive: true } },
      skills: { include: { skill: { select: { name: true } } } },
      certifications: { select: { expiryDate: true } },
      workOrders: {
        where: { status: { in: ACTIVE_WORK_ORDER_STATUSES } },
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          orderNumber: true,
          category: true,
          status: true,
          serviceRequest: {
            select: {
              problemTitle: true,
              facilityAddress: true,
              zone: true,
            },
          },
          customer: {
            select: {
              companyName: true,
              hub: true,
            },
          },
        },
      },
      leaveRequests: {
        where: {
          status: LeaveRequestStatus.APPROVED,
          startDate: { lte: endOfToday },
          endDate: { gte: startOfToday },
        },
        select: { id: true, startDate: true, endDate: true },
      },
    },
  });

  const derived = profiles.map((p) =>
    deriveTechnicianAvailability(p as unknown as TechnicianAvailabilityRecord, now)
  );

  const availableEntries = derived
    .filter((d) => d.item.status === "AVAILABLE")
    .sort((a, b) => {
      if (a.isVerifiedAndValid !== b.isVerifiedAndValid) {
        return a.isVerifiedAndValid ? -1 : 1;
      }
      if (b.item.rating !== a.item.rating) {
        return b.item.rating - a.item.rating;
      }
      return a.employeeId.localeCompare(b.employeeId);
    });

  const busyEntries = derived
    .filter((d) => d.item.status === "BUSY")
    .sort((a, b) => {
      if (a.activeWorkOrderCount !== b.activeWorkOrderCount) {
        return a.activeWorkOrderCount - b.activeWorkOrderCount;
      }
      return a.employeeId.localeCompare(b.employeeId);
    });

  const onLeaveEntries = derived
    .filter((d) => d.item.status === "ON_LEAVE")
    .sort((a, b) => a.employeeId.localeCompare(b.employeeId));

  const available = availableEntries.map((e) => e.item);
  const busy = busyEntries.map((e) => e.item);
  const onLeave = onLeaveEntries.map((e) => e.item);

  return {
    zone: resolvedZone,
    trade: resolvedTrade,
    zones: [...PRIMARY_DEMO_ZONES],
    summary: {
      totalCount: available.length + busy.length + onLeave.length,
      availableCount: available.length,
      busyCount: busy.length,
      onLeaveCount: onLeave.length,
    },
    recommendedTechnicianId: available[0]?.id ?? null,
    available,
    busy,
    onLeave,
  };
}

