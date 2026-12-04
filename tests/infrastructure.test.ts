import { describe, it, expect, vi, beforeEach } from "vitest";
import express from "express";
import request from "supertest";

const mockPrisma = vi.hoisted(() => {
  process.env.JWT_SECRET = "test-secret-key-for-vitest";
  delete process.env.REDIS_URL;
  delete process.env.DATABASE_REPLICA_URL;

  return {
    $queryRaw: vi.fn().mockResolvedValue([{ "?column?": 1 }]),
    user: { findUnique: vi.fn() },
  };
});

vi.mock("../src/lib/prisma", () => ({
  prisma: mockPrisma,
  isReadReplicaEnabled: () => Boolean(process.env.DATABASE_REPLICA_URL?.trim()),
}));

import { getCache, setCache, deleteCache, pingRedis } from "../src/lib/redis";
import { extractClientIp, createRateLimiter } from "../src/middleware/rateLimit";
import { cloudflareMiddleware } from "../src/middleware/cloudflare";
import { createApp } from "../src/app";

describe("Stage 6: Production Infrastructure", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.$queryRaw.mockResolvedValue([{ "?column?": 1 }]);
  });

  describe("Redis graceful fallback", () => {
    it("returns null on getCache and 'disabled' on pingRedis when REDIS_URL is unset", async () => {
      await expect(setCache("sub:cust-1", { plan: "PLAN_B" }, 60)).resolves.toBeUndefined();
      await expect(getCache("sub:cust-1")).resolves.toBeNull();
      await expect(deleteCache("sub:cust-1")).resolves.toBeUndefined();
      await expect(pingRedis()).resolves.toBe("disabled");
    });
  });

  describe("Cloudflare IP extraction & Cache-Control middleware", () => {
    it("prioritizes CF-Connecting-IP over X-Forwarded-For and req.ip", () => {
      const reqWithCf = {
        headers: {
          "cf-connecting-ip": "203.0.113.42",
          "x-forwarded-for": "198.51.100.10, 10.0.0.1",
        },
        ip: "127.0.0.1",
      } as unknown as express.Request;

      expect(extractClientIp(reqWithCf)).toBe("203.0.113.42");

      const reqWithXff = {
        headers: {
          "x-forwarded-for": "198.51.100.10, 10.0.0.1",
        },
        ip: "127.0.0.1",
      } as unknown as express.Request;

      expect(extractClientIp(reqWithXff)).toBe("198.51.100.10");
    });

    it("attaches req.clientIp and sets appropriate Cache-Control headers", async () => {
      const miniApp = express();
      miniApp.use(cloudflareMiddleware);
      miniApp.get("/", (req, res) => {
        res.json({ ip: req.clientIp });
      });
      miniApp.get("/api/docs.json", (req, res) => {
        res.json({ docs: true });
      });
      miniApp.get("/api/private", (req, res) => {
        res.json({ ip: req.clientIp });
      });

      const rootRes = await request(miniApp)
        .get("/")
        .set("CF-Connecting-IP", "203.0.113.99");
      expect(rootRes.status).toBe(200);
      expect(rootRes.body.ip).toBe("203.0.113.99");
      expect(rootRes.headers["cache-control"]).toContain("public");

      const docsRes = await request(miniApp).get("/api/docs.json");
      expect(docsRes.status).toBe(200);
      expect(docsRes.headers["cache-control"]).toContain("public");

      const apiRes = await request(miniApp).get("/api/private");
      expect(apiRes.status).toBe(200);
      expect(apiRes.headers["cache-control"]).toBe("no-store");
    });
  });

  describe("Rate limiter (in-memory fallback)", () => {
    it("allows requests up to max and returns 429 afterwards keyed by CF-Connecting-IP", async () => {
      const miniApp = express();
      miniApp.use(
        createRateLimiter({
          windowMs: 60_000,
          max: 2,
          keyPrefix: "test-rl",
        })
      );
      miniApp.get("/ping", (_req, res) => res.json({ ok: true }));

      const r1 = await request(miniApp).get("/ping").set("CF-Connecting-IP", "198.51.100.5");
      const r2 = await request(miniApp).get("/ping").set("CF-Connecting-IP", "198.51.100.5");
      const r3 = await request(miniApp).get("/ping").set("CF-Connecting-IP", "198.51.100.5");
      const rOtherIp = await request(miniApp).get("/ping").set("CF-Connecting-IP", "198.51.100.6");

      expect(r1.status).toBe(200);
      expect(r2.status).toBe(200);
      expect(r3.status).toBe(429);
      expect(r3.headers["retry-after"]).toBeDefined();
      expect(rOtherIp.status).toBe(200);
    });
  });

  describe("GET /api/health", () => {
    it("includes redis and readReplica fields", async () => {
      const app = createApp();
      const res = await request(app).get("/api/health");

      expect(res.status).toBe(200);
      expect(res.body.status).toBe("ok");
      expect(res.body.database).toBe("connected");
      expect(res.body.redis).toBe("disabled");
      expect(res.body.readReplica).toBe("disabled");
      expect(res.headers["cache-control"]).toBe("no-store");
    });
  });
});
