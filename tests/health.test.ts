import { describe, it, expect, vi, beforeEach } from "vitest";
import request from "supertest";

const mockPrisma = vi.hoisted(() => {
  process.env.JWT_SECRET = "test-secret-key-for-vitest";
  return {
    $queryRaw: vi.fn(),
  };
});

vi.mock("@prisma/client", async () => {
  const actual = await vi.importActual<typeof import("@prisma/client")>("@prisma/client");
  return {
    ...actual,
    PrismaClient: function () {
      return mockPrisma;
    },
  };
});

import { createApp } from "../src/app";

const app = createApp();

describe("Stage 4 — Health Check & OpenAPI Docs", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("GET / returns 200 with service metadata, health, and docs links", async () => {
    const res = await request(app).get("/");

    expect(res.status).toBe(200);
    expect(res.body.service).toBe("VoltOps Backend API");
    expect(res.body.status).toBe("running");
    expect(res.body.health).toBe("/api/health");
    expect(res.body.docs).toBe("/api/docs");
    expect(res.body.openApiJson).toBe("/api/docs.json");
  });

  it("GET /api/health returns 200 with database: connected when $queryRaw succeeds", async () => {
    mockPrisma.$queryRaw.mockResolvedValueOnce([{ "?column?": 1 }]);

    const res = await request(app).get("/api/health");

    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ok");
    expect(res.body.database).toBe("connected");
    expect(typeof res.body.uptimeSeconds).toBe("number");
    expect(res.body.environment).toBeDefined();
    expect(res.body.timestamp).toBeDefined();
  });

  it("GET /api/health returns 503 with database: disconnected when $queryRaw throws", async () => {
    mockPrisma.$queryRaw.mockRejectedValueOnce(new Error("Connection refused"));

    const res = await request(app).get("/api/health");

    expect(res.status).toBe(503);
    expect(res.body.status).toBe("degraded");
    expect(res.body.database).toBe("disconnected");
    expect(typeof res.body.uptimeSeconds).toBe("number");
  });

  it("GET /api/docs.json returns 200 with OpenAPI 3.0.3 spec and documented paths", async () => {
    const res = await request(app).get("/api/docs.json");

    expect(res.status).toBe(200);
    expect(res.body.openapi).toBe("3.0.3");
    expect(res.body.info?.title).toBe("VoltOps Backend API");
    expect(res.body.paths).toBeDefined();
    expect(res.body.paths["/api/health"]).toBeDefined();
    expect(res.body.paths["/api/auth/login"]).toBeDefined();
    expect(res.body.paths["/api/work-orders"]).toBeDefined();
  });
});
