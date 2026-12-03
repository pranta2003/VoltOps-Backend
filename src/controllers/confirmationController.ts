import { Request, Response, NextFunction } from "express";
import { PrismaClient, WorkOrderStatus } from "@prisma/client";
import { z } from "zod";

const prisma = new PrismaClient();

export const confirmWorkOrderSchema = z.object({
  isSatisfied: z.boolean(),
  rating: z.number().int().min(1).max(5).optional(),
  feedback: z.string().max(1000).optional(),
});

export async function confirmWorkOrder(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { id } = req.params;
    const userId = req.user!.userId;

    const customer = await prisma.customerProfile.findUnique({
      where: { userId },
      select: { id: true },
    });
    if (!customer) {
      return res.status(404).json({ error: "Customer profile not found." });
    }

    const workOrder = await prisma.workOrder.findUnique({
      where: { id },
      include: { serviceConfirmation: true },
    });

    if (!workOrder) {
      return res.status(404).json({ error: "Work order not found." });
    }

    if (workOrder.customerId !== customer.id) {
      return res.status(403).json({
        error: "You do not have permission to confirm this work order.",
      });
    }

    if (
      workOrder.status !== WorkOrderStatus.COMPLETED &&
      !workOrder.dispatcherSignedOff
    ) {
      return res.status(400).json({
        error:
          "Work order must be completed or signed off by a dispatcher before confirmation.",
      });
    }

    if (workOrder.serviceConfirmation) {
      return res.status(409).json({
        error: "This work order has already been confirmed.",
      });
    }

    const confirmation = await prisma.customerServiceConfirmation.create({
      data: {
        workOrderId: workOrder.id,
        customerId: customer.id,
        confirmedByUserId: userId,
        isSatisfied: req.body.isSatisfied,
        rating: req.body.rating ?? null,
        feedback: req.body.feedback ?? null,
      },
    });

    return res.status(201).json({ confirmation });
  } catch (err) {
    next(err);
  }
}
