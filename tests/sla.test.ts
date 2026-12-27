import { describe, it, expect } from "vitest";
import { computeSlaDeadline, evaluateArrivalSla } from "../src/services/slaService";

describe("Track B — Server-Side SLA Engine", () => {
  const baseStart = new Date("2026-12-04T10:00:00.000Z");

  it("returns null deadline for PLAN_A (Pay-As-You-Go)", () => {
    const deadline = computeSlaDeadline({
      planCode: "PLAN_A",
      slaStartAt: baseStart,
    });
    expect(deadline).toBeNull();
  });

  it("returns null deadline for PLAN_B (Office Care AMC scheduled window)", () => {
    const deadline = computeSlaDeadline({
      planCode: "PLAN_B",
      slaStartAt: baseStart,
    });
    expect(deadline).toBeNull();
  });

  it("computes +40 minutes ceiling deadline for PLAN_C (30–40 min Priority SLA)", () => {
    const deadline = computeSlaDeadline({
      planCode: "PLAN_C",
      slaStartAt: baseStart,
    });
    expect(deadline?.toISOString()).toBe("2026-12-04T10:40:00.000Z");
  });

  it("uses customArrivalSlaMinutes for PLAN_D and returns null if undefined", () => {
    const customDeadline = computeSlaDeadline({
      planCode: "PLAN_D",
      slaStartAt: baseStart,
      customArrivalSlaMinutes: 15,
    });
    expect(customDeadline?.toISOString()).toBe("2026-12-04T10:15:00.000Z");

    const nullDeadline = computeSlaDeadline({
      planCode: "PLAN_D",
      slaStartAt: baseStart,
      customArrivalSlaMinutes: null,
    });
    expect(nullDeadline).toBeNull();
  });

  it("evaluates arrival SLA as met, breached, or null", () => {
    const deadline = new Date("2026-12-04T10:40:00.000Z");

    expect(evaluateArrivalSla(new Date("2026-12-04T10:35:00.000Z"), deadline)).toBe(true);
    expect(evaluateArrivalSla(new Date("2026-12-04T10:40:00.000Z"), deadline)).toBe(true);
    expect(evaluateArrivalSla(new Date("2026-12-04T10:41:00.000Z"), deadline)).toBe(false);
    expect(evaluateArrivalSla(new Date("2026-12-04T10:41:00.000Z"), null)).toBeNull();
  });
});
