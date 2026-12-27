import { z } from "zod";
import { prisma } from "../../lib/prisma";
import { AgentRole, canInvokeTool, ToolName } from "./rbac";

export interface ToolExecutionContext {
  userId?: string;
  role: AgentRole;
}

export interface ToolResult {
  tool: ToolName;
  ok: boolean;
  data?: unknown;
  error?: string;
}

const workOrderInputSchema = z.object({
  code: z.string().trim().min(1).max(64).optional(),
});

export async function executeTool(
  tool: ToolName,
  ctx: ToolExecutionContext,
  rawArgs: Record<string, unknown> = {}
): Promise<ToolResult> {
  if (!canInvokeTool(ctx.role, tool)) {
    return {
      tool,
      ok: false,
      error: `RBAC denied: role ${ctx.role} cannot invoke ${tool}.`,
    };
  }

  try {
    switch (tool) {
      case "getMySubscription": {
        if (!ctx.userId) {
          return { tool, ok: false, error: "Authentication required." };
        }
        const customer = await prisma.customerProfile.findUnique({
          where: { userId: ctx.userId },
          select: { id: true },
        });
        if (!customer) {
          return { tool, ok: true, data: { active: false, message: "No customer profile found." } };
        }
        const sub = await prisma.customerSubscription.findFirst({
          where: { customerId: customer.id, status: "ACTIVE" },
          include: {
            plan: {
              select: {
                code: true,
                name: true,
                arrivalSlaMinutes: true,
                billingModel: true,
                slaSummary: true,
              },
            },
            visitAllowance: { select: { includedVisits: true, remainingVisits: true } },
          },
          orderBy: { createdAt: "desc" },
        });
        const isPayAsYouGo = sub?.plan.code === "PLAN_A";
        return {
          tool,
          ok: true,
          data: sub
            ? {
                active: true,
                planCode: sub.plan.code,
                planName: sub.plan.name,
                billingModel:
                  sub.plan.billingModel ??
                  (isPayAsYouGo ? "PAY_AS_YOU_GO" : undefined),
                slaSummary: sub.plan.slaSummary ?? null,
                arrivalSlaMinutes: sub.customArrivalSlaMinutes ?? sub.plan.arrivalSlaMinutes,
                isUnlimited: isPayAsYouGo,
                includedVisits: isPayAsYouGo
                  ? null
                  : sub.visitAllowance?.includedVisits ?? null,
                remainingVisits: isPayAsYouGo
                  ? null
                  : sub.visitAllowance?.remainingVisits ?? null,
                renewalDate: sub.renewalDate,
              }
            : { active: false, message: "No active subscription found." },
        };
      }

      case "getMyRecentRequests": {
        if (!ctx.userId) {
          return { tool, ok: false, error: "Authentication required." };
        }
        const customer = await prisma.customerProfile.findUnique({
          where: { userId: ctx.userId },
          select: { id: true },
        });
        if (!customer) {
          return { tool, ok: true, data: [] };
        }
        const requests = await prisma.serviceRequest.findMany({
          where: { customerId: customer.id },
          select: {
            trackingNumber: true,
            category: true,
            problemTitle: true,
            priority: true,
            status: true,
            createdAt: true,
          },
          orderBy: { createdAt: "desc" },
          take: 5,
        });
        return { tool, ok: true, data: requests };
      }

      case "getWorkOrderStatus": {
        const parsed = workOrderInputSchema.safeParse(rawArgs);
        if (!parsed.success) {
          return { tool, ok: false, error: "Invalid work order query arguments." };
        }
        const code = parsed.data.code;
        const whereClause: Record<string, unknown> = {};

        if (code) {
          whereClause.orderNumber = code.toUpperCase();
        }

        if (ctx.role === "CUSTOMER") {
          if (!ctx.userId) return { tool, ok: false, error: "Authentication required." };
          const customer = await prisma.customerProfile.findUnique({
            where: { userId: ctx.userId },
            select: { id: true },
          });
          if (!customer) return { tool, ok: true, data: [] };
          whereClause.customerId = customer.id;
        } else if (ctx.role === "TECHNICIAN") {
          if (!ctx.userId) return { tool, ok: false, error: "Authentication required." };
          const tech = await prisma.technicianProfile.findUnique({
            where: { userId: ctx.userId },
            select: { id: true },
          });
          if (!tech) return { tool, ok: true, data: [] };
          whereClause.assignedTechnicianId = tech.id;
        }

        const workOrders = await prisma.workOrder.findMany({
          where: whereClause,
          select: {
            orderNumber: true,
            category: true,
            priority: true,
            status: true,
            planCodeSnapshot: true,
            slaDeadline: true,
            assignedTechnician: {
              select: {
                user: { select: { name: true } },
              },
            },
          },
          orderBy: { createdAt: "desc" },
          take: 5,
        });

        return {
          tool,
          ok: true,
          data: workOrders.map((wo) => ({
            orderNumber: wo.orderNumber,
            category: wo.category,
            priority: wo.priority,
            status: wo.status,
            planCode: wo.planCodeSnapshot,
            slaDeadline: wo.slaDeadline,
            technicianName: wo.assignedTechnician?.user?.name ?? "Unassigned",
          })),
        };
      }

      case "getDispatcherQueueSummary": {
        const [openRequests, unassignedOrders, activeOrders] = await Promise.all([
          prisma.serviceRequest.count({
            where: { status: "NEW" },
          }),
          prisma.workOrder.count({
            where: { status: "UNASSIGNED" },
          }),
          prisma.workOrder.count({
            where: { status: { in: ["ASSIGNED", "TRAVELLING", "ON_SITE"] } },
          }),
        ]);
        return {
          tool,
          ok: true,
          data: { openRequests, unassignedOrders, activeOrders },
        };
      }
    }
  } catch (err) {
    return {
      tool,
      ok: false,
      error: err instanceof Error ? err.message : "Tool execution failed.",
    };
  }
}
