import { describe, it, expect } from "vitest";
import { TechnicianStatus } from "@prisma/client";
import {
  MatchingCandidateInput,
  rankTechnicianCandidates,
} from "../src/services/matchingService";

describe("Track B — Deterministic Technician Matching Engine", () => {
  const now = new Date("2026-12-04T10:00:00.000Z");
  const futureDate = new Date("2027-06-01T00:00:00.000Z");
  const pastDate = new Date("2025-01-01T00:00:00.000Z");

  const baseCandidates: MatchingCandidateInput[] = [
    {
      technicianId: "tech-leave",
      userId: "u-1",
      name: "Leave Tech",
      employeeId: "EMP-01",
      branch: "Dhaka",
      currentArea: "Dhaka",
      status: TechnicianStatus.ON_LEAVE,
      isActive: true,
      skills: ["Electrical and power systems"],
      certifications: [{ name: "ABC License", expiryDate: futureDate }],
      activeWorkOrdersCount: 0,
    },
    {
      technicianId: "tech-offduty",
      userId: "u-2",
      name: "OffDuty Tech",
      employeeId: "EMP-02",
      branch: "Dhaka",
      currentArea: "Dhaka",
      status: TechnicianStatus.OFF_DUTY,
      isActive: true,
      skills: ["Electrical and power systems"],
      certifications: [{ name: "ABC License", expiryDate: futureDate }],
      activeWorkOrdersCount: 0,
    },
    {
      technicianId: "tech-wrong-trade",
      userId: "u-3",
      name: "Plumbing Tech",
      employeeId: "EMP-03",
      branch: "Dhaka",
      currentArea: "Dhaka",
      status: TechnicianStatus.AVAILABLE,
      isActive: true,
      skills: ["Plumbing and water systems"],
      certifications: [{ name: "Plumbing Cert", expiryDate: futureDate }],
      activeWorkOrdersCount: 0,
    },
    {
      technicianId: "tech-cross-hub",
      userId: "u-4",
      name: "Cross Hub Tech",
      employeeId: "EMP-04",
      branch: "Chittagong",
      currentArea: "Agrabad",
      status: TechnicianStatus.AVAILABLE,
      isActive: true,
      skills: ["Electrical and power systems"],
      certifications: [{ name: "ABC License", expiryDate: futureDate }],
      activeWorkOrdersCount: 0,
    },
    {
      technicianId: "tech-busy-dhaka",
      userId: "u-5",
      name: "Busy Dhaka Tech",
      employeeId: "EMP-05",
      branch: "Dhaka",
      currentArea: "Mirpur",
      status: TechnicianStatus.ON_JOB,
      isActive: true,
      skills: ["Electrical and power systems"],
      certifications: [{ name: "ABC License", expiryDate: futureDate }],
      activeWorkOrdersCount: 3,
    },
    {
      technicianId: "tech-best-dhaka",
      userId: "u-6",
      name: "Best Dhaka Tech",
      employeeId: "EMP-06",
      branch: "Dhaka",
      currentArea: "Savar",
      status: TechnicianStatus.AVAILABLE,
      isActive: true,
      skills: ["Electrical and power systems", "Facility maintenance"],
      certifications: [{ name: "ABC License", expiryDate: futureDate }],
      activeWorkOrdersCount: 0,
    },
  ];

  it("excludes ON_LEAVE, OFF_DUTY, and non-matching trade technicians", () => {
    const ranked = rankTechnicianCandidates(baseCandidates, {
      requiredCategory: "Electrical and power systems",
      customerHub: "Dhaka",
      now,
    });

    const ids = ranked.map((c) => c.technicianId);
    expect(ids).not.toContain("tech-leave");
    expect(ids).not.toContain("tech-offduty");
    expect(ids).not.toContain("tech-wrong-trade");
    expect(ids).toEqual(["tech-best-dhaka", "tech-busy-dhaka", "tech-cross-hub"]);
  });

  it("enforces certification validity when requireValidCertification is true", () => {
    const expiredCandidate: MatchingCandidateInput = {
      technicianId: "tech-expired",
      userId: "u-7",
      name: "Expired Cert Tech",
      employeeId: "EMP-07",
      branch: "Dhaka",
      currentArea: "Dhaka",
      status: TechnicianStatus.AVAILABLE,
      isActive: true,
      skills: ["Electrical and power systems"],
      certifications: [{ name: "ABC License", expiryDate: pastDate }],
      activeWorkOrdersCount: 0,
    };

    const ranked = rankTechnicianCandidates([expiredCandidate], {
      requiredCategory: "Electrical and power systems",
      customerHub: "Dhaka",
      requireValidCertification: true,
      now,
    });

    expect(ranked).toHaveLength(0);
  });

  it("produces deterministic 40/35/25 score breakdown and advisory explanation", () => {
    const ranked = rankTechnicianCandidates(baseCandidates, {
      requiredCategory: "Electrical and power systems",
      customerHub: "Dhaka",
      now,
    });

    const top = ranked[0];
    expect(top.technicianId).toBe("tech-best-dhaka");
    expect(top.scoreBreakdown).toEqual({
      skillScore: 38,
      proximityScore: 35,
      workloadScore: 25,
      totalScore: 98,
    });
    expect(top.explanation).toContain("Dispatcher confirmation is required");
  });

  it("awards full 35 proximity points for exact Mirpur 1 zone match over Mirpur 2", () => {
    const mirpurCandidates: MatchingCandidateInput[] = [
      {
        technicianId: "tech-m2",
        userId: "u-m2",
        name: "Mirpur 2 Tech",
        employeeId: "TECH-M2-CCTV-02",
        branch: "Mirpur 2",
        currentArea: "Mirpur 2",
        status: TechnicianStatus.AVAILABLE,
        isActive: true,
        skills: ["CCTV and security"],
        certifications: [{ name: "CCTV Cert", expiryDate: futureDate }],
        activeWorkOrdersCount: 0,
      },
      {
        technicianId: "tech-m1",
        userId: "u-m1",
        name: "Mirpur 1 Tech",
        employeeId: "TECH-M1-CCTV-02",
        branch: "Mirpur 1",
        currentArea: "Mirpur 1",
        status: TechnicianStatus.AVAILABLE,
        isActive: true,
        skills: ["CCTV and security"],
        certifications: [{ name: "CCTV Cert", expiryDate: futureDate }],
        activeWorkOrdersCount: 0,
      },
    ];

    const ranked = rankTechnicianCandidates(mirpurCandidates, {
      requiredCategory: "CCTV and security",
      customerHub: "Dhaka",
      facilityAddress: "Sony Square Commercial Complex, Mirpur 1, Dhaka",
      zone: "Mirpur 1",
      now,
    });

    expect(ranked[0].technicianId).toBe("tech-m1");
    expect(ranked[0].scoreBreakdown.proximityScore).toBe(35);
    expect(ranked[1].technicianId).toBe("tech-m2");
    expect(ranked[1].scoreBreakdown.proximityScore).toBe(5);
  });
});
