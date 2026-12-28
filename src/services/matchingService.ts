import { PrismaClient, TechnicianStatus, WorkOrderStatus } from "@prisma/client";
import { resolveZoneFromContext } from "../constants/zones";

export interface MatchingCandidateInput {
  technicianId: string;
  userId: string;
  name: string;
  employeeId: string;
  branch: string;
  currentArea: string | null;
  status: TechnicianStatus;
  isActive: boolean;
  skills: string[];
  certifications: Array<{ name: string; expiryDate: Date }>;
  activeWorkOrdersCount: number;
}

export interface MatchingContext {
  requiredCategory: string;
  customerHub: string;
  facilityAddress?: string;
  zone?: string | null;
  requireValidCertification?: boolean;
  now?: Date;
}

export interface ScoreBreakdown {
  skillScore: number; // max 40
  proximityScore: number; // max 35
  workloadScore: number; // max 25
  totalScore: number; // 0 - 100
}

export interface RankedTechnicianCandidate {
  id: string;
  technicianId: string;
  userId: string;
  name: string;
  fullName: string;
  employeeId: string;
  branch: string;
  status: TechnicianStatus;
  verificationStatus?: string;
  skills: string[];
  trade: string;
  activeWorkOrdersCount: number;
  activeJobCount: number;
  activeJobs: number;
  etaMinutes: number;
  tier: string;
  score: number;
  matchScore: number;
  scoreBreakdown: ScoreBreakdown;
  explanation: string;
}

const ACTIVE_WORK_ORDER_STATUSES: WorkOrderStatus[] = [
  WorkOrderStatus.ASSIGNED,
  WorkOrderStatus.TRAVELLING,
  WorkOrderStatus.ON_SITE,
  WorkOrderStatus.WORK_COMPLETED_AWAITING_CONFIRMATION,
];

function normalize(value: string | null | undefined): string {
  return (value ?? "").trim().toLowerCase();
}

const STOP_WORDS = new Set([
  "and",
  "or",
  "the",
  "systems",
  "system",
  "services",
  "service",
  "maintenance",
  "repair",
  "work",
]);

function skillMatchesCategory(skill: string, requiredCategory: string): boolean {
  const s = normalize(skill);
  const req = normalize(requiredCategory);
  if (!s || !req) return false;
  if (s === req || s.includes(req) || req.includes(s)) return true;

  const reqTokens = req
    .split(/[\s,/&-]+/)
    .filter((t) => t.length >= 3 && !STOP_WORDS.has(t));
  const skillTokens = s
    .split(/[\s,/&-]+/)
    .filter((t) => t.length >= 3 && !STOP_WORDS.has(t));

  return reqTokens.some((rt) =>
    skillTokens.some((st) => st === rt || st.includes(rt) || rt.includes(st))
  );
}

export function isTechnicianEligible(
  candidate: MatchingCandidateInput,
  context: MatchingContext
): { eligible: boolean; reason?: string } {
  const now = context.now ?? new Date();

  if (!candidate.isActive) {
    return { eligible: false, reason: "Technician account is inactive." };
  }

  if (
    candidate.status === TechnicianStatus.ON_LEAVE ||
    candidate.status === TechnicianStatus.OFF_DUTY
  ) {
    return { eligible: false, reason: `Technician is currently ${candidate.status}.` };
  }

  const hasMatchingSkill = candidate.skills.some((skill) =>
    skillMatchesCategory(skill, context.requiredCategory)
  );
  if (!hasMatchingSkill) {
    return { eligible: false, reason: "Missing required canonical trade skill." };
  }

  if (context.requireValidCertification) {
    const hasValidCert = candidate.certifications.some(
      (cert) => cert.expiryDate.getTime() > now.getTime()
    );
    if (!hasValidCert) {
      return { eligible: false, reason: "No active/unexpired certification on file." };
    }
  }

  return { eligible: true };
}

export function scoreTechnicianCandidate(
  candidate: MatchingCandidateInput,
  context: MatchingContext
): ScoreBreakdown {
  const now = context.now ?? new Date();

  // 1. Skill proficiency (40%)
  const hasValidCert = candidate.certifications.some(
    (cert) => cert.expiryDate.getTime() > now.getTime()
  );
  const extraSkillsBonus = Math.min(4, Math.max(0, candidate.skills.length - 1) * 2);
  const certBonus = hasValidCert ? 4 : 0;
  const skillScore = Math.min(40, 32 + extraSkillsBonus + certBonus);

  // 2. Hub / Zone proximity (35%)
  const branchNorm = normalize(candidate.branch);
  const areaNorm = normalize(candidate.currentArea);
  const hubNorm = normalize(context.customerHub);
  const addressNorm = normalize(context.facilityAddress);
  const resolvedZoneNorm = normalize(
    resolveZoneFromContext({
      zone: context.zone,
      facilityAddress: context.facilityAddress,
      customerHub: context.customerHub,
    })
  );

  let proximityScore = 5;
  if (
    (branchNorm && hubNorm && branchNorm === hubNorm) ||
    (resolvedZoneNorm &&
      (areaNorm === resolvedZoneNorm || branchNorm === resolvedZoneNorm))
  ) {
    proximityScore = 35;
  } else if (
    (areaNorm && hubNorm && areaNorm.includes(hubNorm)) ||
    (branchNorm && addressNorm && addressNorm.includes(branchNorm)) ||
    (areaNorm && addressNorm && addressNorm.includes(areaNorm))
  ) {
    proximityScore = 20;
  }

  // 3. Workload balance (25%)
  const workloadScore = Math.max(0, 25 - candidate.activeWorkOrdersCount * 6);

  return {
    skillScore,
    proximityScore,
    workloadScore,
    totalScore: skillScore + proximityScore + workloadScore,
  };
}

export function buildAdvisoryExplanation(
  candidate: MatchingCandidateInput,
  context: MatchingContext,
  breakdown: ScoreBreakdown
): string {
  const hubMatchText =
    breakdown.proximityScore === 35
      ? `stationed in ${candidate.branch} hub (exact hub match with ${context.customerHub})`
      : breakdown.proximityScore === 20
      ? `operating near ${context.customerHub} from ${candidate.branch} hub`
      : `stationed in ${candidate.branch} hub (cross-hub dispatch to ${context.customerHub})`;

  const workloadText =
    candidate.activeWorkOrdersCount === 0
      ? "zero active work orders"
      : `${candidate.activeWorkOrdersCount} active work order${
          candidate.activeWorkOrdersCount === 1 ? "" : "s"
        }`;

  return (
    `Advisory match (${breakdown.totalScore}/100): ${candidate.name} holds the ` +
    `"${context.requiredCategory}" trade skill, is ${hubMatchText}, ` +
    `has ${workloadText}, and is currently ${candidate.status}. ` +
    `Dispatcher confirmation is required to assign.`
  );
}

/**
 * Pure deterministic ranking function over technician candidates.
 * Never auto-assigns; returns advisory ranked candidates only.
 */
export function rankTechnicianCandidates(
  candidates: MatchingCandidateInput[],
  context: MatchingContext
): RankedTechnicianCandidate[] {
  const ranked: RankedTechnicianCandidate[] = [];

  for (const candidate of candidates) {
    const eligibility = isTechnicianEligible(candidate, context);
    if (!eligibility.eligible) {
      continue;
    }

    const scoreBreakdown = scoreTechnicianCandidate(candidate, context);
    const explanation = buildAdvisoryExplanation(candidate, context, scoreBreakdown);

    const etaMinutes =
      scoreBreakdown.proximityScore === 35
        ? 25
        : scoreBreakdown.proximityScore === 20
        ? 40
        : 60;
    const tier =
      candidate.activeWorkOrdersCount === 0 ? "TIER_1_PREFERRED" : "TIER_2_ELIGIBLE";

    ranked.push({
      id: candidate.technicianId,
      technicianId: candidate.technicianId,
      userId: candidate.userId,
      name: candidate.name,
      fullName: candidate.name,
      employeeId: candidate.employeeId,
      branch: candidate.branch,
      status: candidate.status,
      skills: candidate.skills,
      trade: candidate.skills[0] ?? context.requiredCategory,
      activeWorkOrdersCount: candidate.activeWorkOrdersCount,
      activeJobCount: candidate.activeWorkOrdersCount,
      activeJobs: candidate.activeWorkOrdersCount,
      etaMinutes,
      tier,
      score: scoreBreakdown.totalScore,
      matchScore: scoreBreakdown.totalScore,
      scoreBreakdown,
      explanation,
    });
  }

  ranked.sort((a, b) => {
    if (b.scoreBreakdown.totalScore !== a.scoreBreakdown.totalScore) {
      return b.scoreBreakdown.totalScore - a.scoreBreakdown.totalScore;
    }
    if (a.activeWorkOrdersCount !== b.activeWorkOrdersCount) {
      return a.activeWorkOrdersCount - b.activeWorkOrdersCount;
    }
    return a.technicianId.localeCompare(b.technicianId);
  });

  return ranked;
}

export async function findMatchingTechniciansForWorkOrder(
  prisma: PrismaClient,
  workOrderId: string,
  options: { requireValidCertification?: boolean } = {}
) {
  const workOrder = await prisma.workOrder.findUnique({
    where: { id: workOrderId },
    include: {
      customer: { select: { hub: true } },
      serviceRequest: { select: { facilityAddress: true, zone: true } },
    },
  });

  if (!workOrder) {
    return null;
  }

  const technicians = await prisma.technicianProfile.findMany({
    where: {
      status: {
        notIn: [TechnicianStatus.ON_LEAVE, TechnicianStatus.OFF_DUTY],
      },
      user: { isActive: true },
    },
    include: {
      user: { select: { id: true, name: true, isActive: true } },
      skills: { include: { skill: { select: { name: true } } } },
      certifications: {
        include: { certification: { select: { name: true } } },
      },
      workOrders: {
        where: { status: { in: ACTIVE_WORK_ORDER_STATUSES } },
        select: { id: true },
      },
    },
  });

  const candidateInputs: MatchingCandidateInput[] = technicians.map((tech) => ({
    technicianId: tech.id,
    userId: tech.user.id,
    name: tech.user.name,
    employeeId: tech.employeeId,
    branch: tech.branch,
    currentArea: tech.currentArea,
    status: tech.status,
    isActive: tech.user.isActive,
    skills: tech.skills.map((s) => s.skill.name),
    certifications: tech.certifications.map((c) => ({
      name: c.certification.name,
      expiryDate: c.expiryDate,
    })),
    activeWorkOrdersCount: tech.workOrders.length,
  }));

  const context: MatchingContext = {
    requiredCategory: workOrder.category,
    customerHub: workOrder.customer.hub,
    facilityAddress: workOrder.serviceRequest.facilityAddress,
    zone: workOrder.serviceRequest.zone,
    requireValidCertification: options.requireValidCertification ?? false,
  };

  let candidates = rankTechnicianCandidates(candidateInputs, context);

  // Fallback: if no exact/keyword trade match exists among available technicians,
  // return available active technicians with a lower trade-match score so the
  // Dispatcher is never dead-ended.
  if (candidates.length === 0 && candidateInputs.length > 0) {
    const fallbackRanked: RankedTechnicianCandidate[] = [];
    for (const candidate of candidateInputs) {
      if (!candidate.isActive) continue;
      if (
        candidate.status === TechnicianStatus.ON_LEAVE ||
        candidate.status === TechnicianStatus.OFF_DUTY
      ) {
        continue;
      }
      const base = scoreTechnicianCandidate(candidate, context);
      const fallbackSkillScore = 10;
      const fallbackTotal =
        fallbackSkillScore + base.proximityScore + base.workloadScore;
      const scoreBreakdown: ScoreBreakdown = {
        skillScore: fallbackSkillScore,
        proximityScore: base.proximityScore,
        workloadScore: base.workloadScore,
        totalScore: fallbackTotal,
      };
      const etaMinutes =
        base.proximityScore === 35 ? 25 : base.proximityScore === 20 ? 40 : 60;
      fallbackRanked.push({
        id: candidate.technicianId,
        technicianId: candidate.technicianId,
        userId: candidate.userId,
        name: candidate.name,
        fullName: candidate.name,
        employeeId: candidate.employeeId,
        branch: candidate.branch,
        status: candidate.status,
        skills: candidate.skills,
        trade: candidate.skills[0] ?? workOrder.category,
        activeWorkOrdersCount: candidate.activeWorkOrdersCount,
        activeJobCount: candidate.activeWorkOrdersCount,
        activeJobs: candidate.activeWorkOrdersCount,
        etaMinutes,
        tier: "TIER_2_ELIGIBLE",
        score: fallbackTotal,
        matchScore: fallbackTotal,
        scoreBreakdown,
        explanation:
          `Fallback advisory match (${fallbackTotal}/100): ${candidate.name} is ${candidate.status} ` +
          `in ${candidate.branch} hub (cross-trade fallback for "${workOrder.category}").`,
      });
    }
    fallbackRanked.sort((a, b) => b.score - a.score);
    candidates = fallbackRanked;
  }

  return {
    workOrderId: workOrder.id,
    orderNumber: workOrder.orderNumber,
    category: workOrder.category,
    customerHub: workOrder.customer.hub,
    candidates,
  };
}
