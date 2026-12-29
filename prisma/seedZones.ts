import {
  PrismaClient,
  Role,
  ServiceRequestPriority,
  ServiceRequestStatus,
  SubscriptionStatus,
  TechnicianStatus,
  TechnicianVerificationStatus,
  VerificationStatus,
  WorkOrderStatus,
  AssignmentAction,
} from "@prisma/client";
import bcrypt from "bcryptjs";
import { CANONICAL_TRADES, CanonicalTrade } from "../src/constants/trades";
import { HYBRID_PLANS_BY_CODE } from "../src/constants/pricingCatalog";
import { PRIMARY_DEMO_ZONES, PrimaryDemoZone } from "../src/constants/zones";

export const DEMO_SHARED_PASSWORD = "password123";

export interface DemoTradeConfig {
  code: string;
  trade: CanonicalTrade;
  designationLead: string;
  designationSenior: string;
  designationField: string;
  certificationName: string;
  issuingAuthority: string;
}

export const DEMO_TRADE_CONFIGS: DemoTradeConfig[] = [
  {
    code: "ELEC",
    trade: CANONICAL_TRADES[0], // "Electrical and power systems"
    designationLead: "Lead Electrical Technician",
    designationSenior: "Senior Electrical Technician",
    designationField: "Electrical Field Technician",
    certificationName: "ABC Electrical Supervisor License",
    issuingAuthority: "Electrical Licensing Board (ELB) Bangladesh",
  },
  {
    code: "HVAC",
    trade: CANONICAL_TRADES[1], // "AC, HVAC, and cooling"
    designationLead: "Lead HVAC Technician",
    designationSenior: "Senior HVAC Specialist",
    designationField: "Cooling & AC Field Technician",
    certificationName: "Commercial HVAC & Refrigeration Certificate",
    issuingAuthority: "BTEB HVAC Engineering Board",
  },
  {
    code: "CCTV",
    trade: CANONICAL_TRADES[2], // "CCTV and security"
    designationLead: "Lead CCTV & Security Technician",
    designationSenior: "Senior Security Systems Engineer",
    designationField: "Surveillance Field Technician",
    certificationName: "IP Surveillance & Access Security Certification",
    issuingAuthority: "Bangladesh Security Systems Council",
  },
  {
    code: "NETW",
    trade: CANONICAL_TRADES[3], // "Internet, networking, and hardware"
    designationLead: "Lead Network Field Engineer",
    designationSenior: "Senior Fiber & Switching Technician",
    designationField: "Network Hardware Technician",
    certificationName: "Enterprise Network & Fiber Cabling License",
    issuingAuthority: "BTRC / BTEB Networking Directorate",
  },
  {
    code: "ITSP",
    trade: CANONICAL_TRADES[4], // "IT and software support"
    designationLead: "Lead IT Support Specialist",
    designationSenior: "Senior Systems Support Engineer",
    designationField: "Workstation Support Technician",
    certificationName: "Enterprise IT Systems & Endpoint Support Cert",
    issuingAuthority: "Bangladesh Computer Council (BCC)",
  },
  {
    code: "PLMB",
    trade: CANONICAL_TRADES[5], // "Plumbing and water systems"
    designationLead: "Lead Plumbing Technician",
    designationSenior: "Senior Water & Pump Specialist",
    designationField: "Commercial Plumbing Technician",
    certificationName: "Commercial Plumbing & Pump Systems License",
    issuingAuthority: "DWASA / BTEB Sanitary Board",
  },
  {
    code: "FACM",
    trade: CANONICAL_TRADES[6], // "Facility maintenance"
    designationLead: "Lead Facility Technician",
    designationSenior: "Senior Building Maintenance Tech",
    designationField: "Facility Operations Technician",
    certificationName: "Building Facility & Civil Maintenance Cert",
    issuingAuthority: "PWD Facility Operations Board",
  },
];

export interface DemoZoneCustomerConfig {
  zone: PrimaryDemoZone;
  zoneCode: "M1" | "M2";
  email: string;
  contactName: string;
  companyName: string;
  phone: string;
  address: string;
}

export const DEMO_ZONE_CUSTOMERS: DemoZoneCustomerConfig[] = [
  {
    zone: "Mirpur 1",
    zoneCode: "M1",
    email: "mirpur1.client@voltops.test",
    contactName: "Farhana Yasmin",
    companyName: "Mirpur 1 Commercial Plaza",
    phone: "+880-1712-101001",
    address: "Plot 12, Sony Square Road, Mirpur 1, Dhaka",
  },
  {
    zone: "Mirpur 2",
    zoneCode: "M2",
    email: "mirpur2.client@voltops.test",
    contactName: "Mahbubur Rahman",
    companyName: "Mirpur 2 Tech & Diagnostics Hub",
    phone: "+880-1712-202002",
    address: "House 18, Stadium Commercial Area, Mirpur 2, Dhaka",
  },
];

const NAMES_BY_ZONE_AND_TRADE: Record<
  PrimaryDemoZone,
  Record<string, [string, string, string]>
> = {
  "Mirpur 1": {
    ELEC: ["Kamrul Islam", "Mahmudul Hasan", "Tanvir Ahmed"],
    HVAC: ["Ashraful Alam", "Sajjad Hossain", "Naimur Rahman"],
    CCTV: ["Faisal Kabir", "Rashedul Haque", "Shafiqul Islam"],
    NETW: ["Mehedi Hasan", "Tariqul Islam", "Ariful Haque"],
    ITSP: ["Sakibul Alam", "Nafis Chowdhury", "Farhan Sadik"],
    PLMB: ["Mizanur Rahman", "Jahidul Islam", "Habibur Rahman"],
    FACM: ["Monirul Islam", "Delwar Hossain", "Rubel Mia"],
  },
  "Mirpur 2": {
    ELEC: ["Shariful Islam", "Nazmul Huda", "Rakibul Hasan"],
    HVAC: ["Imran Hossain", "Towhidul Islam", "Rezaul Karim"],
    CCTV: ["Masud Rana", "Sumon Mia", "Saiful Islam"],
    NETW: ["Fahim Faisal", "Zobayer Ahmed", "Shakhawat Hossain"],
    ITSP: ["Tanjim Rahman", "Asif Mahmud", "Rifat Karim"],
    PLMB: ["Belal Hossain", "Alamin Sheikh", "Nurul Amin"],
    FACM: ["Mostafizur Rahman", "Sirajul Islam", "Babul Akter"],
  },
};

const ACTIVE_JOBS_BY_ZONE_AND_TRADE: Record<
  PrimaryDemoZone,
  Record<
    string,
    { title: string; description: string; address: string; priority: ServiceRequestPriority }
  >
> = {
  "Mirpur 1": {
    ELEC: {
      title: "Main MDB feeder breaker tripping under peak load",
      description: "250A MCCB on floor 3 distribution board trips during midday chiller startup.",
      address: "Sony Square Commercial Complex, Mirpur 1, Dhaka",
      priority: ServiceRequestPriority.HIGH,
    },
    HVAC: {
      title: "Central VRF compressor overheating alarm",
      description: "Outdoor VRF condenser unit #2 displaying high discharge pressure error.",
      address: "Zoo Road Diagnostic Tower, Mirpur 1, Dhaka",
      priority: ServiceRequestPriority.HIGH,
    },
    CCTV: {
      title: "Basement parking NVR channel 4-8 signal loss",
      description: "Five PoE IP cameras in basement zone lost feed after power switchover.",
      address: "Baghdad Shopping Complex, Mirpur 1, Dhaka",
      priority: ServiceRequestPriority.MEDIUM,
    },
    NETW: {
      title: "Core fiber uplink packet loss on Floor 5 switch",
      description: "Intermittent 18% packet drop across office VLANs on aggregation switch.",
      address: "Mazar Road Corporate Center, Mirpur 1, Dhaka",
      priority: ServiceRequestPriority.HIGH,
    },
    ITSP: {
      title: "POS billing workstations failing domain sync",
      description: "Four reception & billing terminals unable to authenticate to local print/ERP server.",
      address: "Section 1 Medical Plaza, Mirpur 1, Dhaka",
      priority: ServiceRequestPriority.MEDIUM,
    },
    PLMB: {
      title: "Booster pump pressure drop on overhead tank riser",
      description: "Automatic float controller and pressure pump cycling rapidly on rooftop line.",
      address: "Darus Salam Commercial Arcade, Mirpur 1, Dhaka",
      priority: ServiceRequestPriority.HIGH,
    },
    FACM: {
      title: "Main lobby glass entrance hydraulic closer leaking",
      description: "Floor-spring door closer misaligned causing entrance door to slam shut.",
      address: "Plot 12, Sony Square Road, Mirpur 1, Dhaka",
      priority: ServiceRequestPriority.MEDIUM,
    },
  },
  "Mirpur 2": {
    ELEC: {
      title: "ATS changeover contactor chattering during generator test",
      description: "Automatic transfer switch panel requires coil inspection and phase balancing.",
      address: "Stadium Commercial Center, Mirpur 2, Dhaka",
      priority: ServiceRequestPriority.URGENT,
    },
    HVAC: {
      title: "Diagnostic lab precision AC cooling failure",
      description: "Pathology lab split cassette unit blowing ambient air; capacitor suspected.",
      address: "Heart Foundation Link Road Tower, Mirpur 2, Dhaka",
      priority: ServiceRequestPriority.HIGH,
    },
    CCTV: {
      title: "Main entrance biometric access & dome camera offline",
      description: "Access control power supply flickering and lobby dome camera unreachable.",
      address: "Commerce College Road Tech Hub, Mirpur 2, Dhaka",
      priority: ServiceRequestPriority.MEDIUM,
    },
    NETW: {
      title: "Dual-WAN Mikrotik failover router port flapping",
      description: "Secondary ISP fiber interface drops every 5 minutes affecting VoIP calls.",
      address: "Block C Software Park, Mirpur 2, Dhaka",
      priority: ServiceRequestPriority.HIGH,
    },
    ITSP: {
      title: "Accounting server backup NAS drive warning",
      description: "RAID array degraded alert on office NAS; urgent workstation backup verification.",
      address: "Mirpur 2 Bus Stand Business Tower, Mirpur 2, Dhaka",
      priority: ServiceRequestPriority.MEDIUM,
    },
    PLMB: {
      title: "Floor 4 washroom concealed flush valve leakage",
      description: "Continuous water leakage from commercial washroom manifold shutoff line.",
      address: "House 18, Stadium Commercial Area, Mirpur 2, Dhaka",
      priority: ServiceRequestPriority.MEDIUM,
    },
    FACM: {
      title: "Conference floor false ceiling grid & LED panel repair",
      description: "Moisture-warped ceiling tiles and two recessed LED fixtures need replacement.",
      address: "Section 2 Executive Suites, Mirpur 2, Dhaka",
      priority: ServiceRequestPriority.LOW,
    },
  },
};

export interface DemoTechnicianSeedSpec {
  zone: PrimaryDemoZone;
  zoneCode: "M1" | "M2";
  tradeCode: string;
  trade: CanonicalTrade;
  slot: 1 | 2 | 3;
  name: string;
  email: string;
  employeeId: string;
  designation: string;
  licenseNumber: string;
  issuingAuthority: string;
  certificationName: string;
  initialStatus: TechnicianStatus;
}

export function buildDemoZoneRoster(): DemoTechnicianSeedSpec[] {
  const specs: DemoTechnicianSeedSpec[] = [];

  for (const zone of PRIMARY_DEMO_ZONES) {
    const zoneCode: "M1" | "M2" = zone === "Mirpur 1" ? "M1" : "M2";
    for (const tradeCfg of DEMO_TRADE_CONFIGS) {
      const names = NAMES_BY_ZONE_AND_TRADE[zone][tradeCfg.code];
      const designations = [
        tradeCfg.designationLead,
        tradeCfg.designationSenior,
        tradeCfg.designationField,
      ];

      ([1, 2, 3] as const).forEach((slot, idx) => {
        const slotStr = `0${slot}`;
        specs.push({
          zone,
          zoneCode,
          tradeCode: tradeCfg.code,
          trade: tradeCfg.trade,
          slot,
          name: names[idx],
          email: `tech.${zoneCode.toLowerCase()}.${tradeCfg.code.toLowerCase()}.${slotStr}@voltops.test`,
          employeeId: `TECH-${zoneCode}-${tradeCfg.code}-${slotStr}`,
          designation: designations[idx],
          licenseNumber: `BD-${tradeCfg.code}-${zoneCode}-2026-${slotStr}`,
          issuingAuthority: tradeCfg.issuingAuthority,
          certificationName: tradeCfg.certificationName,
          initialStatus:
            slot === 1 ? TechnicianStatus.ON_JOB : TechnicianStatus.AVAILABLE,
        });
      });
    }
  }

  return specs;
}

export const DEMO_ZONE_ROSTER = buildDemoZoneRoster();

export interface SeedDemoZoneOptions {
  adminId?: string;
  dispatcherId?: string;
  passwordHash?: string;
}

export interface SeedDemoZoneResult {
  techniciansSeeded: number;
  activeWorkOrdersSeeded: number;
  byZone: Record<
    PrimaryDemoZone,
    { total: number; available: number; busy: number; activeWorkOrders: number }
  >;
}

export async function seedDemoZoneRoster(
  prisma: PrismaClient,
  options: SeedDemoZoneOptions = {}
): Promise<SeedDemoZoneResult> {
  const passwordHash =
    options.passwordHash ?? (await bcrypt.hash(DEMO_SHARED_PASSWORD, 10));

  // Resolve existing Admin & Dispatcher without altering them (or create if missing)
  let adminId = options.adminId;
  if (!adminId) {
    const admin = await prisma.user.upsert({
      where: { email: "admin@voltops.test" },
      update: {},
      create: {
        name: "Ayesha Admin",
        email: "admin@voltops.test",
        password: passwordHash,
        role: Role.ADMIN,
      },
      select: { id: true },
    });
    adminId = admin.id;
  }

  let dispatcherId = options.dispatcherId;
  if (!dispatcherId) {
    const dispatcher = await prisma.user.upsert({
      where: { email: "dispatcher@voltops.test" },
      update: {},
      create: {
        name: "Rafiq Dispatcher",
        email: "dispatcher@voltops.test",
        password: passwordHash,
        role: Role.DISPATCHER,
      },
      select: { id: true },
    });
    dispatcherId = dispatcher.id;
  }

  // 1. Upsert all 7 CANONICAL_TRADES into skills
  const skillByTrade = new Map<CanonicalTrade, { id: string }>();
  for (const trade of CANONICAL_TRADES) {
    const skill = await prisma.skill.upsert({
      where: { name: trade },
      update: {},
      create: { name: trade },
      select: { id: true },
    });
    skillByTrade.set(trade, skill);
  }

  // 2. Upsert 7 trade certifications
  const certByName = new Map<string, { id: string }>();
  for (const cfg of DEMO_TRADE_CONFIGS) {
    const cert = await prisma.certification.upsert({
      where: { name: cfg.certificationName },
      update: {},
      create: { name: cfg.certificationName },
      select: { id: true },
    });
    certByName.set(cfg.certificationName, cert);
  }

  // 3. Ensure PLAN_C exists for Mirpur demo customer accounts (non-destructive)
  const planCDef = HYBRID_PLANS_BY_CODE.PLAN_C;
  const planC = await prisma.coveragePlan.upsert({
    where: { code: "PLAN_C" },
    update: {},
    create: {
      code: planCDef.code,
      name: planCDef.name,
      coverageWindow: planCDef.coverageWindow,
      includedVisits: planCDef.includedVisits,
      arrivalSlaMinutes: planCDef.arrivalSlaMinutes,
      billingModel: planCDef.billingModel,
      monthlyPriceBdt: planCDef.monthlyPriceBdt,
      inspectionFeeBdt: planCDef.inspectionFeeBdt,
      preventiveCheckupsPerMonth: planCDef.preventiveCheckupsPerMonth ?? 2,
      flatRateDiscountPercent: planCDef.flatRateDiscountPercent,
      slaSummary: planCDef.slaSummary,
      isActive: true,
    },
    select: { id: true },
  });

  // 4. Upsert 2 dedicated Mirpur demo customers (leaving Savar/EPZ customer untouched)
  const now = new Date();
  const periodStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const periodEnd = new Date(periodStart);
  periodEnd.setMonth(periodEnd.getMonth() + 1);

  const customerProfileByZone = new Map<PrimaryDemoZone, { id: string }>();
  for (const custCfg of DEMO_ZONE_CUSTOMERS) {
    const user = await prisma.user.upsert({
      where: { email: custCfg.email },
      update: {},
      create: {
        name: custCfg.contactName,
        email: custCfg.email,
        password: passwordHash,
        role: Role.CUSTOMER,
        isActive: true,
      },
      select: { id: true },
    });

    const profile = await prisma.customerProfile.upsert({
      where: { userId: user.id },
      update: {},
      create: {
        userId: user.id,
        companyName: custCfg.companyName,
        contactPerson: custCfg.contactName,
        phone: custCfg.phone,
        address: custCfg.address,
        hub: custCfg.zone,
      },
      select: { id: true },
    });

    const existingSub = await prisma.customerSubscription.findFirst({
      where: { customerId: profile.id, status: SubscriptionStatus.ACTIVE },
      select: { id: true },
    });
    if (!existingSub) {
      await prisma.customerSubscription.create({
        data: {
          customerId: profile.id,
          planId: planC.id,
          status: SubscriptionStatus.ACTIVE,
          startDate: periodStart,
          renewalDate: periodEnd,
          currentPeriodStart: periodStart,
          currentPeriodEnd: periodEnd,
          visitAllowance: {
            create: {
              periodStart,
              periodEnd,
              includedVisits: 20,
              consumedVisits: 7,
              remainingVisits: 13,
            },
          },
        },
      });
    }

    customerProfileByZone.set(custCfg.zone, profile);
  }

  // 5. Upsert 42 verified technicians + 14 active in-progress work orders (slot 01)
  const twoYearsFromNow = new Date(now);
  twoYearsFromNow.setFullYear(twoYearsFromNow.getFullYear() + 2);
  const slaDeadline = new Date(now.getTime() + 40 * 60 * 1000);

  let techniciansSeeded = 0;
  let activeWorkOrdersSeeded = 0;

  for (const spec of DEMO_ZONE_ROSTER) {
    const techUser = await prisma.user.upsert({
      where: { email: spec.email },
      update: {
        name: spec.name,
        password: passwordHash,
        role: Role.TECHNICIAN,
        isActive: true,
      },
      create: {
        name: spec.name,
        email: spec.email,
        password: passwordHash,
        role: Role.TECHNICIAN,
        isActive: true,
      },
      select: { id: true },
    });

    const techProfile = await prisma.technicianProfile.upsert({
      where: { employeeId: spec.employeeId },
      update: {
        branch: spec.zone,
        currentArea: spec.zone,
        department: spec.trade,
        designation: spec.designation,
        verificationStatus: VerificationStatus.VERIFIED,
        verifiedBy: adminId,
        licenseNumber: spec.licenseNumber,
        issuingAuthority: spec.issuingAuthority,
        licenseExpiryDate: twoYearsFromNow,
      },
      create: {
        userId: techUser.id,
        employeeId: spec.employeeId,
        branch: spec.zone,
        currentArea: spec.zone,
        department: spec.trade,
        designation: spec.designation,
        status: spec.initialStatus,
        verificationStatus: VerificationStatus.VERIFIED,
        verifiedAt: now,
        verifiedBy: adminId,
        verificationNotes: `Verified ${spec.zone} ${spec.trade} specialist.`,
        licenseNumber: spec.licenseNumber,
        issuingAuthority: spec.issuingAuthority,
        licenseExpiryDate: twoYearsFromNow,
      },
      select: { id: true, status: true },
    });
    techniciansSeeded += 1;

    // Link canonical trade skill idempotently
    const skill = skillByTrade.get(spec.trade)!;
    await prisma.technicianSkill.upsert({
      where: {
        technicianProfileId_skillId: {
          technicianProfileId: techProfile.id,
          skillId: skill.id,
        },
      },
      update: {},
      create: {
        technicianProfileId: techProfile.id,
        skillId: skill.id,
      },
    });

    // Link valid future certification idempotently
    const cert = certByName.get(spec.certificationName)!;
    await prisma.technicianCertification.upsert({
      where: {
        technicianProfileId_certificationId: {
          technicianProfileId: techProfile.id,
          certificationId: cert.id,
        },
      },
      update: {
        expiryDate: twoYearsFromNow,
      },
      create: {
        technicianProfileId: techProfile.id,
        certificationId: cert.id,
        expiryDate: twoYearsFromNow,
      },
    });

    // Idempotent VERIFIED TechnicianVerification record
    const existingVer = await prisma.technicianVerification.findFirst({
      where: {
        technicianId: techProfile.id,
        documentNumber: spec.licenseNumber,
      },
      select: { id: true },
    });
    if (!existingVer) {
      await prisma.technicianVerification.create({
        data: {
          technicianId: techProfile.id,
          documentType: `${spec.tradeCode}_LICENSE`,
          documentNumber: spec.licenseNumber,
          status: TechnicianVerificationStatus.VERIFIED,
          verifiedByUserId: adminId,
          verifiedAt: now,
          notes: `Verified demo credential for ${spec.zone} (${spec.trade}).`,
        },
      });
    }

    // Slot 1 gets 1 real active in-progress WorkOrder (ON_SITE -> BUSY)
    if (spec.slot === 1) {
      const custProfile = customerProfileByZone.get(spec.zone)!;
      const job = ACTIVE_JOBS_BY_ZONE_AND_TRADE[spec.zone][spec.tradeCode];
      const trackingNumber = `SR-${spec.zoneCode}-${spec.tradeCode}-01`;
      const orderNumber = `WO-${spec.zoneCode}-${spec.tradeCode}-01`;
      const idempotencyKey = `seed-zone-sr-${spec.zoneCode.toLowerCase()}-${spec.tradeCode.toLowerCase()}-01`;

      const sr = await prisma.serviceRequest.upsert({
        where: { trackingNumber },
        update: {
          zone: spec.zone,
        },
        create: {
          trackingNumber,
          customerId: custProfile.id,
          category: spec.trade,
          problemTitle: job.title,
          problemDescription: job.description,
          priority: job.priority,
          status: ServiceRequestStatus.CONVERTED,
          facilityAddress: job.address,
          zone: spec.zone,
          contactPhone:
            spec.zone === "Mirpur 1" ? "+880-1712-101001" : "+880-1712-202002",
          idempotencyKey,
        },
        select: { id: true },
      });

      const wo = await prisma.workOrder.upsert({
        where: { orderNumber },
        update: {},
        create: {
          orderNumber,
          serviceRequestId: sr.id,
          customerId: custProfile.id,
          assignedTechnicianId: techProfile.id,
          assignedByDispatcherId: dispatcherId,
          category: spec.trade,
          priority: job.priority,
          status: WorkOrderStatus.ON_SITE,
          planCodeSnapshot: "PLAN_C",
          slaStartAt: now,
          slaDeadline,
          travelStartedAt: new Date(now.getTime() - 25 * 60 * 1000),
          arrivedAt: new Date(now.getTime() - 10 * 60 * 1000),
          workStartedAt: new Date(now.getTime() - 8 * 60 * 1000),
          slaMet: true,
        },
        select: { id: true, status: true },
      });
      activeWorkOrdersSeeded += 1;

      const existingHistory = await prisma.workOrderAssignmentHistory.findFirst({
        where: { workOrderId: wo.id },
        select: { id: true },
      });
      if (!existingHistory) {
        await prisma.workOrderAssignmentHistory.create({
          data: {
            workOrderId: wo.id,
            technicianId: techProfile.id,
            assignedByDispatcherId: dispatcherId,
            action: AssignmentAction.ASSIGNED,
            matchScoreSnapshot: 98,
            reason: `Seeded active ${spec.zone} ${spec.trade} dispatch`,
          },
        });
      }
    }
  }

  // Compute live verification counts from DB for Mirpur 1 & Mirpur 2
  const byZone = {} as SeedDemoZoneResult["byZone"];
  const activeStatuses: WorkOrderStatus[] = [
    WorkOrderStatus.ASSIGNED,
    WorkOrderStatus.TRAVELLING,
    WorkOrderStatus.ON_SITE,
    WorkOrderStatus.WORK_COMPLETED_AWAITING_CONFIRMATION,
  ];

  for (const zone of PRIMARY_DEMO_ZONES) {
    const zoneTechs = await prisma.technicianProfile.findMany({
      where: {
        OR: [{ currentArea: zone }, { branch: zone }],
        user: { isActive: true },
      },
      include: {
        workOrders: {
          where: { status: { in: activeStatuses } },
          select: { id: true },
        },
      },
    });

    let available = 0;
    let busy = 0;
    let activeWoCount = 0;
    for (const t of zoneTechs) {
      activeWoCount += t.workOrders.length;
      if (
        t.workOrders.length > 0 ||
        t.status === TechnicianStatus.ON_JOB ||
        t.status === TechnicianStatus.TRAVELLING ||
        t.status === TechnicianStatus.UNAVAILABLE
      ) {
        busy += 1;
      } else if (t.status === TechnicianStatus.AVAILABLE) {
        available += 1;
      }
    }

    byZone[zone] = {
      total: zoneTechs.length,
      available,
      busy,
      activeWorkOrders: activeWoCount,
    };
  }

  return {
    techniciansSeeded,
    activeWorkOrdersSeeded,
    byZone,
  };
}

// Allow direct standalone execution: `npx ts-node prisma/seedZones.ts` or `npm run seed:zones`
if (require.main === module) {
  const prisma = new PrismaClient();
  seedDemoZoneRoster(prisma)
    .then((summary) => {
      console.log("Zone roster seed complete (non-destructive, idempotent):");
      console.log(JSON.stringify(summary, null, 2));
    })
    .catch((err) => {
      console.error("Zone roster seed failed:", err);
      process.exit(1);
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}

