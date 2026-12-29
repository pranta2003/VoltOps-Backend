import { describe, it, expect, vi, beforeEach } from "vitest";
import request from "supertest";
import {
  TechnicianStatus,
  VerificationStatus,
  WorkOrderStatus,
} from "@prisma/client";

const mockPrisma = vi.hoisted(() => {
  process.env.JWT_SECRET = "test-secret-key-for-vitest";
  return {
    technicianProfile: {
      findMany: vi.fn(),
      count: vi.fn(),
    },
    serviceRequest: {
      findUnique: vi.fn(),
    },
    workOrder: {
      findUnique: vi.fn(),
    },
  };
});

vi.mock("../src/lib/prisma", () => ({
  prisma: mockPrisma,
}));

import { createApp } from "../src/app";
import { signToken } from "../src/utils/jwt";
import { CANONICAL_TRADES } from "../src/constants/trades";
import {
  PRIMARY_DEMO_ZONES,
  extractZoneFromAddress,
  normalizeZoneName,
  resolveZoneFromContext,
} from "../src/constants/zones";
import { deriveTechnicianAvailability } from "../src/services/availabilityService";
import { DEMO_SHARED_PASSWORD, DEMO_ZONE_ROSTER } from "../prisma/seedZones";

const app = createApp();

describe("Zone Helpers & Normalization (src/constants/zones.ts)", () => {
  it("normalizes Mirpur 1, Mirpur 2, Savar/EPZ, and preserves custom zones", () => {
    expect(normalizeZoneName("Mirpur 1")).toBe("Mirpur 1");
    expect(normalizeZoneName("mirpur-1")).toBe("Mirpur 1");
    expect(normalizeZoneName("Mirpur Section 1")).toBe("Mirpur 1");
    expect(normalizeZoneName("mirpur-2")).toBe("Mirpur 2");
    expect(normalizeZoneName("Section 2, Mirpur")).toBe("Mirpur 2");
    expect(normalizeZoneName("Savar EPZ")).toBe("Savar");
    expect(normalizeZoneName("Dhaka EPZ")).toBe("Savar");
    expect(normalizeZoneName("Dhaka")).toBe("Dhaka");
    expect(normalizeZoneName("Uttara Sector 7")).toBe("Uttara Sector 7");
    expect(normalizeZoneName("   ")).toBeNull();
  });

  it("extracts granular Mirpur 1 / Mirpur 2 before generic Dhaka from facilityAddress", () => {
    expect(
      extractZoneFromAddress("Plot 12, Sony Square Road, Mirpur 1, Dhaka")
    ).toBe("Mirpur 1");
    expect(
      extractZoneFromAddress("House 18, Stadium Area, Mirpur-2, Dhaka")
    ).toBe("Mirpur 2");
    expect(
      extractZoneFromAddress("Plot 42, Dhaka EPZ, Savar, Dhaka")
    ).toBe("Savar");
    expect(extractZoneFromAddress("House 5, Banani, Dhaka")).toBe("Dhaka");
  });

  it("resolves zone with precedence: explicit zone > facilityAddress > customerHub", () => {
    expect(
      resolveZoneFromContext({
        zone: "mirpur-2",
        facilityAddress: "Sony Square, Mirpur 1, Dhaka",
        customerHub: "Dhaka",
      })
    ).toBe("Mirpur 2");

    expect(
      resolveZoneFromContext({
        zone: null,
        facilityAddress: "Zoo Road Tower, Mirpur 1, Dhaka",
        customerHub: "Dhaka",
      })
    ).toBe("Mirpur 1");

    expect(
      resolveZoneFromContext({
        zone: null,
        facilityAddress: "Plot 9, Industrial Avenue",
        customerHub: "Dhaka",
      })
    ).toBe("Dhaka");
  });
});

describe("Live Availability Classification (deriveTechnicianAvailability)", () => {
  const futureDate = new Date("2028-12-31T00:00:00.000Z");
  const now = new Date("2026-12-28T06:00:00.000Z");

  it("marks technician with active ON_SITE work order as BUSY with activeWorkOrder payload", () => {
    const derived = deriveTechnicianAvailability(
      {
        id: "tech-1",
        userId: "user-1",
        employeeId: "TECH-M1-CCTV-01",
        branch: "Mirpur 1",
        currentArea: "Mirpur 1",
        department: "CCTV and security",
        status: TechnicianStatus.ON_JOB,
        verificationStatus: VerificationStatus.VERIFIED,
        licenseExpiryDate: futureDate,
        user: { id: "user-1", name: "Faisal Kabir", isActive: true },
        skills: [{ skill: { name: "CCTV and security" } }],
        workOrders: [
          {
            id: "wo-m1-cctv-1",
            orderNumber: "WO-M1-CCTV-01",
            category: "CCTV and security",
            status: WorkOrderStatus.ON_SITE,
            serviceRequest: {
              problemTitle: "Basement parking NVR channel 4-8 signal loss",
              facilityAddress: "Baghdad Shopping Complex, Mirpur 1, Dhaka",
              zone: "Mirpur 1",
            },
            customer: { companyName: "Mirpur 1 Commercial Plaza", hub: "Mirpur 1" },
          },
        ],
        leaveRequests: [],
      },
      now
    );

    expect(derived.item.status).toBe("BUSY");
    expect(derived.item.zone).toBe("Mirpur 1");
    expect(derived.item.trades).toEqual(["CCTV and security"]);
    expect(derived.item.activeWorkOrder).toEqual({
      id: "wo-m1-cctv-1",
      code: "WO-M1-CCTV-01",
      title: "Basement parking NVR channel 4-8 signal loss",
      location: "Baghdad Shopping Complex, Mirpur 1, Dhaka",
      status: "IN_PROGRESS",
    });
  });

  it("marks technician with an active approved leave today as ON_LEAVE", () => {
    const derived = deriveTechnicianAvailability(
      {
        id: "tech-leave",
        userId: "user-leave",
        employeeId: "TECH-M1-CCTV-04",
        branch: "Mirpur 1",
        currentArea: "Mirpur 1",
        department: "CCTV and security",
        status: TechnicianStatus.AVAILABLE,
        verificationStatus: VerificationStatus.VERIFIED,
        licenseExpiryDate: futureDate,
        user: { id: "user-leave", name: "OnLeave Tech", isActive: true },
        skills: [{ skill: { name: "CCTV and security" } }],
        workOrders: [],
        leaveRequests: [
          {
            id: "lr-1",
            startDate: new Date("2026-12-27T00:00:00.000Z"),
            endDate: new Date("2026-12-29T00:00:00.000Z"),
          },
        ],
      },
      now
    );

    expect(derived.item.status).toBe("ON_LEAVE");
    expect(derived.item.activeWorkOrder).toBeNull();
  });
});

describe("GET /api/technicians/availability API Contract", () => {
  const dispatcherToken = signToken({
    userId: "user-disp-1",
    email: "disp@voltops.test",
    role: "DISPATCHER",
  });
  const adminToken = signToken({
    userId: "user-admin-1",
    email: "admin@voltops.test",
    role: "ADMIN",
  });
  const customerToken = signToken({
    userId: "user-cust-1",
    email: "cust@voltops.test",
    role: "CUSTOMER",
  });

  const futureDate = new Date("2028-12-31T00:00:00.000Z");

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns exact zone + trade availability structure with 2 available, 1 busy, and recommendedTechnicianId", async () => {
    mockPrisma.technicianProfile.findMany.mockResolvedValue([
      {
        id: "prof-busy",
        userId: "u-busy",
        employeeId: "TECH-M1-CCTV-01",
        branch: "Mirpur 1",
        currentArea: "Mirpur 1",
        department: "CCTV and security",
        status: TechnicianStatus.ON_JOB,
        verificationStatus: VerificationStatus.VERIFIED,
        licenseExpiryDate: futureDate,
        user: { id: "u-busy", name: "Faisal Kabir", isActive: true },
        skills: [{ skill: { name: "CCTV and security" } }],
        certifications: [{ expiryDate: futureDate }],
        workOrders: [
          {
            id: "wo-1",
            orderNumber: "WO-M1-CCTV-01",
            category: "CCTV and security",
            status: WorkOrderStatus.ON_SITE,
            serviceRequest: {
              problemTitle: "Basement NVR signal loss",
              facilityAddress: "Mirpur 1",
              zone: "Mirpur 1",
            },
            customer: { companyName: "Mirpur 1 Plaza", hub: "Mirpur 1" },
          },
        ],
        leaveRequests: [],
      },
      {
        id: "prof-avail-1",
        userId: "u-avail-1",
        employeeId: "TECH-M1-CCTV-02",
        branch: "Mirpur 1",
        currentArea: "Mirpur 1",
        department: "CCTV and security",
        status: TechnicianStatus.AVAILABLE,
        verificationStatus: VerificationStatus.VERIFIED,
        licenseExpiryDate: futureDate,
        user: { id: "u-avail-1", name: "Rashedul Haque", isActive: true },
        skills: [{ skill: { name: "CCTV and security" } }],
        certifications: [{ expiryDate: futureDate }],
        workOrders: [],
        leaveRequests: [],
      },
      {
        id: "prof-avail-2",
        userId: "u-avail-2",
        employeeId: "TECH-M1-CCTV-03",
        branch: "Mirpur 1",
        currentArea: "Mirpur 1",
        department: "CCTV and security",
        status: TechnicianStatus.AVAILABLE,
        verificationStatus: VerificationStatus.VERIFIED,
        licenseExpiryDate: futureDate,
        user: { id: "u-avail-2", name: "Shafiqul Islam", isActive: true },
        skills: [{ skill: { name: "CCTV and security" } }],
        certifications: [{ expiryDate: futureDate }],
        workOrders: [],
        leaveRequests: [],
      },
    ]);

    const res = await request(app)
      .get("/api/technicians/availability")
      .query({ zone: "Mirpur 1", trade: "CCTV and security" })
      .set("Authorization", `Bearer ${dispatcherToken}`);

    expect(res.status).toBe(200);
    expect(res.body.zone).toBe("Mirpur 1");
    expect(res.body.trade).toBe("CCTV and security");
    expect(res.body.zones).toEqual(["Mirpur 1", "Mirpur 2"]);
    expect(res.body.summary).toEqual({
      totalCount: 3,
      availableCount: 2,
      busyCount: 1,
      onLeaveCount: 0,
    });
    expect(res.body.available).toHaveLength(2);
    expect(res.body.busy).toHaveLength(1);
    expect(res.body.onLeave).toEqual([]);
    expect(["prof-avail-1", "prof-avail-2"]).toContain(
      res.body.recommendedTechnicianId
    );
    expect(res.body.recommendedTechnicianId).toBe(res.body.available[0].id);

    expect(res.body.available[0]).toMatchObject({
      zone: "Mirpur 1",
      trades: ["CCTV and security"],
      status: "AVAILABLE",
      activeWorkOrder: null,
    });
    expect(typeof res.body.available[0].rating).toBe("number");

    expect(res.body.busy[0]).toMatchObject({
      id: "prof-busy",
      userId: "u-busy",
      name: "Faisal Kabir",
      zone: "Mirpur 1",
      trades: ["CCTV and security"],
      status: "BUSY",
      activeWorkOrder: {
        id: "wo-1",
        code: "WO-M1-CCTV-01",
        title: "Basement NVR signal loss",
        location: "Mirpur 1",
        status: "IN_PROGRESS",
      },
    });
  });

  it("allows optional zone and trade params for ADMIN and blocks CUSTOMER with 403", async () => {
    mockPrisma.technicianProfile.findMany.mockResolvedValue([]);

    const adminRes = await request(app)
      .get("/api/technicians/availability")
      .set("Authorization", `Bearer ${adminToken}`);

    expect(adminRes.status).toBe(200);
    expect(adminRes.body.zone).toBeNull();
    expect(adminRes.body.trade).toBeNull();
    expect(adminRes.body.zones).toEqual(["Mirpur 1", "Mirpur 2"]);
    expect(adminRes.body.recommendedTechnicianId).toBeNull();
    expect(adminRes.body.summary).toEqual({
      totalCount: 0,
      availableCount: 0,
      busyCount: 0,
      onLeaveCount: 0,
    });

    const customerRes = await request(app)
      .get("/api/technicians/availability")
      .query({ zone: "Mirpur 2" })
      .set("Authorization", `Bearer ${customerToken}`);

    expect(customerRes.status).toBe(403);
  });
});

describe("Demo Zone Roster Integrity (prisma/seedZones.ts)", () => {
  it("defines exactly 42 unique technicians (3 per trade in Mirpur 1 & Mirpur 2, 1 BUSY + 2 AVAILABLE)", () => {
    expect(DEMO_ZONE_ROSTER).toHaveLength(42);

    const uniqueEmails = new Set(DEMO_ZONE_ROSTER.map((t) => t.email));
    const uniqueEmpIds = new Set(DEMO_ZONE_ROSTER.map((t) => t.employeeId));
    const uniqueNames = new Set(DEMO_ZONE_ROSTER.map((t) => t.name));

    expect(uniqueEmails.size).toBe(42);
    expect(uniqueEmpIds.size).toBe(42);
    expect(uniqueNames.size).toBe(42);

    for (const zone of PRIMARY_DEMO_ZONES) {
      for (const trade of CANONICAL_TRADES) {
        const matches = DEMO_ZONE_ROSTER.filter(
          (t) => t.zone === zone && t.trade === trade
        );
        expect(matches).toHaveLength(3);
        expect(
          matches.filter((t) => t.initialStatus === TechnicianStatus.ON_JOB)
        ).toHaveLength(1);
        expect(
          matches.filter((t) => t.initialStatus === TechnicianStatus.AVAILABLE)
        ).toHaveLength(2);
      }
    }

    expect(DEMO_SHARED_PASSWORD).toBe("password123");
    const tanvir = DEMO_ZONE_ROSTER.find((t) => t.name === "Tanvir Ahmed");
    expect(tanvir).toMatchObject({
      zone: "Mirpur 1",
      trade: "Electrical and power systems",
      email: "tech.m1.elec.03@voltops.test",
      initialStatus: TechnicianStatus.AVAILABLE,
    });
  });
});
