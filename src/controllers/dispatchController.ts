import { Request, Response, NextFunction } from "express";
import { PrismaClient } from "@prisma/client";
import { findMatchingTechniciansForWorkOrder } from "../services/matchingService";

const prisma = new PrismaClient();

export async function getWorkOrderMatchCandidates(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { workOrderId } = req.params;
    const requireValidCertification =
      req.query.requireValidCertification === "true";

    const result = await findMatchingTechniciansForWorkOrder(
      prisma,
      workOrderId,
      { requireValidCertification }
    );

    if (!result) {
      return res.status(404).json({ error: "Work order not found." });
    }

    return res.json({
      ...result,
      data: result.candidates,
      advisoryOnly: true,
    });
  } catch (err) {
    next(err);
  }
}
