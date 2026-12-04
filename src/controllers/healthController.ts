import { Request, Response } from "express";
import { prisma } from "../lib/prisma";

/**
 * GET /api/health
 * Lightweight health check verifying Express uptime and PostgreSQL connectivity.
 */
export async function getHealth(req: Request, res: Response): Promise<void> {
  const payload = {
    uptimeSeconds: Math.floor(process.uptime()),
    environment: process.env.NODE_ENV || "development",
    timestamp: new Date().toISOString(),
  };

  try {
    await prisma.$queryRaw`SELECT 1`;
    res.status(200).json({
      status: "ok",
      database: "connected",
      ...payload,
    });
  } catch {
    res.status(503).json({
      status: "degraded",
      database: "disconnected",
      ...payload,
    });
  }
}
