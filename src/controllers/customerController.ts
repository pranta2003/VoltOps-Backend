import { Request, Response, NextFunction } from "express";
import { PrismaClient, SubscriptionStatus } from "@prisma/client";

const prisma = new PrismaClient();

export async function getCustomerSubscription(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const userId = req.user!.userId;
    const role = req.user!.role;

    const whereClause =
      role === "CUSTOMER"
        ? { userId }
        : req.query.customerId
          ? { id: String(req.query.customerId) }
          : { userId };

    const customer = await prisma.customerProfile.findFirst({
      where: whereClause,
      include: {
        subscriptions: {
          where: { status: SubscriptionStatus.ACTIVE },
          orderBy: { createdAt: "desc" },
          take: 1,
          include: {
            plan: true,
            visitAllowance: {
              include: {
                usageLedger: {
                  orderBy: { createdAt: "desc" },
                  take: 20,
                },
              },
            },
          },
        },
      },
    });

    if (!customer) {
      return res.status(404).json({ error: "Customer profile not found." });
    }

    const activeSub = customer.subscriptions[0] ?? null;
    if (!activeSub) {
      return res.status(404).json({ error: "No active subscription found." });
    }

    const isPlanD = activeSub.plan.code === "PLAN_D";

    return res.json({
      customerId: customer.id,
      companyName: customer.companyName,
      subscription: {
        id: activeSub.id,
        status: activeSub.status,
        startDate: activeSub.startDate,
        renewalDate: activeSub.renewalDate,
        currentPeriodStart: activeSub.currentPeriodStart,
        currentPeriodEnd: activeSub.currentPeriodEnd,
        plan: activeSub.plan,
        ...(isPlanD
          ? {
              customIncludedVisits: activeSub.customIncludedVisits,
              customArrivalSlaMinutes: activeSub.customArrivalSlaMinutes,
              customOperatingHours: activeSub.customOperatingHours,
            }
          : {}),
        visitAllowance: activeSub.visitAllowance
          ? {
              id: activeSub.visitAllowance.id,
              periodStart: activeSub.visitAllowance.periodStart,
              periodEnd: activeSub.visitAllowance.periodEnd,
              includedVisits: activeSub.visitAllowance.includedVisits,
              consumedVisits: activeSub.visitAllowance.consumedVisits,
              remainingVisits: activeSub.visitAllowance.remainingVisits,
              recentLedger: activeSub.visitAllowance.usageLedger,
            }
          : null,
      },
    });
  } catch (err) {
    next(err);
  }
}
