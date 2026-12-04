import { Request, Response } from "express";
import { prisma, isReadReplicaEnabled } from "../lib/prisma";
import { pingRedis } from "../lib/redis";

/**
 * GET /api/health
 * Lightweight health check verifying Express uptime, PostgreSQL, Redis, and read-replica status.
 */
export async function getHealth(req: Request, res: Response): Promise<void> {
  const [redisStatus] = await Promise.all([pingRedis()]);
  const readReplicaStatus = isReadReplicaEnabled() ? "enabled" : "disabled";

  const payload = {
    uptimeSeconds: Math.floor(process.uptime()),
    environment: process.env.NODE_ENV || "development",
    timestamp: new Date().toISOString(),
    redis: redisStatus,
    readReplica: readReplicaStatus,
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
