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

  it("GET /api/health returns 200 immediately without querying the database", async () => {
    mockPrisma.$queryRaw.mockRejectedValueOnce(new Error("Connection refused"));

    const res = await request(app).get("/api/health");

    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ok");
    expect(typeof res.body.uptime).toBe("number");
    expect(typeof res.body.timestamp).toBe("string");
    expect(Number.isNaN(Date.parse(res.body.timestamp))).toBe(false);
    expect(mockPrisma.$queryRaw).not.toHaveBeenCalled();
  });

  it("GET /api/health is exempted from API rate limiting", async () => {
    for (let i = 0; i < 35; i++) {
      const res = await request(app).get("/api/health");
      expect(res.status).toBe(200);
    }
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
