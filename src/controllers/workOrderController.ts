import { Request, Response, NextFunction } from "express";
import {
  AssignmentAction,
  PrismaClient,
  ServiceRequestPriority,
  ServiceRequestStatus,
  SubscriptionStatus,
  TechnicianStatus,
  VisitUsageReason,
  WorkOrderStatus,
} from "@prisma/client";
import { z } from "zod";
import { parsePagination, buildPaginatedResponse } from "../utils/pagination";
import { computeSlaDeadline, evaluateArrivalSla } from "../services/slaService";
import {
  assertValidWorkOrderTransition,
  InvalidWorkOrderTransitionError,
} from "../services/workOrderStateMachine";
import { onWorkOrderCompleted } from "../services/workOrderHooks";
import { emitToRole, emitToUser } from "../lib/socket";

const prisma = new PrismaClient();

export async function listWorkOrders(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { page, limit, skip, sortBy, sortOrder } = parsePagination(
      req.query as Record<string, unknown>,
      ["createdAt", "updatedAt", "priority", "status", "slaDeadline"],
      "createdAt"
    );

    const where: Record<string, unknown> = {};
    const role = req.user!.role;
    const userId = req.user!.userId;

    if (role === "CUSTOMER") {
      const customer = await prisma.customerProfile.findUnique({
        where: { userId },
        select: { id: true },
      });
      if (!customer) {
        return res.status(404).json({ error: "Customer profile not found." });
      }
      where.customerId = customer.id;
    } else if (role === "TECHNICIAN") {
      const technician = await prisma.technicianProfile.findUnique({
        where: { userId },
        select: { id: true },
      });
      if (!technician) {
        return res.status(404).json({ error: "Technician profile not found." });
      }
      where.assignedTechnicianId = technician.id;
    }

    if (typeof req.query.status === "string" && req.query.status in WorkOrderStatus) {
      where.status = req.query.status as WorkOrderStatus;
    }
    if (
      typeof req.query.priority === "string" &&
      req.query.priority in ServiceRequestPriority
    ) {
      where.priority = req.query.priority as ServiceRequestPriority;
    }
    if (typeof req.query.category === "string" && req.query.category.trim()) {
      where.category = req.query.category.trim();
    }

    const [total, workOrders] = await Promise.all([
      prisma.workOrder.count({ where }),
      prisma.workOrder.findMany({
        where,
        skip,
        take: limit,
        orderBy: { [sortBy]: sortOrder },
        include: {
          serviceRequest: {
            select: {
              id: true,
              trackingNumber: true,
              problemTitle: true,
              facilityAddress: true,
            },
          },
          customer: {
            select: { id: true, companyName: true, hub: true },
          },
          assignedTechnician: {
            select: {
              id: true,
              employeeId: true,
              branch: true,
              status: true,
              user: { select: { id: true, name: true, email: true } },
            },
          },
          completionReport: true,
          serviceConfirmation: true,
        },
      }),
    ]);

    return res.json(buildPaginatedResponse(workOrders, total, page, limit));
  } catch (err) {
    next(err);
  }
}
