// ============================================================================
// SEED SCRIPT
// ============================================================================
// This creates starter data so you can log in and test immediately, without
// building "create user" screens first. Run it with: npm run seed
//
// IMPORTANT: In the real app, only CUSTOMER accounts are created through
// public registration (see authController.ts). ADMIN, DISPATCHER, and
// TECHNICIAN accounts are meant to be created by an Admin — that screen is
// a Milestone 2 feature. Until we build it, this seed script is how you get
// staff accounts to log in and test with.
// ============================================================================

import {
  Prisma,
  PrismaClient,
  Role,
  TechnicianStatus,
  VerificationStatus,
  SubscriptionStatus,
  VisitUsageReason,
  AssetStatus,
  ServiceRequestPriority,
  ServiceRequestStatus,
  WorkOrderStatus,
  InvoiceStatus,
  LeaveRequestStatus,
} from "@prisma/client";
import bcrypt from "bcryptjs";
import { HYBRID_PLANS } from "../src/constants/pricingCatalog";
import { seedDemoZoneRoster } from "./seedZones";

const prisma = new PrismaClient();

async function main() {
  const passwordHash = await bcrypt.hash("password123", 10);

  // --- One account per role, all using the same test password ---
  const admin = await prisma.user.upsert({
    where: { email: "admin@voltops.test" },
    update: {},
    create: {
      name: "Ayesha Admin",
      email: "admin@voltops.test",
      password: passwordHash,
      role: Role.ADMIN,
    },
  });

  const dispatcher = await prisma.user.upsert({
    where: { email: "dispatcher@voltops.test" },
    update: {},
    create: {
      name: "Rafiq Dispatcher",
      email: "dispatcher@voltops.test",
      password: passwordHash,
      role: Role.DISPATCHER,
    },
  });

  const customer = await prisma.user.upsert({
    where: { email: "customer@voltops.test" },
    update: {},
    create: {
      name: "Karim Customer",
      email: "customer@voltops.test",
      password: passwordHash,
      role: Role.CUSTOMER,
    },
  });

  const technicianUser = await prisma.user.upsert({
    where: { email: "technician@voltops.test" },
    update: {},
    create: {
      name: "Sohel Technician",
      email: "technician@voltops.test",
      password: passwordHash,
      role: Role.TECHNICIAN,
    },
  });

  // --- Skills & certifications master lists (electrical service domain) ---
  const skillNames = [
    "Electrical and power systems",
    "Electrical",
    "Generator Maintenance",
    "Electrical Troubleshooting",
    "Industrial Wiring",
    "Voltage Regulation",
    "Transformer Servicing",
    "UPS System Repair",
  ];
  const skills = [];
  for (const name of skillNames) {
    const skill = await prisma.skill.upsert({
      where: { name },
      update: {},
      create: { name },
    });
    skills.push(skill);
  }

  const certNames = ["Electrical Safety Certification", "Generator Level 2 Certification"];
  const certifications = [];
  for (const name of certNames) {
    const cert = await prisma.certification.upsert({
      where: { name },
      update: {},
      create: { name },
    });
    certifications.push(cert);
  }

  // --- Give our one seeded technician a profile, a skill, and a valid certification ---
  const existingProfile = await prisma.technicianProfile.findUnique({
    where: { userId: technicianUser.id },
  });

  if (!existingProfile) {
    const profile = await prisma.technicianProfile.create({
      data: {
        userId: technicianUser.id,
        employeeId: "TECH-001",
        branch: "Dhaka",
        department: "Field Operations",
        designation: "Senior Electrical Technician",
        status: TechnicianStatus.AVAILABLE,
        verificationStatus: VerificationStatus.VERIFIED,
        verifiedAt: new Date(),
        currentArea: "Gazipur",
      },
    });

    for (const skill of skills.slice(0, 3)) {
      await prisma.technicianSkill.create({
        data: { technicianProfileId: profile.id, skillId: skill.id },
      });
    }

    const oneYearFromNow = new Date();
    oneYearFromNow.setFullYear(oneYearFromNow.getFullYear() + 1);

    await prisma.technicianCertification.create({
      data: {
        technicianProfileId: profile.id,
        certificationId: certifications[0].id,
        expiryDate: oneYearFromNow,
      },
    });
  }

  // --- Ensure seeded technician has an idempotent PENDING_REVIEW verification record ---
  const techProfileForVerification = await prisma.technicianProfile.findUnique({
    where: { userId: technicianUser.id },
  });

  if (techProfileForVerification) {
    const existingVerification = await prisma.technicianVerification.findFirst({
      where: { technicianId: techProfileForVerification.id },
    });

    if (!existingVerification) {
      await prisma.technicianVerification.create({
        data: {
          technicianId: techProfileForVerification.id,
          documentType: "ELECTRICAL_LICENSE",
          documentNumber: "ABC-ELEC-2026-001",
          status: "PENDING",
          notes: "Seeded demo credential verification awaiting admin review.",
        },
      });
    }
  }

  // --- Track A: Coverage Plans (4 canonical Hybrid Pricing plans) ---
  const plansByCode: Record<string, { id: string; code: string; includedVisits: number | null; arrivalSlaMinutes: number | null }> = {};
  for (const p of HYBRID_PLANS) {
    const plan = await prisma.coveragePlan.upsert({
      where: { code: p.code },
      update: {
        name: p.name,
        coverageWindow: p.coverageWindow,
        includedVisits: p.includedVisits,
        arrivalSlaMinutes: p.arrivalSlaMinutes,
        billingModel: p.billingModel,
        monthlyPriceBdt: p.monthlyPriceBdt,
        inspectionFeeBdt: p.inspectionFeeBdt,
        preventiveCheckupsPerMonth: p.preventiveCheckupsPerMonth ?? 0,
        flatRateDiscountPercent: p.flatRateDiscountPercent,
        slaSummary: p.slaSummary,
        isActive: true,
      },
      create: {
        code: p.code,
        name: p.name,
        coverageWindow: p.coverageWindow,
        includedVisits: p.includedVisits,
        arrivalSlaMinutes: p.arrivalSlaMinutes,
        billingModel: p.billingModel,
        monthlyPriceBdt: p.monthlyPriceBdt,
        inspectionFeeBdt: p.inspectionFeeBdt,
        preventiveCheckupsPerMonth: p.preventiveCheckupsPerMonth ?? 0,
        flatRateDiscountPercent: p.flatRateDiscountPercent,
        slaSummary: p.slaSummary,
        isActive: true,
      },
    });
    plansByCode[p.code] = plan;
  }

  // --- Track A: Customer Profile, Subscription, VisitAllowance & Ledger ---
  const customerProfile = await prisma.customerProfile.upsert({
    where: { userId: customer.id },
    update: {},
    create: {
      userId: customer.id,
      companyName: "Pacific Fabrics EPZ",
      contactPerson: "Karim Customer",
      phone: "+880-1711-000111",
      address: "Plot 42, Dhaka EPZ, Savar, Dhaka",
      hub: "Dhaka",
    },
  });

  const periodStart = new Date();
  periodStart.setDate(1);
  periodStart.setHours(0, 0, 0, 0);
  const periodEnd = new Date(periodStart);
  periodEnd.setMonth(periodEnd.getMonth() + 1);

  let subscription = await prisma.customerSubscription.findFirst({
    where: { customerId: customerProfile.id, status: SubscriptionStatus.ACTIVE },
  });

  if (!subscription) {
    subscription = await prisma.customerSubscription.create({
      data: {
        customerId: customerProfile.id,
        planId: plansByCode["PLAN_B"].id,
        status: SubscriptionStatus.ACTIVE,
        startDate: periodStart,
        renewalDate: periodEnd,
        currentPeriodStart: periodStart,
        currentPeriodEnd: periodEnd,
      },
    });
  }

  const allowance = await prisma.visitAllowance.upsert({
    where: { subscriptionId: subscription.id },
    update: {},
    create: {
      subscriptionId: subscription.id,
      periodStart,
      periodEnd,
      includedVisits: 4,
      consumedVisits: 1,
      remainingVisits: 3,
    },
  });

  // --- Track A: 3 Customer Assets using canonical trade strings ---
  const asset1 = await prisma.customerAsset.upsert({
    where: { tagNumber: "AST-EPZ-101" },
    update: {},
    create: {
      customerId: customerProfile.id,
      name: "Main 500kVA Cummins Generator",
      tagNumber: "AST-EPZ-101",
      category: "Electrical and power systems",
      location: "Utility Building A, Savar EPZ",
      status: AssetStatus.NEEDS_SERVICE,
    },
  });

  const asset2 = await prisma.customerAsset.upsert({
    where: { tagNumber: "AST-EPZ-102" },
    update: {},
    create: {
      customerId: customerProfile.id,
      name: "Chiller Plant HVAC Unit #2",
      tagNumber: "AST-EPZ-102",
      category: "AC, HVAC, and cooling",
      location: "Production Floor 2, Savar EPZ",
      status: AssetStatus.OPERATIONAL,
    },
  });

  await prisma.customerAsset.upsert({
    where: { tagNumber: "AST-EPZ-103" },
    update: {},
    create: {
      customerId: customerProfile.id,
      name: "Perimeter NVR & CCTV Array",
      tagNumber: "AST-EPZ-103",
      category: "CCTV and security",
      location: "Main Gate Security Room, Savar EPZ",
      status: AssetStatus.OPERATIONAL,
    },
  });

  // --- Track A: 2 Sample Service Requests ---
  const sr1 = await prisma.serviceRequest.upsert({
    where: { trackingNumber: "SR-1001" },
    update: {},
    create: {
      trackingNumber: "SR-1001",
      customerId: customerProfile.id,
      assetId: asset1.id,
      category: "Electrical and power systems",
      problemTitle: "Generator voltage fluctuation under load",
      problemDescription: "500kVA generator drops voltage when knitting line 3 starts.",
      priority: ServiceRequestPriority.HIGH,
      status: ServiceRequestStatus.CONVERTED,
      facilityAddress: "Plot 42, Dhaka EPZ, Savar, Dhaka",
      contactPhone: "+880-1711-000111",
      idempotencyKey: "seed-sr-1001",
    },
  });

  await prisma.serviceRequest.upsert({
    where: { trackingNumber: "SR-1002" },
    update: {},
    create: {
      trackingNumber: "SR-1002",
      customerId: customerProfile.id,
      assetId: asset2.id,
      category: "AC, HVAC, and cooling",
      problemTitle: "Chiller #2 compressor unusual vibration",
      problemDescription: "Intermittent rattling sound from compressor housing during peak afternoon load.",
      priority: ServiceRequestPriority.MEDIUM,
      status: ServiceRequestStatus.NEW,
      facilityAddress: "Plot 42, Dhaka EPZ, Savar, Dhaka",
      contactPhone: "+880-1711-000111",
      idempotencyKey: "seed-sr-1002",
    },
  });

  // --- Track B: 1 Sample Work Order + initial VisitUsageLedger entry ---
  const techProfile = await prisma.technicianProfile.findUnique({
    where: { userId: technicianUser.id },
  });

  const slaStartAt = new Date();
  const slaDeadline = null; // PLAN_B Office Care operates on 08:00–17:00 scheduled window (no emergency arrival timer)

  const wo1 = await prisma.workOrder.upsert({
    where: { orderNumber: "WO-2001" },
    update: {},
    create: {
      orderNumber: "WO-2001",
      serviceRequestId: sr1.id,
      customerId: customerProfile.id,
      assignedTechnicianId: techProfile?.id ?? null,
      assignedByDispatcherId: dispatcher.id,
      category: "Electrical and power systems",
      priority: ServiceRequestPriority.HIGH,
      status: WorkOrderStatus.ASSIGNED,
      planCodeSnapshot: "PLAN_B",
      slaStartAt,
      slaDeadline,
    },
  });

  await prisma.visitUsageLedger.upsert({
    where: { idempotencyKey: "seed-ledger-wo-2001" },
    update: {},
    create: {
      allowanceId: allowance.id,
      serviceRequestId: sr1.id,
      workOrderId: wo1.id,
      delta: -1,
      reason: VisitUsageReason.WORK_ORDER_CONVERSION,
      idempotencyKey: "seed-ledger-wo-2001",
      actorId: dispatcher.id,
      notes: "Initial seeded work order conversion for SR-1001",
    },
  });

  // --- Track C: 1 Sample Invoice (BDT + 5% VAT) & 1 Sample LeaveRequest ---
  const existingInvoice = await prisma.invoice.findUnique({
    where: { invoiceNumber: "INV-3001" },
  });

  if (!existingInvoice) {
    const subtotal = new Prisma.Decimal("8000.00");
    const vatRate = new Prisma.Decimal("0.0500");
    const vatAmount = new Prisma.Decimal("400.00");
    const totalAmount = new Prisma.Decimal("8400.00");
    const now = new Date();
    const dueDate = new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000);

    await prisma.invoice.create({
      data: {
        invoiceNumber: "INV-3001",
        workOrderId: wo1.id,
        customerId: customerProfile.id,
        currency: "BDT",
        subtotal,
        vatRate,
        vatAmount,
        totalAmount,
        status: InvoiceStatus.ISSUED,
        issuedAt: now,
        dueDate,
        items: {
          create: [
            {
              description: "500kVA Generator Diagnostic & AVR Calibration",
              quantity: 1,
              unitPrice: new Prisma.Decimal("5000.00"),
              lineTotal: new Prisma.Decimal("5000.00"),
            },
            {
              description: "Replacement Voltage Regulator Module",
              quantity: 2,
              unitPrice: new Prisma.Decimal("1500.00"),
              lineTotal: new Prisma.Decimal("3000.00"),
            },
          ],
        },
      },
    });
  }

  if (techProfile) {
    const existingLeave = await prisma.leaveRequest.findFirst({
      where: {
        technicianId: techProfile.id,
        reason: "Annual family leave",
      },
    });

    if (!existingLeave) {
      const leaveStart = new Date();
      leaveStart.setDate(leaveStart.getDate() + 7);
      const leaveEnd = new Date(leaveStart);
      leaveEnd.setDate(leaveEnd.getDate() + 2);

      await prisma.leaveRequest.create({
        data: {
          technicianId: techProfile.id,
          startDate: leaveStart,
          endDate: leaveEnd,
          reason: "Annual family leave",
          status: LeaveRequestStatus.PENDING,
        },
      });
    }
  }

  // --- Ensure at least one DRAFT invoice exists for Swagger / Billing testing ---
  const existingInvoiceCount = await prisma.invoice.count();
  if (existingInvoiceCount === 0) {
    const sampleWorkOrder = await prisma.workOrder.findFirst({
      select: { id: true, serviceRequest: { select: { customerId: true } } },
    });
    if (sampleWorkOrder) {
      await prisma.invoice.create({
        data: {
          invoiceNumber: "INV-2026-0001",
          workOrderId: sampleWorkOrder.id,
          customerId: sampleWorkOrder.serviceRequest.customerId,
          status: "DRAFT",
          subtotal: 5000,
          vatRate: 0.05,
          vatAmount: 250,
          totalAmount: 5250,
          items: {
            create: [
              {
                description: "Commercial Switchgear Inspection & Testing",
                quantity: 1,
                unitPrice: 5000,
                lineTotal: 5000,
              },
            ],
          },
        },
      });
    }
  }

  // --- Live Zone + Trade Demo Roster (Mirpur 1 & Mirpur 2: 42 techs, 14 active WOs) ---
  const zoneSummary = await seedDemoZoneRoster(prisma, {
    adminId: admin.id,
    dispatcherId: dispatcher.id,
    passwordHash,
  });

  console.log("Seed complete. Test accounts (all use password: password123):");
  console.log(`  Admin:      ${admin.email}`);
  console.log(`  Dispatcher: ${dispatcher.email}`);
  console.log(`  Technician: ${technicianUser.email}`);
  console.log(`  Customer:   ${customer.email}`);
  console.log(
    `  Demo Zones: ${zoneSummary.techniciansSeeded} Mirpur technicians, ${zoneSummary.activeWorkOrdersSeeded} active work orders`,
    zoneSummary.byZone
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
