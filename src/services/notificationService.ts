import { PrismaClient, Role } from "@prisma/client";
import { emitToUser } from "../lib/socket";

type PrismaLike = Pick<PrismaClient, "notification" | "user"> | any;

export interface CreateNotificationParams {
  recipientId: string;
  actorId?: string | null;
  title: string;
  message: string;
  type: string;
  link?: string | null;
  emitSocket?: boolean;
}

export interface NotifyRoleParams {
  role: Role;
  actorId?: string | null;
  title: string;
  message: string;
  type: string;
  link?: string | null;
  emitSocket?: boolean;
}

/**
 * Creates a persistent notification ONLY when recipientId !== actorId.
 * Prevents self-action echoes across all roles.
 */
export async function createNotificationIfNotSelf(
  db: PrismaLike,
  params: CreateNotificationParams
) {
  const { recipientId, actorId, title, message, type, link = null, emitSocket = true } = params;

  if (!recipientId) return null;
  if (actorId && recipientId === actorId) {
    return null;
  }

  if (typeof db?.notification?.create !== "function") {
    return null;
  }

  const created = await db.notification.create({
    data: {
      userId: recipientId,
      title,
      message,
      type,
      link,
    },
  });

  if (emitSocket && created) {
    emitToUser(recipientId, "notification:new", created);
  }

  return created;
}

/**
 * Sends a notification to all active users of a given role,
 * always excluding the actor who triggered the event.
 */
export async function notifyUsersByRole(
  db: PrismaLike,
  params: NotifyRoleParams
) {
  const { role, actorId, title, message, type, link = null, emitSocket = true } = params;

  if (typeof db?.user?.findMany !== "function" || typeof db?.notification?.create !== "function") {
    return [];
  }

  const recipients: Array<{ id: string }> = await db.user.findMany({
    where: { role, isActive: true },
    select: { id: true },
  });

  const targets = recipients.filter((u) => !actorId || u.id !== actorId);
  if (targets.length === 0) return [];

  const created = await Promise.all(
    targets.map((u) =>
      createNotificationIfNotSelf(db, {
        recipientId: u.id,
        actorId,
        title,
        message,
        type,
        link,
        emitSocket,
      })
    )
  );

  return created.filter(Boolean);
}

const DISPATCHER_ALLOWED_TYPES = new Set([
  "SERVICE_REQUEST_NEW",
  "LEAVE_REQUEST_SUBMITTED",
  "EXTRA_PARTS_SUBMITTED",
  "COMPLETION_REPORT_SUBMITTED",
  "COMPLETION_AWAITING_APPROVAL",
  "SLA_WARNING",
  "SLA_BREACH",
  "TECHNICIAN_REPORT_SUBMITTED",
  "STAFF_REPORT_SUBMITTED",
  "URGENT_ESCALATION",
  "MESSAGE_RECEIVED",
]);

const CUSTOMER_ALLOWED_TYPES = new Set([
  "TECHNICIAN_ASSIGNED",
  "TECHNICIAN_ON_THE_WAY",
  "TECHNICIAN_ARRIVED",
  "EXTRA_PARTS_BILLED",
  "INVOICE_READY",
  "WORK_ORDER_COMPLETED",
  "WORK_ORDER_CANCELLED",
  "REPORT_RESPONSE",
  "MESSAGE_RECEIVED",
]);

const TECHNICIAN_ALLOWED_TYPES = new Set([
  "WORK_ORDER_ASSIGNED",
  "WORK_ORDER_REASSIGNED",
  "WORK_ORDER_CANCELLED",
  "WORK_ORDER_PRIORITY_CHANGED",
  "EXTRA_PARTS_APPROVED",
  "EXTRA_PARTS_REJECTED",
  "COMPLETION_APPROVED",
  "COMPLETION_REJECTED",
  "LEAVE_APPROVED",
  "LEAVE_REJECTED",
  "CREDENTIAL_EXPIRING",
  "VERIFICATION_STATUS_CHANGED",
  "REPORT_RESPONSE",
  "MESSAGE_RECEIVED",
]);

const ADMIN_ALLOWED_TYPES = new Set([
  "STAFF_REPORT_SUBMITTED",
  "TECHNICIAN_REPORT_SUBMITTED",
  "VERIFICATION_NEEDED",
  "CREDENTIAL_EXPIRING",
  "LEAVE_REQUEST_ESCALATED",
  "SLA_BREACH",
  "PAYMENT_ANOMALY",
  "URGENT_ESCALATION",
  "MESSAGE_RECEIVED",
]);

/**
 * Read-time filter that suppresses legacy self-action spam (e.g., "Work Order ... Assigned"
 * rows stored for DISPATCHERs) and enforces role-relevant notifications only.
 */
export function isNotificationRelevantForRole(
  notification: { title: string; type: string; message?: string },
  role: Role
): boolean {
  const title = notification.title || "";
  const type = (notification.type || "").toUpperCase();

  // Always suppress legacy self-action assignment echoes for DISPATCHER and ADMIN
  if (
    (role === Role.DISPATCHER || role === Role.ADMIN) &&
    (type === "WORK_ORDER_ASSIGNED" || /^Work Order .* Assigned$/i.test(title))
  ) {
    return false;
  }

  switch (role) {
    case Role.DISPATCHER:
      return DISPATCHER_ALLOWED_TYPES.has(type);
    case Role.CUSTOMER:
      return CUSTOMER_ALLOWED_TYPES.has(type);
    case Role.TECHNICIAN:
      return TECHNICIAN_ALLOWED_TYPES.has(type);
    case Role.ADMIN:
      return ADMIN_ALLOWED_TYPES.has(type);
    default:
      return true;
  }
}
