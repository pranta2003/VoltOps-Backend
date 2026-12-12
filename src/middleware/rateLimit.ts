import { Request, Response, NextFunction } from "express";
import { getRedisClient } from "../lib/redis";

export interface RateLimitOptions {
  windowMs: number;
  max: number;
  keyPrefix: string;
}

interface MemoryEntry {
  count: number;
  resetAt: number;
}

/**
 * Extract client IP prioritizing Cloudflare's CF-Connecting-IP header,
 * then X-Forwarded-For, then Express req.ip.
 */
export function extractClientIp(req: Request): string {
  const cfIp = req.headers["cf-connecting-ip"];
  if (typeof cfIp === "string" && cfIp.trim()) {
    return cfIp.trim();
  }
  if (Array.isArray(cfIp) && cfIp[0]?.trim()) {
    return cfIp[0].trim();
  }

  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.trim()) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  if (Array.isArray(forwarded) && forwarded[0]?.trim()) {
    const first = forwarded[0].split(",")[0]?.trim();
    if (first) return first;
  }

  return req.ip || req.socket?.remoteAddress || "unknown";
}

/**
 * Fixed-window rate limiter backed by Redis (INCR + EXPIRE) when connected,
 * with automatic fallback to an in-memory Map when Redis is disabled or unavailable.
 */
export function createRateLimiter(options: RateLimitOptions) {
  const { windowMs, max, keyPrefix } = options;
  const windowSeconds = Math.max(1, Math.ceil(windowMs / 1000));
  const memoryStore = new Map<string, MemoryEntry>();

  return async function rateLimitMiddleware(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    const clientIp = extractClientIp(req);
    const key = `rl:${keyPrefix}:${clientIp}`;

    const redis = getRedisClient();
    if (redis && redis.status === "ready") {
      try {
        const count = await redis.incr(key);
        if (count === 1) {
          await redis.expire(key, windowSeconds);
        }

        const remaining = Math.max(0, max - count);
        res.setHeader("X-RateLimit-Limit", String(max));
        res.setHeader("X-RateLimit-Remaining", String(remaining));

        if (count > max) {
          res.setHeader("Retry-After", String(windowSeconds));
          res.status(429).json({
            error: "Too many requests, please try again later.",
          });
          return;
        }

        next();
        return;
      } catch {
        // Fall back to in-memory store if Redis command fails
      }
    }

    // In-memory fallback
    if (
      req.path === "/api/health" ||
      req.path === "/health" ||
      req.originalUrl.startsWith("/api/health")
    ) {
      next();
      return;
    }

    const now = Date.now();
    const existing = memoryStore.get(key);

    if (!existing || now > existing.resetAt) {
      memoryStore.set(key, { count: 1, resetAt: now + windowMs });
      res.setHeader("X-RateLimit-Limit", String(max));
      res.setHeader("X-RateLimit-Remaining", String(Math.max(0, max - 1)));
      next();
      return;
    }

    existing.count += 1;
    const remaining = Math.max(0, max - existing.count);
    res.setHeader("X-RateLimit-Limit", String(max));
    res.setHeader("X-RateLimit-Remaining", String(remaining));

    if (existing.count > max) {
      const retryAfterSec = Math.max(
        1,
        Math.ceil((existing.resetAt - now) / 1000)
      );
      res.setHeader("Retry-After", String(retryAfterSec));
      res.status(429).json({
        error: "Too many requests, please try again later.",
      });
      return;
    }

    next();
  };
}

export function createAuthRateLimiter() {
  return createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 30,
    keyPrefix: "auth",
  });
}

export function createApiRateLimiter() {
  return createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 600,
    keyPrefix: "api",
  });
}
