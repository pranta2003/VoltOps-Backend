import { Request, Response } from "express";
import { prisma, isReadReplicaEnabled } from "../lib/prisma";
import { pingRedis } from "../lib/redis";

const REDIS_PING_TIMEOUT_MS = 2000;
const DB_PING_TIMEOUT_MS = 3000;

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

async function pingDatabaseWithTimeout(): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      prisma.$queryRaw`SELECT 1`,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("DB ping timeout")), DB_PING_TIMEOUT_MS);
      }),
    ]);
    return true;
  } catch {
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * GET /api/health
 * Lightweight health check verifying Express uptime, PostgreSQL, Redis, and read-replica status.
 */
export async function getHealth(req: Request, res: Response): Promise<void> {
  const [redisStatus, dbConnected] = await Promise.all([
    pingRedisWithTimeout(),
    pingDatabaseWithTimeout(),
  ]);
  const readReplicaStatus = isReadReplicaEnabled() ? "enabled" : "disabled";

  const payload = {
    uptimeSeconds: Math.floor(process.uptime()),
    environment: process.env.NODE_ENV || "development",
    timestamp: new Date().toISOString(),
    redis: redisStatus,
    readReplica: readReplicaStatus,
  };

  if (dbConnected) {
    res.status(200).json({
      status: "ok",
      database: "connected",
      ...payload,
    });
  } else {
    res.status(503).json({
      status: "degraded",
      database: "disconnected",
      ...payload,
    });
  }
}
