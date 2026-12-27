import { CANONICAL_TRADES, CanonicalTrade } from "./trades";

export const PRICING_CURRENCY = "BDT" as const;
export const PRICING_VAT_RATE = 0.05 as const;
export const INSPECTION_FEE_BDT = 350 as const;
export const REWORK_WARRANTY_DAYS = 7 as const;

export type PlanCode = "PLAN_A" | "PLAN_B" | "PLAN_C" | "PLAN_D";

export type BillingModel =
  | "PAY_AS_YOU_GO"
  | "AMC_SUBSCRIPTION"
  | "PRIORITY_SLA"
  | "ENTERPRISE_CUSTOM";

export interface HybridPlanDefinition {
  code: PlanCode;
  slug: string;
  aliases: string[];
  name: string;
  tagline: string;
  billingModel: BillingModel;
  monthlyPriceBdt: number | null;
  vatRate: number;
  monthlyTotalWithVatBdt: number | null;
  inspectionFeeBdt: number;
  coverageWindow: string;
  includedVisits: number | null;
  preventiveCheckupsPerMonth: number | null;
  arrivalSlaMinutes: number | null;
  slaSummary: string;
  flatRateDiscountPercent: number;
  supportsSelfCheckout: boolean;
  requiresPaymentGateway: boolean;
  tradesCovered: readonly CanonicalTrade[];
  highlights: string[];
}

export interface FairBillingRule {
  id: "FLAT_RATE_STANDARD" | "CAPPED_QUOTE_COMPLEX" | "SEVEN_DAY_REWORK";
  title: string;
  summary: string;
  inspectionFeeBdt?: number;
  reworkWarrantyDays?: number;
}

export type PriceBookServiceGroup =
  | "Electrical"
  | "Generator"
  | "HVAC/AC"
  | "CCTV/Security"
  | "Access Control"
  | "Plumbing"
  | "IT/Network"
  | "IT Support"
  | "Facility Maintenance";

export interface FlatRateTaskItem {
  code: string;
  serviceGroup: PriceBookServiceGroup;
  trade: CanonicalTrade;
  taskName: string;
  description: string;
  flatRateBdt: number;
  amcDiscountedBdt: number;
  partsIncluded: false;
  warrantyDays: number;
}

export const HYBRID_PLANS: readonly HybridPlanDefinition[] = [
  {
    code: "PLAN_A",
    slug: "pay-as-you-go",
    aliases: [
      "plan_a",
      "plan-a",
      "pay-as-you-go",
      "pay_as_you_go",
      "payg",
      "on-demand",
      "ondemand",
      "8hr",
      "8hr-daily",
      "8-hour-daily",
      "12hr",
      "12hr-standard",
    ],
    name: "Pay-As-You-Go (On-Demand)",
    tagline: "Zero monthly commitment — pay only when you book a certified technician.",
    billingModel: "PAY_AS_YOU_GO",
    monthlyPriceBdt: 0,
    vatRate: PRICING_VAT_RATE,
    monthlyTotalWithVatBdt: 0,
    inspectionFeeBdt: INSPECTION_FEE_BDT,
    coverageWindow: "08:00–17:00",
    includedVisits: null,
    preventiveCheckupsPerMonth: 0,
    arrivalSlaMinutes: null,
    slaSummary: "On-Demand Scheduling (08:00–17:00)",
    flatRateDiscountPercent: 0,
    supportsSelfCheckout: true,
    requiresPaymentGateway: false,
    tradesCovered: CANONICAL_TRADES,
    highlights: [
      "৳0/month — no recurring commitment",
      "৳350 fixed inspection/visit fee + Standard Flat-Rate Task Price + extra parts",
      "08:00–17:00 scheduled technician dispatch across all 7 trades",
      "7-Day Free Rework warranty on the same issue",
    ],
  },
  {
    code: "PLAN_B",
    slug: "office-care",
    aliases: [
      "plan_b",
      "plan-b",
      "office-care",
      "office_care",
      "amc",
      "monthly-amc",
      "24hr",
      "standard",
      "247-standard",
      "24-7-standard",
    ],
    name: "Office Care (Monthly AMC)",
    tagline: "Predictable monthly facility upkeep with preventive checkups and flat-rate savings.",
    billingModel: "AMC_SUBSCRIPTION",
    monthlyPriceBdt: 3500,
    vatRate: PRICING_VAT_RATE,
    monthlyTotalWithVatBdt: 3675,
    inspectionFeeBdt: 0,
    coverageWindow: "08:00–17:00",
    includedVisits: 4,
    preventiveCheckupsPerMonth: 1,
    arrivalSlaMinutes: null,
    slaSummary: "08:00–17:00 Scheduled Window (1 Preventive Checkup/mo)",
    flatRateDiscountPercent: 10,
    supportsSelfCheckout: true,
    requiresPaymentGateway: true,
    tradesCovered: CANONICAL_TRADES,
    highlights: [
      "৳3,500/month (+5% VAT = ৳3,675/month)",
      "1 Preventive Checkup/month + 4 standard service visits/cycle",
      "10% discount on all Flat-Rate Price Book tasks",
      "08:00–17:00 coverage across all 7 commercial trades",
    ],
  },
  {
    code: "PLAN_C",
    slug: "priority-sla",
    aliases: [
      "plan_c",
      "plan-c",
      "priority-sla",
      "priority_sla",
      "priority",
      "247-priority",
      "24-7-priority",
    ],
    name: "24/7 Priority SLA",
    tagline: "Round-the-clock emergency response with a 30–40 min physical arrival SLA.",
    billingModel: "PRIORITY_SLA",
    monthlyPriceBdt: 8000,
    vatRate: PRICING_VAT_RATE,
    monthlyTotalWithVatBdt: 8400,
    inspectionFeeBdt: 0,
    coverageWindow: "24/7",
    includedVisits: 8,
    preventiveCheckupsPerMonth: 2,
    arrivalSlaMinutes: 40,
    slaSummary: "30–40 Minute Emergency Arrival SLA (24/7)",
    flatRateDiscountPercent: 0,
    supportsSelfCheckout: true,
    requiresPaymentGateway: true,
    tradesCovered: CANONICAL_TRADES,
    highlights: [
      "৳8,000/month (+5% VAT = ৳8,400/month)",
      "30–40 min guaranteed emergency physical arrival SLA",
      "2 Preventive Checkups/month + 8 service visits/cycle",
      "24/7 emergency priority dispatch across all 7 trades",
    ],
  },
  {
    code: "PLAN_D",
    slug: "enterprise-custom",
    aliases: [
      "plan_d",
      "plan-d",
      "enterprise-custom",
      "enterprise_custom",
      "enterprise",
      "custom",
      "custom-coverage",
    ],
    name: "Enterprise Custom",
    tagline: "Tailored SLA, preventive schedules, and multi-facility scaling for large operations.",
    billingModel: "ENTERPRISE_CUSTOM",
    monthlyPriceBdt: null,
    vatRate: PRICING_VAT_RATE,
    monthlyTotalWithVatBdt: null,
    inspectionFeeBdt: 0,
    coverageWindow: "Custom",
    includedVisits: null,
    preventiveCheckupsPerMonth: null,
    arrivalSlaMinutes: null,
    slaSummary: "Custom Enterprise SLA",
    flatRateDiscountPercent: 0,
    supportsSelfCheckout: false,
    requiresPaymentGateway: false,
    tradesCovered: CANONICAL_TRADES,
    highlights: [
      "Custom Quote tailored to facility count and shift operations",
      "Custom physical arrival SLA & dedicated technician pods",
      "Tailored preventive maintenance schedule & visit allowance",
      "Multi-facility consolidated invoicing across all 7 trades",
    ],
  },
] as const;

export const HYBRID_PLANS_BY_CODE: Record<PlanCode, HybridPlanDefinition> = {
  PLAN_A: HYBRID_PLANS[0],
  PLAN_B: HYBRID_PLANS[1],
  PLAN_C: HYBRID_PLANS[2],
  PLAN_D: HYBRID_PLANS[3],
};

export const PLAN_BASE_PRICE_BY_CODE: Record<PlanCode, number | null> = {
  PLAN_A: 0,
  PLAN_B: 3500,
  PLAN_C: 8000,
  PLAN_D: null,
};

const PLAN_ALIAS_MAP: Record<string, HybridPlanDefinition> = {};
for (const plan of HYBRID_PLANS) {
  PLAN_ALIAS_MAP[plan.code.toLowerCase()] = plan;
  PLAN_ALIAS_MAP[plan.slug.toLowerCase()] = plan;
  for (const alias of plan.aliases) {
    PLAN_ALIAS_MAP[alias.toLowerCase()] = plan;
  }
}

export function resolvePlanTier(rawPlan: string): HybridPlanDefinition | null {
  if (!rawPlan) return null;
  const key = rawPlan.trim().toLowerCase();
  return PLAN_ALIAS_MAP[key] ?? null;
}

export function getPlanSlaLabel(
  planCode: string,
  arrivalSlaMinutes?: number | null,
  slaSummary?: string | null
): string {
  if (slaSummary && slaSummary.trim().length > 0) {
    return slaSummary;
  }
  if (planCode === "PLAN_C") {
    return "30–40 Minute Emergency Arrival SLA (24/7)";
  }
  if (planCode === "PLAN_B") {
    return "08:00–17:00 Scheduled Window (1 Preventive Checkup/mo)";
  }
  if (planCode === "PLAN_A") {
    return "On-Demand Scheduling (08:00–17:00)";
  }
  if (typeof arrivalSlaMinutes === "number" && arrivalSlaMinutes > 0) {
    return `${arrivalSlaMinutes}-Minute Physical Arrival SLA`;
  }
  return "Custom Enterprise SLA";
}

export const FAIR_BILLING_POLICY: readonly FairBillingRule[] = [
  {
    id: "FLAT_RATE_STANDARD",
    title: "Standard Repairs — Flat-Rate Price Book",
    summary:
      "Fixed BDT labor price per standard task regardless of whether the repair takes 10 minutes or 2 hours. Spare parts (if any) are billed transparently at cost.",
  },
  {
    id: "CAPPED_QUOTE_COMPLEX",
    title: "Complex Jobs — ৳350 Inspection + Upfront Capped Quote",
    summary:
      "Non-standard or multi-component faults start with a fixed ৳350 inspection/visit fee and receive a written upfront capped quote before any repair work begins.",
    inspectionFeeBdt: INSPECTION_FEE_BDT,
  },
  {
    id: "SEVEN_DAY_REWORK",
    title: "Quality Guarantee — 7-Day Free Rework",
    summary:
      "If the exact same fault recurs within 7 calendar days of job sign-off, VoltOps dispatches a certified technician for rework at ৳0 labor charge.",
    reworkWarrantyDays: REWORK_WARRANTY_DAYS,
  },
] as const;

export const FLAT_RATE_PRICE_BOOK: readonly FlatRateTaskItem[] = [
  {
    code: "ELEC-01",
    serviceGroup: "Electrical",
    trade: "Electrical and power systems",
    taskName: "MCB / RCCB breaker replacement (up to 63A)",
    description: "Safe isolation, faulty breaker removal, replacement installation, and load continuity check.",
    flatRateBdt: 600,
    amcDiscountedBdt: 540,
    partsIncluded: false,
    warrantyDays: REWORK_WARRANTY_DAYS,
  },
  {
    code: "ELEC-02",
    serviceGroup: "Electrical",
    trade: "Electrical and power systems",
    taskName: "Distribution board (DB) thermal check & loose lug tightening",
    description: "Busbar inspection, thermal hotspot check, terminal lug re-torquing, and phase balance verification.",
    flatRateBdt: 800,
    amcDiscountedBdt: 720,
    partsIncluded: false,
    warrantyDays: REWORK_WARRANTY_DAYS,
  },
  {
    code: "GEN-01",
    serviceGroup: "Generator",
    trade: "Electrical and power systems",
    taskName: "Standby generator battery, coolant & AVR diagnostic service",
    description: "Cranking battery voltage check, coolant level/leak inspection, AVR output test, and test run.",
    flatRateBdt: 1500,
    amcDiscountedBdt: 1350,
    partsIncluded: false,
    warrantyDays: REWORK_WARRANTY_DAYS,
  },
  {
    code: "GEN-02",
    serviceGroup: "Generator",
    trade: "Electrical and power systems",
    taskName: "ATS (Auto Transfer Switch) contactor testing & relay reset",
    description: "Mains-to-generator failover simulation, contactor cleaning, and timer/relay calibration.",
    flatRateBdt: 1200,
    amcDiscountedBdt: 1080,
    partsIncluded: false,
    warrantyDays: REWORK_WARRANTY_DAYS,
  },
  {
    code: "HVAC-01",
    serviceGroup: "HVAC/AC",
    trade: "AC, HVAC, and cooling",
    taskName: "Split AC (1.5–2 Ton) jet-wash servicing & drainage flush",
    description: "Indoor/outdoor coil jet-wash, filter sanitization, condensate drain flush, and airflow check.",
    flatRateBdt: 900,
    amcDiscountedBdt: 810,
    partsIncluded: false,
    warrantyDays: REWORK_WARRANTY_DAYS,
  },
  {
    code: "HVAC-02",
    serviceGroup: "HVAC/AC",
    trade: "AC, HVAC, and cooling",
    taskName: "AC capacitor replacement & cooling pressure check",
    description: "Compressor/fan capacitor testing and replacement plus suction pressure and vent-temp verification.",
    flatRateBdt: 1100,
    amcDiscountedBdt: 990,
    partsIncluded: false,
    warrantyDays: REWORK_WARRANTY_DAYS,
  },
  {
    code: "CCTV-01",
    serviceGroup: "CCTV/Security",
    trade: "CCTV and security",
    taskName: "IP/HD camera fault diagnosis, BNC/RJ45 re-termination & focus",
    description: "Power/signal check, connector re-crimping, lens cleaning, and viewing angle alignment.",
    flatRateBdt: 650,
    amcDiscountedBdt: 585,
    partsIncluded: false,
    warrantyDays: REWORK_WARRANTY_DAYS,
  },
  {
    code: "CCTV-02",
    serviceGroup: "CCTV/Security",
    trade: "CCTV and security",
    taskName: "NVR/DVR HDD health check & remote viewing reconfiguration",
    description: "Storage SMART diagnostics, retention schedule check, and mobile/desktop viewer reconnection.",
    flatRateBdt: 850,
    amcDiscountedBdt: 765,
    partsIncluded: false,
    warrantyDays: REWORK_WARRANTY_DAYS,
  },
  {
    code: "ACC-01",
    serviceGroup: "Access Control",
    trade: "CCTV and security",
    taskName: "Biometric / RFID door lock alignment & power-supply reset",
    description: "EM lock strike alignment, exit button test, backup PSU inspection, and controller sync check.",
    flatRateBdt: 950,
    amcDiscountedBdt: 855,
    partsIncluded: false,
    warrantyDays: REWORK_WARRANTY_DAYS,
  },
  {
    code: "PLMB-01",
    serviceGroup: "Plumbing",
    trade: "Plumbing and water systems",
    taskName: "Commercial sink/toilet flush valve or angle-stop replacement",
    description: "Shut-off, faulty valve removal, Teflon-sealed replacement, and pressure leak test.",
    flatRateBdt: 550,
    amcDiscountedBdt: 495,
    partsIncluded: false,
    warrantyDays: REWORK_WARRANTY_DAYS,
  },
  {
    code: "PLMB-02",
    serviceGroup: "Plumbing",
    trade: "Plumbing and water systems",
    taskName: "Pressure pump air-lock clearing & float switch calibration",
    description: "Pump priming, air-lock bleed, pressure switch cut-in/cut-out tuning, and dry-run check.",
    flatRateBdt: 850,
    amcDiscountedBdt: 765,
    partsIncluded: false,
    warrantyDays: REWORK_WARRANTY_DAYS,
  },
  {
    code: "NET-01",
    serviceGroup: "IT/Network",
    trade: "Internet, networking, and hardware",
    taskName: "Cat6/fiber patch troubleshooting & router/switch port recovery",
    description: "Cable continuity test, RJ45 re-termination, switch port verification, and link speed test.",
    flatRateBdt: 750,
    amcDiscountedBdt: 675,
    partsIncluded: false,
    warrantyDays: REWORK_WARRANTY_DAYS,
  },
  {
    code: "NET-02",
    serviceGroup: "IT/Network",
    trade: "Internet, networking, and hardware",
    taskName: "Office Wi-Fi Access Point mount, PoE check & SSID tuning",
    description: "Ceiling/wall AP mounting, PoE injector/switch power verification, and channel overlap tuning.",
    flatRateBdt: 900,
    amcDiscountedBdt: 810,
    partsIncluded: false,
    warrantyDays: REWORK_WARRANTY_DAYS,
  },
  {
    code: "IT-01",
    serviceGroup: "IT Support",
    trade: "IT and software support",
    taskName: "Workstation OS/printer/network-share troubleshooting (per unit)",
    description: "Driver repair, office printer spooler fix, shared drive mapping, and basic startup diagnostics.",
    flatRateBdt: 700,
    amcDiscountedBdt: 630,
    partsIncluded: false,
    warrantyDays: REWORK_WARRANTY_DAYS,
  },
  {
    code: "FAC-01",
    serviceGroup: "Facility Maintenance",
    trade: "Facility maintenance",
    taskName: "Commercial door closer, hinge, or ceiling-tile/fixture repair",
    description: "Hydraulic door closer adjustment/swap, hinge tightening, or suspended ceiling tile/fixture fix.",
    flatRateBdt: 600,
    amcDiscountedBdt: 540,
    partsIncluded: false,
    warrantyDays: REWORK_WARRANTY_DAYS,
  },
] as const;

export function getDefaultFlatRateItemForTrade(trade: string): FlatRateTaskItem {
  const exact = FLAT_RATE_PRICE_BOOK.find((item) => item.trade === trade);
  return exact ?? FLAT_RATE_PRICE_BOOK[0];
}
