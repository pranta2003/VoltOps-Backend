export interface SlaComputationInput {
  planCode: string;
  slaStartAt: Date;
  customArrivalSlaMinutes?: number | null;
  planArrivalSlaMinutes?: number | null;
}

const PLAN_DEFAULT_SLA_MINUTES: Record<string, number | null> = {
  PLAN_A: null,
  PLAN_B: null,
  PLAN_C: 40,
};

/**
 * Computes the server-side arrival SLA deadline based on the customer's active plan.
 * - PLAN_A (Pay-As-You-Go): null (08:00–17:00 on-demand scheduling, no emergency arrival SLA)
 * - PLAN_B (Office Care AMC): null (08:00–17:00 scheduled window, no emergency arrival timer)
 * - PLAN_C (24/7 Priority SLA): slaStartAt + 40 minutes (30–40 min emergency arrival SLA ceiling)
 * - PLAN_D (Enterprise Custom): slaStartAt + customArrivalSlaMinutes (or null if not defined)
 */
export function computeSlaDeadline(input: SlaComputationInput): Date | null {
  const { planCode, slaStartAt, customArrivalSlaMinutes, planArrivalSlaMinutes } = input;

  let slaMinutes: number | null = null;

  if (planCode === "PLAN_D") {
    slaMinutes =
      typeof customArrivalSlaMinutes === "number" && customArrivalSlaMinutes > 0
        ? customArrivalSlaMinutes
        : null;
  } else if (planCode in PLAN_DEFAULT_SLA_MINUTES) {
    slaMinutes = PLAN_DEFAULT_SLA_MINUTES[planCode];
  } else if (typeof planArrivalSlaMinutes === "number" && planArrivalSlaMinutes > 0) {
    slaMinutes = planArrivalSlaMinutes;
  }

  if (slaMinutes === null) {
    return null;
  }

  return new Date(slaStartAt.getTime() + slaMinutes * 60_000);
}

/**
 * Evaluates whether technician arrival met the server-computed SLA deadline.
 * Returns null if no SLA deadline applies (e.g. PLAN_A or unnegotiated PLAN_D).
 */
export function evaluateArrivalSla(
  arrivedAt: Date | null | undefined,
  slaDeadline: Date | null | undefined
): boolean | null {
  if (!arrivedAt || !slaDeadline) {
    return null;
  }
  return arrivedAt.getTime() <= slaDeadline.getTime();
}
