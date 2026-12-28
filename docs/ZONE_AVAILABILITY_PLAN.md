# VoltOps Backend — Live Zone + Trade Availability Implementation & Verification Plan

Follow these phases in order. Keep all schema edits strictly additive (`prisma db push` safe) and preserve all existing Savar/EPZ records and API contracts.

---

## Phase 1: Zone Constants & Additive Schema

- [ ] **1.1 Create canonical zone configuration & resolver** (`src/constants/zones.ts`)
  - Export `PRIMARY_DEMO_ZONES = ["Mirpur 1", "Mirpur 2"] as const` and `KNOWN_SERVICE_ZONES`.
  - Implement `normalizeZoneName(raw?: string | null): string | null` (handles `"Mirpur 1"`, `"mirpur-1"`, `"Mirpur Section 1"`, `"Mirpur 2"`, `"mirpur-2"`, `"Savar"`, `"Dhaka"`, etc.).
  - Implement `resolveZoneFromContext({ zone, facilityAddress, customerHub })` prioritizing explicit `zone`, then `Mirpur 1` / `Mirpur 2` / known zone extraction from `facilityAddress`, then `customerHub`.

- [ ] **1.2 Apply additive-only Prisma schema updates** (`prisma/schema.prisma`)
  - Add nullable `zone String?` field to `ServiceRequest`.
  - Add non-destructive indexes `@@index([branch, status])` and `@@index([currentArea])` to `TechnicianProfile`.
  - Confirm zero dropped/renamed tables, columns, or enum values.
  - Validate with `npx prisma validate` and regenerate client (`npm run prisma:generate`).

- [ ] **1.3 Accept and auto-infer `zone` on Service Requests** (`src/controllers/requestController.ts`)
  - Add optional `zone` to `createServiceRequestSchema`.
  - Persist `zone: resolveZoneFromContext({ zone: req.body.zone, facilityAddress: req.body.facilityAddress })` when creating a `ServiceRequest`.
  - Include `zone` in `listServiceRequests` / `getServiceRequestById` responses (already returned automatically on `ServiceRequest` rows; add optional `?zone=` filter on `listServiceRequests` if helpful).

---

## Phase 2: Non-Destructive, Idempotent 42-Technician & 14-Work-Order Seed

- [ ] **2.1 Create Mirpur 1 & Mirpur 2 roster seeder** (`prisma/seedZones.ts`)
  - Define 42 distinct, realistic Bangladeshi technician profiles covering `2 zones (Mirpur 1, Mirpur 2) × 7 CANONICAL_TRADES × 3 slots`.
  - Upsert all 7 `CANONICAL_TRADES` into `skills` and 7 trade certifications into `certifications`.
  - Upsert 2 dedicated Mirpur demo customer accounts (`mirpur1.client@voltops.test`, `mirpur2.client@voltops.test`) with active subscriptions (`PLAN_A` or `PLAN_C`) without modifying `customer@voltops.test` (Pacific Fabrics EPZ).
  - Upsert all 42 `User` + `TechnicianProfile` records with:
    - Deterministic `employeeId` (`TECH-M1-ELEC-01` .. `TECH-M2-FACM-03`) and `email` (`tech.m1.elec.01@voltops.test` .. `tech.m2.facm.03@voltops.test`).
    - `branch` & `currentArea` set to `"Mirpur 1"` or `"Mirpur 2"`, `department` set to the exact `CanonicalTrade`.
    - `verificationStatus: VERIFIED`, valid future `licenseExpiryDate` (`now + 2 years`), realistic `licenseNumber` and `issuingAuthority`.
    - Upserted `TechnicianSkill` + `TechnicianCertification` (future `expiryDate`) + idempotent `VERIFIED` `TechnicianVerification` record.
    - Slot `01` initialized to `ON_JOB` (`BUSY`), Slots `02` & `03` initialized to `AVAILABLE`.
  - Upsert 14 in-progress `ServiceRequest` (`SR-M1-<TRADE>-01` .. `SR-M2-<TRADE>-01`, `status: CONVERTED`, realistic Mirpur 1 / Mirpur 2 commercial addresses) and 14 `WorkOrder` (`WO-M1-<TRADE>-01` .. `WO-M2-<TRADE>-01`, `status: ON_SITE` / `TRAVELLING`, assigned to each zone+trade's Slot `01` technician) + idempotent `WorkOrderAssignmentHistory`.

- [ ] **2.2 Wire zone seeder into main seed script** (`prisma/seed.ts`)
  - Call `await seedDemoZoneRoster(prisma, { adminId: admin.id, dispatcherId: dispatcher.id, passwordHash })` at the end of `main()`.
  - Keep every existing Savar/EPZ record (`Pacific Fabrics EPZ`, `TECH-001`, `AST-EPZ-101..103`, `SR-1001..1002`, `WO-2001`, `INV-3001`) completely untouched.
  - Log summary counts (`42 Mirpur technicians`, `14 active work orders`) on completion.

---

## Phase 3: Live Zone + Trade Availability Service & API Endpoints

- [ ] **3.1 Build pure + Prisma-backed availability service** (`src/services/availabilityService.ts`)
  - Export `ACTIVE_WORK_ORDER_STATUSES` (`ASSIGNED`, `TRAVELLING`, `ON_SITE`, `WORK_COMPLETED_AWAITING_CONFIRMATION`).
  - Implement pure classifier `deriveTechnicianAvailability(tech, now)`:
    - `ON_LEAVE` if `status === ON_LEAVE` or active approved `LeaveRequest` overlaps today.
    - `BUSY` if `activeWorkOrders.length > 0` or `status` is in `[ON_JOB, TRAVELLING, UNAVAILABLE, BREAK, OFF_DUTY]`, attaching primary `activeWorkOrder` (`id`, `workOrderCode`, `status`, `priority`, `problemTitle`, `location`, `customerName`).
    - `AVAILABLE` otherwise (when `status === AVAILABLE` and `activeWorkOrders.length === 0`).
  - Implement `queryZoneTradeAvailability(prisma, { zone, trade, serviceRequestId, workOrderId, verifiedOnly })`:
    - Resolves `zone` and `trade` from `serviceRequestId` or `workOrderId` when supplied.
    - Fetches active matching technicians with `user`, `skills`, `certifications`, active `workOrders` (with `serviceRequest.facilityAddress` + `customer.companyName`), and active `APPROVED` `leaveRequests`.
    - Computes `summary: { totalCount, availableCount, busyCount, onLeaveCount }`, deterministic ordering (`AVAILABLE` → `BUSY` → `ON_LEAVE`), and `recommendedTechnician`.
  - Implement `getZonesOverview(prisma)` returning `primaryZones`, `trades`, and per-zone live counts.

- [ ] **3.2 Add controller handlers & routes** (`src/controllers/technicianController.ts`, `src/routes/technicianRoutes.ts`)
  - Add `getTechnicianAvailability` (`GET /api/technicians/availability`) and `getTechnicianZones` (`GET /api/technicians/zones`) to `technicianController.ts`.
  - Enhance `listTechnicians` (`GET /api/technicians`) with optional `?zone=` filter matching `branch` or `currentArea` (case-insensitive).
  - Register `/availability` and `/zones` in `src/routes/technicianRoutes.ts` (`requireAuth`, `authorize("DISPATCHER", "ADMIN")`) **above** `/:id/*` routes.

- [ ] **3.3 Upgrade matching engine with zone awareness & live status metadata** (`src/services/matchingService.ts`)
  - Use `resolveZoneFromContext()` for `proximityScore` so exact `Mirpur 1` / `Mirpur 2` zone matches score 35 pts while preserving `branchNorm === hubNorm` for Savar/EPZ (`Dhaka`).
  - Include `zone`, `availabilityStatus`, and primary `activeWorkOrder` (`workOrderCode`, `location`, `status`) on ranked candidates returned by `GET /api/dispatch/match/:workOrderId`.

---

## Phase 4: Live State Transitions & OpenAPI Documentation

- [ ] **4.1 Update Work Order assignment & sign-off state transitions** (`src/controllers/workOrderController.ts`)
  - In `assignWorkOrder`:
    - Inside `prisma.$transaction`, mark assigned technician `status: TechnicianStatus.ON_JOB` (guarded with `typeof tx.technicianProfile?.update === "function"`).
    - On reassignment (`previousTechId && previousTechId !== technician.id`), count `previousTechId`'s remaining active work orders and check active approved leave; if `0` and not on leave, reset `previousTechId` back to `TechnicianStatus.AVAILABLE`.
    - Emit `technician:availability-changed` to `dispatcher` room.
  - In `signOffWorkOrder` & `updateWorkOrderStatus` (`CANCELLED` / `UNASSIGNED`):
    - Keep existing `remainingActive === 0` reset to `TechnicianStatus.AVAILABLE`, adding a guard so an `ON_LEAVE` technician (or one with an active approved leave today) is never overwritten to `AVAILABLE`.
    - Emit `technician:availability-changed` to `dispatcher` room on sign-off/cancellation release.

- [ ] **4.2 Update Swagger / OpenAPI specification** (`src/docs/openapi.ts`)
  - Document `GET /api/technicians/availability` (query params `zone`, `trade`, `serviceRequestId`, `workOrderId`, `verifiedOnly` and full JSON response schema).
  - Document `GET /api/technicians/zones` and the new `?zone=` parameter on `GET /api/technicians`.

---

## Phase 5: Vitest Verification & Live DB Smoke Checks

### Unit & Integration Tests to Add / Update
- [ ] **New `tests/zoneAvailability.test.ts`**:
  1. **Zone normalization & address extraction**: `"mirpur-1"` → `"Mirpur 1"`, `"House 14, Mirpur 2, Dhaka"` → `"Mirpur 2"`, `"Plot 42, Dhaka EPZ, Savar, Dhaka"` → `"Savar"` / `"Dhaka"` fallback.
  2. **Pure availability classification**: verifies `AVAILABLE` (0 active WOs), `BUSY` (with `workOrderCode` & `location` from active WO), and `ON_LEAVE` (both `status: ON_LEAVE` and active approved `LeaveRequest` overlapping today).
  3. **API `GET /api/technicians/availability?zone=Mirpur 1&trade=Electrical and power systems`**:
     - Returns `summary: { totalCount: 3, availableCount: 2, busyCount: 1, onLeaveCount: 0 }`.
     - Tags the busy technician with `availabilityStatus: "BUSY"` and `activeWorkOrder: { workOrderCode, location, status }`.
     - Selects a verified `AVAILABLE` technician with valid future license as `recommendedTechnician`.
     - Enforces RBAC (`403` for `CUSTOMER`/`TECHNICIAN`, `200` for `DISPATCHER`/`ADMIN`) and returns `400` if no filter (`zone`, `trade`, `serviceRequestId`, or `workOrderId`) is provided.
  4. **ServiceRequest / WorkOrder lookup mode**: `GET /api/technicians/availability?serviceRequestId=...` auto-resolves `zone` and `trade` from the request.
  5. **Seed roster integrity unit test**: imports roster definitions from `prisma/seedZones.ts` and asserts exact counts: `2` zones × `7` canonical trades × `3` technicians = `42` unique emails, `42` unique employee IDs, `42` unique Bangladeshi names, `14` active work orders (1 `BUSY` + 2 `AVAILABLE` per zone × trade), and all `licenseExpiryDate` values strictly in the future.
- [ ] **Update `tests/workOrders.test.ts`**:
  - Verify `PATCH /api/work-orders/:id/assign` transitions the assigned technician to `ON_JOB` (`BUSY`) and releases a reassigned-away technician to `AVAILABLE` when they have 0 other active work orders.
  - Verify `POST /api/work-orders/:id/sign-off` resets the technician to `AVAILABLE` when `remainingActive === 0`, keeps them `BUSY` (`ON_JOB`) when `remainingActive > 0`, and preserves `ON_LEAVE` when on approved leave.
- [ ] **Verify `tests/matching.test.ts`**:
  - Confirm all existing Savar/Dhaka tests pass with identical score breakdowns (98/100 for `tech-best-dhaka`).
  - Add test case verifying `Mirpur 1` request matches `Mirpur 1` technician with 35 proximity points over a `Mirpur 2` technician.

### Verification Commands (Run in Order)
```powershell
# 1. Validate Prisma schema & TypeScript build
npx prisma validate
npm run build

# 2. Run full Vitest suite (existing 125+ tests + new zone availability suite)
npm test

# 3. Push additive schema & run seed TWICE to prove non-destructive idempotency (when DATABASE_URL is set)
npm run db:push
npm run seed
npm run seed
```

### Final Acceptance Checklist
- [ ] `prisma db push` applies cleanly with zero destructive warnings on an existing database.
- [ ] Running `npm run seed` twice keeps exact counts: 42 Mirpur technicians (21 `Mirpur 1`, 21 `Mirpur 2`), 14 active Mirpur work orders (1 `BUSY`, 2 `AVAILABLE` per trade per zone), and existing Savar/EPZ records untouched.
- [ ] `GET /api/technicians/availability?zone=Mirpur%201&trade=...` returns `3/2/1/0` counts, active `workOrderCode` & `location` for the busy tech, and a verified `recommendedTechnician` across all 7 trades in both `Mirpur 1` and `Mirpur 2`.
- [ ] Assigning an `AVAILABLE` technician immediately flips them to `BUSY`; signing off their work order returns them to `AVAILABLE` if they have no other active work orders.
- [ ] `npm run build` and `npm test` exit with code `0`.
