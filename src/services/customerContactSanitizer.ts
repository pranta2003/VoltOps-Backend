import { PrismaClient } from "@prisma/client";

type PrismaLike = Pick<PrismaClient, "user"> | any;

export interface DispatcherContactSummary {
  id: string | null;
  name: string;
  role: "DISPATCHER";
  phone: string;
  email: string;
  channel: "ASSIGNED_DISPATCHER" | "DISPATCH_DESK";
}

export interface SanitizedCustomerTechnician {
  id: string;
  name: string;
  trade: string | null;
  status: string | null;
  initials: string;
  department: string | null;
  designation: string | null;
  branch?: string | null;
  user: {
    id: string;
    name: string;
  };
}

export function getDispatchSupportContact(): { phone: string; email: string } {
  return {
    phone: process.env.DISPATCH_SUPPORT_PHONE?.trim() || "+880 1700-000100",
    email: process.env.DISPATCH_SUPPORT_EMAIL?.trim() || "dispatch@voltops.io",
  };
}

export function computeInitials(name?: string | null): string {
  const cleaned = (name || "").trim();
  if (!cleaned) return "VT";
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length === 1) {
    return parts[0].slice(0, 2).toUpperCase();
  }
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function stripLaborSuffix(text?: string | null): string | null {
  if (text === null || text === undefined) return null;
  return String(text).replace(/\s*\[Labor:[^\]]*\]/gi, "").trim();
}

export function sanitizeTechnicianForCustomer(
  tech: any,
  fallbackTrade?: string | null,
  workOrderStatus?: string | null
): SanitizedCustomerTechnician | null {
  if (!tech) return null;
  const name = tech.user?.name || tech.name || "Assigned Technician";
  const trade = tech.department || fallbackTrade || null;
  const isTerminalWorkOrder =
    workOrderStatus === "COMPLETED" || workOrderStatus === "CANCELLED";
  const normalizedStatus =
    isTerminalWorkOrder &&
    (tech.status === "ON_JOB" || tech.status === "TRAVELLING")
      ? "AVAILABLE"
      : (tech.status ?? null);

  return {
    id: tech.id,
    name,
    trade,
    status: normalizedStatus,
    initials: computeInitials(name),
    department: tech.department ?? fallbackTrade ?? null,
    designation: tech.designation ?? null,
    ...(tech.branch !== undefined ? { branch: tech.branch } : {}),
    user: {
      id: tech.user?.id ?? tech.userId ?? tech.id,
      name,
    },
  };
}

export async function resolveDispatcherMap(
  db: PrismaLike,
  dispatcherIds: Array<string | null | undefined>
): Promise<Map<string, { id: string; name: string; email: string }>> {
  const uniqueIds = Array.from(
    new Set(dispatcherIds.filter((id): id is string => Boolean(id)))
  );
  const map = new Map<string, { id: string; name: string; email: string }>();

  if (uniqueIds.length === 0 || typeof db?.user?.findMany !== "function") {
    return map;
  }

  try {
    const users: Array<{ id: string; name: string; email: string }> =
      await db.user.findMany({
        where: { id: { in: uniqueIds } },
        select: { id: true, name: true, email: true },
      });
    for (const u of users) {
      map.set(u.id, u);
    }
  } catch {
    // Gracefully fall back to Dispatch Support Desk when mocked or unavailable
  }

  return map;
}

export function buildDispatcherContact(
  assignedByDispatcherId: string | null | undefined,
  dispatcherMap: Map<string, { id: string; name: string; email: string }>
): DispatcherContactSummary {
  const support = getDispatchSupportContact();
  const matched = assignedByDispatcherId
    ? dispatcherMap.get(assignedByDispatcherId)
    : undefined;

  if (matched) {
    return {
      id: matched.id,
      name: matched.name,
      role: "DISPATCHER",
      phone: support.phone,
      email: matched.email || support.email,
      channel: "ASSIGNED_DISPATCHER",
    };
  }

  return {
    id: assignedByDispatcherId ?? null,
    name: "VoltOps Dispatch Desk",
    role: "DISPATCHER",
    phone: support.phone,
    email: support.email,
    channel: "DISPATCH_DESK",
  };
}

export function formatWorkOrderForCustomer(
  workOrder: any,
  dispatcherMap: Map<string, { id: string; name: string; email: string }>,
  fallbackRequestCode?: string | null
) {
  if (!workOrder) return workOrder;

  const dispatcher = buildDispatcherContact(
    workOrder.assignedByDispatcherId,
    dispatcherMap
  );
  const approver = workOrder.dispatcherSignedOffBy
    ? dispatcherMap.get(workOrder.dispatcherSignedOffBy)
    : undefined;
  const approvedAt = workOrder.dispatcherSignedOffAt ?? null;
  const approvedByName = workOrder.dispatcherSignedOff
    ? approver?.name || dispatcher.name
    : null;

  const extraPartsCost = Number(workOrder.extraPartsCost ?? 0);
  const extraPartsDescription = workOrder.extraPartsDescription ?? null;
  const dispatcherNote = workOrder.dispatcherNote ?? null;

  const cr = workOrder.completionReport;
  const cleanedDiagnosticFindings = stripLaborSuffix(cr?.diagnosticFindings);
  const cleanedWorkPerformed = stripLaborSuffix(cr?.workPerformed);
  const completionNotes =
    cleanedWorkPerformed || cleanedDiagnosticFindings || null;
  const resolvedMaterials =
    cr?.materialsUsed ?? extraPartsDescription ?? null;

  const formattedCompletionReport = cr
    ? {
        ...cr,
        diagnosticFindings: cleanedDiagnosticFindings,
        workPerformed: cleanedWorkPerformed,
        completionNotes,
        materialsUsed: resolvedMaterials,
        partsUsed: resolvedMaterials,
        extraPartsCost,
        extraPartsDescription,
        dispatcherNote,
        approvedAt,
        approvedByName,
      }
    : null;

  const workOrderCode = workOrder.orderNumber ?? null;
  const requestCode =
    workOrder.serviceRequest?.trackingNumber ?? fallbackRequestCode ?? null;

  return {
    ...workOrder,
    workOrderCode,
    requestCode,
    completionNotes,
    materialsUsed: resolvedMaterials,
    partsUsed: resolvedMaterials,
    extraPartsCost,
    extraPartsDescription,
    dispatcherNote,
    approvedAt,
    approvedByName,
    completionReport: formattedCompletionReport,
    assignedTechnician: sanitizeTechnicianForCustomer(
      workOrder.assignedTechnician,
      workOrder.category,
      workOrder.status
    ),
    dispatcher,
  };
}
