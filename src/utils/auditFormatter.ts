const GENERIC_ENTITY_NAMES = new Set([
  "user",
  "leaverequest",
  "technicianverification",
  "invoice",
  "payment",
  "refund",
  "staffreport",
  "sslcommerztran",
  "workorder",
  "servicerequest",
  "technicianprofile",
  "customerprofile",
]);

const CUID_REGEX = /^c[a-z0-9]{20,}$/i;
const FRIENDLY_REF_REGEX = /\b((?:WO|SR|INV|TECH)-\d+(?:-\d+)?)\b/i;
const EMAIL_REGEX = /\b([a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})\b/i;

export const SUPPRESSED_AUDIT_NOTIFICATION_TYPES = new Set([
  "MESSAGE_RECEIVED",
  "TECHNICIAN_ASSIGNED",
  "WORK_ORDER_ASSIGNED",
  "WORK_ORDER_REASSIGNED",
  "LEAVE_APPROVED",
  "LEAVE_REJECTED",
  "LEAVE_REQUEST_ESCALATED",
  "VERIFICATION_STATUS_CHANGED",
  "VERIFICATION_NEEDED",
  "REPORT_RESPONSE",
  "TECHNICIAN_REPORT_SUBMITTED",
  "INVOICE_READY",
  "EXTRA_PARTS_BILLED",
  "CREDENTIAL_EXPIRING",
]);

export function toActionLabel(action: string): string {
  return action
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(" ");
}

export function extractFriendlyTargetLabel(
  targetEntity?: string | null,
  targetId?: string | null,
  details?: string | null
): string | null {
  const rawEntity = typeof targetEntity === "string" ? targetEntity.trim() : "";
  if (
    rawEntity &&
    !GENERIC_ENTITY_NAMES.has(rawEntity.toLowerCase()) &&
    !CUID_REGEX.test(rawEntity)
  ) {
    return rawEntity;
  }

  const text = typeof details === "string" ? details : "";
  const refMatch = text.match(FRIENDLY_REF_REGEX);
  if (refMatch) {
    return refMatch[1];
  }

  const emailMatch = text.match(EMAIL_REGEX);
  if (emailMatch) {
    return emailMatch[1];
  }

  if (rawEntity && !CUID_REGEX.test(rawEntity)) {
    return rawEntity;
  }

  const rawId = typeof targetId === "string" ? targetId.trim() : "";
  if (rawId && !CUID_REGEX.test(rawId)) {
    return rawId;
  }

  return null;
}

export interface FormattedAuditEntry {
  id: string;
  source?: string;
  action: string;
  actionLabel: string;
  actorName: string;
  actorRole: string;
  targetLabel: string | null;
  targetEntity?: string;
  targetId?: string | null;
  summary: string;
  severity: string;
  createdAt: Date | string;
  timestamp: Date | string;
  [key: string]: unknown;
}

export function formatAuditLogRecord(
  log: Record<string, any>,
  options?: { idPrefix?: string; source?: string }
): FormattedAuditEntry {
  const actorName =
    (typeof log.actorName === "string" && log.actorName.trim()) || "System";
  const actorRole =
    (typeof log.actorRole === "string" && log.actorRole.trim()) || "SYSTEM";
  const action =
    (typeof log.action === "string" && log.action.trim()) || "SYSTEM_EVENT";
  const actionLabel = toActionLabel(action);
  const targetLabel = extractFriendlyTargetLabel(
    log.targetEntity,
    log.targetId,
    log.details
  );

  const rawDetails = typeof log.details === "string" ? log.details.trim() : "";
  const summary = (
    rawDetails ||
    `${actorName} performed ${actionLabel}${targetLabel ? ` on ${targetLabel}` : ""}`
  ).replace(/\s+/g, " ");

  const createdAt = log.createdAt ?? log.timestamp ?? new Date();
  const timestamp = log.timestamp ?? log.createdAt ?? createdAt;

  return {
    ...log,
    id: options?.idPrefix ? `${options.idPrefix}${log.id}` : String(log.id),
    ...(options?.source ? { source: options.source } : {}),
    action,
    actionLabel,
    actorName,
    actorRole,
    targetLabel,
    targetEntity: targetLabel ?? (typeof log.targetEntity === "string" && log.targetEntity.trim() ? log.targetEntity.trim() : "System"),
    targetId: targetLabel ?? (typeof log.targetId === "string" && log.targetId.trim() ? log.targetId.trim() : null),
    summary,
    severity: (typeof log.severity === "string" && log.severity.trim()) || "INFO",
    createdAt,
    timestamp,
  };
}

export function formatNotificationAuditEntry(n: {
  id: string;
  type: string;
  title?: string | null;
  message?: string | null;
  link?: string | null;
  read?: boolean;
  userId?: string;
  createdAt: Date | string;
}): FormattedAuditEntry {
  const type = (n.type || "OPERATIONAL_EVENT").trim().toUpperCase();
  const title = (n.title || "").trim();
  const message = (n.message || "").trim();

  let actorName = "System";
  let actorRole = "SYSTEM";

  if (type === "SERVICE_REQUEST_NEW") {
    actorName = "Customer";
    actorRole = "CUSTOMER";
  } else if (type === "LEAVE_REQUEST_SUBMITTED") {
    const m = message.match(/^(.+?)\s+requested\s+/i);
    actorName = m?.[1]?.trim() || "Technician";
    actorRole = "TECHNICIAN";
  } else if (
    type === "COMPLETION_REPORT_SUBMITTED" ||
    type === "EXTRA_PARTS_SUBMITTED"
  ) {
    actorName = "Technician";
    actorRole = "TECHNICIAN";
  } else if (
    type === "WORK_ORDER_COMPLETED" ||
    type === "WORK_ORDER_CANCELLED" ||
    type === "WORK_ORDER_PRIORITY_CHANGED" ||
    type === "COMPLETION_APPROVED" ||
    type === "COMPLETION_REJECTED" ||
    type === "EXTRA_PARTS_APPROVED" ||
    type === "EXTRA_PARTS_REJECTED"
  ) {
    actorName = "Dispatcher";
    actorRole = "DISPATCHER";
  } else if (type === "STAFF_REPORT_SUBMITTED") {
    const m = message.match(/^(CUSTOMER|TECHNICIAN|DISPATCHER)\s+submitted/i);
    if (m) {
      actorRole = m[1].toUpperCase();
      actorName =
        actorRole.charAt(0) + actorRole.slice(1).toLowerCase();
    }
  }

  const targetLabel = extractFriendlyTargetLabel(null, null, `${title} ${message}`);
  const summary = (message || title || toActionLabel(type)).replace(/\s+/g, " ");

  let severity = "INFO";
  if (type === "SLA_BREACH" || type === "URGENT_ESCALATION") {
    severity = "CRITICAL";
  } else if (
    type === "SLA_WARNING" ||
    type === "WORK_ORDER_CANCELLED" ||
    type === "STAFF_REPORT_SUBMITTED"
  ) {
    severity = "WARNING";
  }

  return {
    id: `notification_${n.id}`,
    source: "NOTIFICATION",
    action: type,
    actionLabel: toActionLabel(type),
    actorName,
    actorRole,
    targetLabel,
    targetId: targetLabel,
    summary,
    title: title || toActionLabel(type),
    description: summary,
    severity,
    createdAt: n.createdAt,
    timestamp: n.createdAt,
    metadata: {
      userId: n.userId,
      link: n.link,
      read: n.read,
    },
  };
}

function getSemanticActionGroup(action: string): string {
  const key = action.toUpperCase();
  if (
    key === "ASSIGNED" ||
    key === "WORK_ORDER_ASSIGNED" ||
    key === "TECHNICIAN_ASSIGNED"
  ) {
    return "WORK_ORDER_ASSIGNED";
  }
  if (key === "REASSIGNED" || key === "WORK_ORDER_REASSIGNED") {
    return "WORK_ORDER_REASSIGNED";
  }
  if (key === "LEAVE_APPROVED" || key === "LEAVE_REQUEST_APPROVED") {
    return "LEAVE_REQUEST_APPROVED";
  }
  if (key === "LEAVE_REJECTED" || key === "LEAVE_REQUEST_REJECTED") {
    return "LEAVE_REQUEST_REJECTED";
  }
  if (
    key === "VERIFICATION_STATUS_CHANGED" ||
    key === "TECHNICIAN_VERIFICATION_VERIFIED" ||
    key === "TECHNICIAN_VERIFICATION_APPROVED"
  ) {
    return "TECHNICIAN_VERIFICATION_VERIFIED";
  }
  if (key === "TECHNICIAN_VERIFICATION_REJECTED") {
    return "TECHNICIAN_VERIFICATION_REJECTED";
  }
  return key;
}

function sourcePriority(source?: string): number {
  if (source === "AUDIT") return 3;
  if (source === "ASSIGNMENT") return 2;
  if (source === "NOTIFICATION") return 1;
  return 3;
}

/**
 * Sorts events newest-first and deduplicates identical consecutive or near-simultaneous
 * semantic events (preferring canonical AUDIT/ASSIGNMENT entries over notifications).
 */
export function deduplicateAuditEvents<T extends FormattedAuditEntry>(
  events: T[]
): T[] {
  const sorted = [...events].sort((a, b) => {
    const timeDiff =
      new Date(b.createdAt ?? b.timestamp).getTime() -
      new Date(a.createdAt ?? a.timestamp).getTime();
    if (timeDiff !== 0) return timeDiff;
    return sourcePriority(b.source) - sourcePriority(a.source);
  });

  const result: T[] = [];
  const WINDOW_MS = 5000;

  for (const ev of sorted) {
    const evTime = new Date(ev.createdAt ?? ev.timestamp).getTime();
    const semAction = getSemanticActionGroup(ev.action);
    const targetKey = (ev.targetLabel ?? "").toLowerCase();
    const summaryKey = ev.summary.toLowerCase();

    const isDup = result.some((kept) => {
      const keptTime = new Date(kept.createdAt ?? kept.timestamp).getTime();
      if (Math.abs(keptTime - evTime) > WINDOW_MS) return false;

      const keptSem = getSemanticActionGroup(kept.action);
      if (keptSem !== semAction) return false;

      const keptTarget = (kept.targetLabel ?? "").toLowerCase();
      if (targetKey && keptTarget && targetKey === keptTarget) {
        return true;
      }

      return kept.summary.toLowerCase() === summaryKey;
    });

    if (isDup) continue;

    // Also suppress exact consecutive identical semantic entries regardless of time window
    const prev = result[result.length - 1];
    if (
      prev &&
      getSemanticActionGroup(prev.action) === semAction &&
      prev.actorName === ev.actorName &&
      (prev.targetLabel ?? null) === (ev.targetLabel ?? null) &&
      prev.summary === ev.summary
    ) {
      continue;
    }

    result.push(ev);
  }

  return result;
}
