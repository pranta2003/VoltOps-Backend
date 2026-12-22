import { Request, Response, NextFunction } from "express";
import { Role } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { emitToUser } from "../lib/socket";
import { computeInitials } from "../services/customerContactSanitizer";
import { createNotificationIfNotSelf } from "../services/notificationService";

const ALLOWED_RECIPIENT_ROLES: Record<Role, ReadonlyArray<Role>> = {
  CUSTOMER: [Role.DISPATCHER, Role.ADMIN],
  TECHNICIAN: [Role.DISPATCHER, Role.ADMIN],
  DISPATCHER: [Role.CUSTOMER, Role.TECHNICIAN, Role.ADMIN],
  ADMIN: [Role.CUSTOMER, Role.TECHNICIAN, Role.DISPATCHER],
};

export function getAllowedRecipientRoles(senderRole: Role): Role[] {
  return [...(ALLOWED_RECIPIENT_ROLES[senderRole] ?? [])];
}

export function canRolesMessage(senderRole: Role, recipientRole: Role): boolean {
  const allowed = ALLOWED_RECIPIENT_ROLES[senderRole];
  return Array.isArray(allowed) ? allowed.includes(recipientRole) : false;
}

const CONTACT_USER_SELECT = {
  id: true,
  name: true,
  role: true,
  isActive: true,
  technicianProfile: {
    select: {
      department: true,
    },
  },
} as const;

interface ContactUserRow {
  id: string;
  name: string;
  role: Role;
  isActive?: boolean;
  technicianProfile?: { department: string | null } | null;
}

function formatContact(user: ContactUserRow, isAssignedDispatcher = false) {
  const department = user.technicianProfile?.department ?? null;
  return {
    id: user.id,
    name: user.name,
    role: user.role,
    initials: computeInitials(user.name),
    trade: department,
    department,
    ...(isAssignedDispatcher ? { isAssignedDispatcher: true } : {}),
  };
}

const emptyStringToNull = (val: unknown) => {
  if (val === undefined || val === null) return undefined;
  if (typeof val === "string") {
    const trimmed = val.trim();
    return trimmed === "" ? null : trimmed;
  }
  return val;
};

export const sendMessageSchema = z.object({
  recipientId: z.string().trim().min(1, "recipientId is required."),
  body: z
    .string()
    .trim()
    .min(1, "Message body is required.")
    .max(2000, "Message body must be at most 2000 characters."),
  referenceCode: z.preprocess(
    emptyStringToNull,
    z.string().trim().max(64).nullable().optional()
  ),
});

// ----------------------------------------------------------------------------
// GET /api/messages/contacts
// ----------------------------------------------------------------------------
export async function listMessageContacts(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const myId = req.user!.userId;
    const myRole = req.user!.role as Role;
    const allowedRoles = getAllowedRecipientRoles(myRole);

    if (allowedRoles.length === 0) {
      return res.json({ contacts: [] });
    }

    const users = await prisma.user.findMany({
      where: {
        id: { not: myId },
        isActive: true,
        role: { in: allowedRoles },
      },
      select: CONTACT_USER_SELECT,
      orderBy: [{ role: "asc" }, { name: "asc" }],
    });

    const assignedDispatcherOrder = new Map<string, number>();
    if (
      myRole === Role.CUSTOMER &&
      typeof prisma.workOrder?.findMany === "function"
    ) {
      try {
        const customerWorkOrders = await prisma.workOrder.findMany({
          where: {
            customer: { userId: myId },
            assignedByDispatcherId: { not: null },
          },
          select: { assignedByDispatcherId: true },
          orderBy: { updatedAt: "desc" },
        });
        for (const wo of customerWorkOrders) {
          if (
            wo.assignedByDispatcherId &&
            !assignedDispatcherOrder.has(wo.assignedByDispatcherId)
          ) {
            assignedDispatcherOrder.set(
              wo.assignedByDispatcherId,
              assignedDispatcherOrder.size
            );
          }
        }
      } catch {
        // Gracefully skip ordering hint if workOrder query is unavailable
      }
    }

    const sortedUsers = [...users].sort((a, b) => {
      const aAssignedRank = assignedDispatcherOrder.has(a.id)
        ? assignedDispatcherOrder.get(a.id)!
        : Number.MAX_SAFE_INTEGER;
      const bAssignedRank = assignedDispatcherOrder.has(b.id)
        ? assignedDispatcherOrder.get(b.id)!
        : Number.MAX_SAFE_INTEGER;

      if (aAssignedRank !== bAssignedRank) {
        return aAssignedRank - bAssignedRank;
      }

      if (a.role !== b.role) {
        // Put DISPATCHER before ADMIN for Customer & Technician contacts
        if (a.role === Role.DISPATCHER) return -1;
        if (b.role === Role.DISPATCHER) return 1;
        return a.role.localeCompare(b.role);
      }

      return a.name.localeCompare(b.name);
    });

    const contacts = sortedUsers.map((u) =>
      formatContact(u, assignedDispatcherOrder.has(u.id))
    );

    return res.status(200).json({ contacts });
  } catch (err) {
    next(err);
  }
}

// ----------------------------------------------------------------------------
// GET /api/messages/conversations
// ----------------------------------------------------------------------------
export async function listConversations(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const myId = req.user!.userId;
    const myRole = req.user!.role as Role;

    const messages = await prisma.directMessage.findMany({
      where: {
        OR: [{ senderId: myId }, { recipientId: myId }],
      },
      orderBy: { createdAt: "desc" },
      include: {
        sender: { select: CONTACT_USER_SELECT },
        recipient: { select: CONTACT_USER_SELECT },
      },
    });

    const threadMap = new Map<
      string,
      {
        partner: ReturnType<typeof formatContact>;
        lastMessage: {
          id: string;
          senderId: string;
          recipientId: string;
          body: string;
          referenceCode: string | null;
          readAt: Date | null;
          createdAt: Date;
        };
        unreadCount: number;
        lastReferenceCode: string | null;
      }
    >();

    for (const msg of messages) {
      const isOutgoing = msg.senderId === myId;
      const partnerUser = isOutgoing ? msg.recipient : msg.sender;
      if (!partnerUser || !canRolesMessage(myRole, partnerUser.role)) {
        continue;
      }

      const existing = threadMap.get(partnerUser.id);
      const isIncomingUnread = !isOutgoing && msg.readAt === null;

      if (!existing) {
        threadMap.set(partnerUser.id, {
          partner: formatContact(partnerUser),
          lastMessage: {
            id: msg.id,
            senderId: msg.senderId,
            recipientId: msg.recipientId,
            body: msg.body,
            referenceCode: msg.referenceCode ?? null,
            readAt: msg.readAt ?? null,
            createdAt: msg.createdAt,
          },
          unreadCount: isIncomingUnread ? 1 : 0,
          lastReferenceCode: msg.referenceCode ?? null,
        });
      } else {
        if (isIncomingUnread) {
          existing.unreadCount += 1;
        }
        if (!existing.lastReferenceCode && msg.referenceCode) {
          existing.lastReferenceCode = msg.referenceCode;
        }
      }
    }

    const conversations = Array.from(threadMap.values()).sort(
      (a, b) =>
        new Date(b.lastMessage.createdAt).getTime() -
        new Date(a.lastMessage.createdAt).getTime()
    );

    return res.status(200).json({ conversations });
  } catch (err) {
    next(err);
  }
}

// ----------------------------------------------------------------------------
// GET /api/messages/with/:userId
// ----------------------------------------------------------------------------
export async function getConversationWithUser(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const myId = req.user!.userId;
    const myRole = req.user!.role as Role;
    const partnerId = req.params.userId;

    if (partnerId === myId) {
      return res
        .status(400)
        .json({ error: "Cannot open a direct message thread with yourself." });
    }

    const partner = await prisma.user.findUnique({
      where: { id: partnerId },
      select: CONTACT_USER_SELECT,
    });

    if (!partner) {
      return res.status(404).json({ error: "User not found." });
    }

    if (!canRolesMessage(myRole, partner.role)) {
      return res.status(403).json({
        error: `Direct messaging between ${myRole} and ${partner.role} is not allowed.`,
      });
    }

    await prisma.directMessage.updateMany({
      where: {
        senderId: partnerId,
        recipientId: myId,
        readAt: null,
      },
      data: { readAt: new Date() },
    });

    const messages = await prisma.directMessage.findMany({
      where: {
        OR: [
          { senderId: myId, recipientId: partnerId },
          { senderId: partnerId, recipientId: myId },
        ],
      },
      orderBy: { createdAt: "asc" },
    });

    return res.status(200).json({
      partner: formatContact(partner),
      messages,
    });
  } catch (err) {
    next(err);
  }
}

// ----------------------------------------------------------------------------
// POST /api/messages
// ----------------------------------------------------------------------------
export async function sendDirectMessage(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const parsed = sendMessageSchema.safeParse(req.body);
    if (!parsed.success) {
      return res
        .status(400)
        .json({ error: parsed.error.errors[0]?.message || "Invalid message payload." });
    }

    const myId = req.user!.userId;
    const myRole = req.user!.role as Role;
    const { recipientId, body, referenceCode } = parsed.data;

    if (recipientId === myId) {
      return res
        .status(400)
        .json({ error: "Cannot send a direct message to yourself." });
    }

    const recipient = await prisma.user.findUnique({
      where: { id: recipientId },
      select: CONTACT_USER_SELECT,
    });

    if (!recipient) {
      return res.status(404).json({ error: "Recipient user not found." });
    }

    if (recipient.isActive === false) {
      return res.status(403).json({ error: "Recipient account is inactive." });
    }

    if (!canRolesMessage(myRole, recipient.role)) {
      return res.status(403).json({
        error: `Direct messaging between ${myRole} and ${recipient.role} is not allowed.`,
      });
    }

    const sender = await prisma.user.findUnique({
      where: { id: myId },
      select: { id: true, name: true, role: true },
    });
    const senderName = sender?.name || req.user!.email || myRole;

    const created = await prisma.directMessage.create({
      data: {
        senderId: myId,
        recipientId,
        body,
        referenceCode: referenceCode ?? null,
      },
    });

    emitToUser(recipientId, "message:new", {
      message: created,
      sender: {
        id: myId,
        name: senderName,
        role: myRole,
        initials: computeInitials(senderName),
      },
    });

    const recipientBasePath = `/${recipient.role.toLowerCase()}/messages?with=${myId}`;
    await createNotificationIfNotSelf(prisma, {
      recipientId,
      actorId: myId,
      type: "MESSAGE_RECEIVED",
      title: `New message from ${senderName}`,
      message: body.length > 120 ? `${body.slice(0, 117)}...` : body,
      link: recipientBasePath,
    }).catch(() => {});

    return res.status(201).json({ message: created });
  } catch (err) {
    next(err);
  }
}

// ----------------------------------------------------------------------------
// GET /api/messages/unread-count
// ----------------------------------------------------------------------------
export async function getUnreadMessageCount(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const unreadCount = await prisma.directMessage.count({
      where: {
        recipientId: req.user!.userId,
        readAt: null,
      },
    });

    return res.status(200).json({ unreadCount });
  } catch (err) {
    next(err);
  }
}

// ----------------------------------------------------------------------------
// PATCH /api/messages/read/:userId
// ----------------------------------------------------------------------------
export async function markMessagesRead(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const myId = req.user!.userId;
    const myRole = req.user!.role as Role;
    const partnerId = req.params.userId;

    if (partnerId === myId) {
      return res
        .status(400)
        .json({ error: "Cannot mark self-messages as read." });
    }

    const partner = await prisma.user.findUnique({
      where: { id: partnerId },
      select: { id: true, role: true },
    });

    if (!partner) {
      return res.status(404).json({ error: "User not found." });
    }

    if (!canRolesMessage(myRole, partner.role)) {
      return res.status(403).json({
        error: `Direct messaging between ${myRole} and ${partner.role} is not allowed.`,
      });
    }

    const result = await prisma.directMessage.updateMany({
      where: {
        senderId: partnerId,
        recipientId: myId,
        readAt: null,
      },
      data: { readAt: new Date() },
    });

    return res.status(200).json({
      success: true,
      markedCount: result.count,
    });
  } catch (err) {
    next(err);
  }
}
