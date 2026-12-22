import { Request, Response } from "express";

/**
 * GET /api/health
 * Fast, zero-dependency health check returning process uptime and timestamp.
 */
export function getHealth(_req: Request, res: Response): void {
  res.status(200).json({
    status: "ok",
    uptime: process.uptime(),
    timestamp: new Date().toISOString(),
  });
}
