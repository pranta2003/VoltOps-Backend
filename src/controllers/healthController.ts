import { Request, Response } from "express";
import { prisma, isReadReplicaEnabled } from "../lib/prisma";
import { pingRedis } from "../lib/redis";

const REDIS_PING_TIMEOUT_MS = 2000;

async function pingRedisWithTimeout(): Promise<
  "connected" | "disabled" | "disconnected"
> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      pingRedis(),
      new Promise<"disconnected">((resolve) => {
        timer = setTimeout(() => resolve("disconnected"), REDIS_PING_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * GET /api/health
 * Lightweight health check verifying Express uptime, PostgreSQL, Redis, and read-replica status.
 */
export async function getHealth(req: Request, res: Response): Promise<void> {
  const [redisStatus] = await Promise.all([pingRedisWithTimeout()]);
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
