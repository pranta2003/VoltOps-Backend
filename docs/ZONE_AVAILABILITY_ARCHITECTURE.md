# VoltOps Backend — Live Zone + Trade Technician Availability Architecture

## 1. Objective & Demo Invariants

Enable realistic, live **Zone + Trade Technician Availability Matching** across **2 primary demo zones (`Mirpur 1` and `Mirpur 2`)** and **all 7 `CANONICAL_TRADES`**, while keeping all existing Savar/EPZ demo data and production records 100% intact and backward-compatible.

### Target Live Roster Matrix
| Metric | Specification |
| :--- | :--- |
| Primary Demo Zones | `Mirpur 1`, `Mirpur 2` |
| Trades Covered | All 7 `CANONICAL_TRADES` (`src/constants/trades.ts`) |
| Technicians per Zone × Trade | **3** verified technicians (valid future `licenseExpiryDate`, realistic Bangladeshi names) |
| Total Demo Technicians | `2 zones × 7 trades × 3 technicians = 42` technicians |
| Initial Availability Split per Zone × Trade | **1 `BUSY`** (assigned to a real in-progress `WorkOrder`) + **2 `AVAILABLE`** (0 active work orders) |
| Total Active Demo Work Orders | `2 zones × 7 trades × 1 = 14` real in-progress `WorkOrder` records (`ON_SITE` / `TRAVELLING`) |
| Live State Transitions | Assigning an `AVAILABLE` tech immediately transitions them to `BUSY`; signing off completion (`COMPLETED`) or cancelling resets them to `AVAILABLE` when they have 0 other active work orders (without overriding `ON_LEAVE`). |

---

## 2. Codebase Audit — Current State & Gaps

### 2.1 How Zones, Trades, and Availability Statuses Are Stored in Prisma (`prisma/schema.prisma`)

| Domain | Current Schema Storage | Current Behavior & Audit Findings |
| :--- | :--- | :--- |
| **Technician Zone** | `TechnicianProfile.branch String` (L108) and `TechnicianProfile.currentArea String?` (L113) | `createTechnicianPassport` (`technicianController.ts` L391, L420) sets `branch = data.hub \|\| data.zone \|\| "Central Hub"` and `currentArea = data.zone \|\| branch`. Seeded `TECH-001` has `branch: "Dhaka"`, `currentArea: "Gazipur"`. No dedicated `Zone` table exists. |
| **Customer & Request Zone** | `CustomerProfile.hub String` (L293), `CustomerProfile.address String` (L292), `ServiceRequest.facilityAddress String` (L375) | `ServiceRequest` currently has **no dedicated `zone` column** — only free-text `facilityAddress` (e.g., `"Plot 42, Dhaka EPZ, Savar, Dhaka"`) and parent `CustomerProfile.hub` (defaulted to `"Dhaka"` in `authController.ts`, `customerController.ts`, `requestController.ts`). |
| **Canonical Trades** | `TechnicianProfile.department String?` (L109), `Skill.name String @unique` (L139) + `TechnicianSkill` join table (L158), `ServiceRequest.category` (L370), `WorkOrder.category` (L417) | `src/constants/trades.ts` defines the 7 `CANONICAL_TRADES`. `technicianController.ts` stores `primaryTrade` in `department` AND links it via `TechnicianSkill`. **Gap in `prisma/seed.ts`**: only electrical skills are seeded into `skills`; the other 6 canonical trades are not seeded yet. |
| **Availability Status** | `enum TechnicianStatus` (`AVAILABLE`, `ON_JOB`, `TRAVELLING`, `BREAK`, `OFF_DUTY`, `ON_LEAVE`, `UNAVAILABLE`) on `TechnicianProfile.status` (L111) | Prisma has no literal `BUSY` enum value. `technicianController.ts` maps API `"BUSY"` → `UNAVAILABLE` for self-toggle, while `workOrderController.ts` uses `ON_JOB` / `TRAVELLING` during dispatch. Live availability must be derived from **three authoritative signals**: active `WorkOrder` rows, active approved `LeaveRequest` rows, and `TechnicianProfile.status`. |
| **Live Assignment Transition** | `assignWorkOrder` (`src/controllers/workOrderController.ts` L385–447) | **Gap found**: `assignWorkOrder` sets `workOrder.status = ASSIGNED`, **but does NOT update `technicianProfile.status` to `ON_JOB`** (status only updated later on `TRAVELLING`/`ON_SITE` in `updateWorkOrderStatus`). Also, on `REASSIGNED`, the previous technician is not automatically released back to `AVAILABLE` if they have 0 other active jobs. |
| **Live Completion Transition** | `signOffWorkOrder` (`src/controllers/workOrderController.ts` L1044–1067) & `updateWorkOrderStatus` (L601–623) | Already checks `remainingActive === 0` (`status notIn [COMPLETED, CANCELLED]`) and sets `technicianProfile.status = AVAILABLE`. **Minor guard needed**: avoid overwriting `ON_LEAVE` if the technician has an active approved leave today. |
| **Matching & Listing APIs** | `GET /api/technicians` (`technicianController.ts`), `GET /api/dispatch/match/:workOrderId` (`dispatchController.ts`, `matchingService.ts`) | `GET /api/technicians` supports `?status=`, `?trade=`, `?verified=` but has no `?zone=` filter and no live availability summary/active-job hydration. `GET /api/dispatch/match/:workOrderId` excludes `ON_LEAVE`/`OFF_DUTY` and scores 40/35/25 against `customer.hub`, without returning `totalCount`/`availableCount`/`busyCount`/`onLeaveCount` or `BUSY` active work-order details. |

### 2.2 Additive-Only Schema Rule (`prisma db push` Safe)

> **Hard Constraint:** Staging/production Postgres syncs via `npm run db:sync` (`prisma db push --skip-generate`). **Never** drop tables, drop columns, rename columns, or narrow nullability on existing columns.

Only **nullable/additive** enhancements are needed in `prisma/schema.prisma`:

1. **`ServiceRequest` model** — add optional `zone String?`:
   ```prisma
   zone String? // Optional canonical service zone (e.g. "Mirpur 1", "Mirpur 2", "Savar")
   ```
   - Existing Savar/EPZ `ServiceRequest` rows remain `zone = null` without data migration breakage.
   - `createServiceRequest` (`src/controllers/requestController.ts`) accepts optional `zone` in body and auto-infers it from `facilityAddress` when omitted (e.g., `"Mirpur 1"` / `"Mirpur 2"`).
2. **`TechnicianProfile` model** — add non-destructive composite lookup index (optional, safe additive index):
   ```prisma
   @@index([branch, status])
   @@index([currentArea])
   ```
3. **No enum changes required**: `TechnicianStatus` stays untouched (`AVAILABLE`, `ON_JOB`, `TRAVELLING`, `BREAK`, `OFF_DUTY`, `ON_LEAVE`, `UNAVAILABLE`). The API projects a normalized live `availabilityStatus: "AVAILABLE" | "BUSY" | "ON_LEAVE"` while also exposing `rawStatus` for full backward compatibility.

---

## 3. Clean Integration of `Mirpur 1` & `Mirpur 2` Without Breaking Savar/EPZ Records

### 3.1 Centralized Zone Config (`src/constants/zones.ts`)
Create a single typed module for zone normalization and address inference:
- `PRIMARY_DEMO_ZONES = ["Mirpur 1", "Mirpur 2"] as const`
- `KNOWN_SERVICE_ZONES = ["Mirpur 1", "Mirpur 2", "Dhaka", "Savar", "Gazipur", "Chittagong"] as const`
- `normalizeZoneName(raw?: string | null): string | null`:
  - Normalizes case, extra whitespace, hyphens, and common variants:
    - `"mirpur 1"`, `"mirpur-1"`, `"mirpur section 1"`, `"section 1, mirpur"` → `"Mirpur 1"`
    - `"mirpur 2"`, `"mirpur-2"`, `"mirpur section 2"`, `"section 2, mirpur"` → `"Mirpur 2"`
    - `"savar"`, `"dhaka epz"`, `"savar epz"` → `"Savar"` (while preserving `"Dhaka"` hub match for existing `branch: "Dhaka"` records)
  - Any other non-empty custom zone string is trimmed and returned as-is so future zones are never rejected.
- `resolveZoneFromContext({ zone, facilityAddress, customerHub })`:
  1. Explicit `zone` (normalized) if provided.
  2. Pattern match against `facilityAddress` (detecting `"Mirpur 1"`, `"Mirpur 2"`, `"Savar"`, `"Gazipur"`, `"Chittagong"`, etc. — specifically checking `Mirpur 1` / `Mirpur 2` before generic `"Dhaka"` so `"Road 4, Mirpur 1, Dhaka"` resolves cleanly to `"Mirpur 1"`!).
  3. Fallback to `customerHub` (normalized).

### 3.2 Backward Compatibility with Savar/EPZ & Existing Production Records
- **Zero mutation of existing seed records**: `admin@voltops.test`, `dispatcher@voltops.test`, `customer@voltops.test` (`Pacific Fabrics EPZ`, `hub: "Dhaka"`, `Plot 42, Dhaka EPZ, Savar, Dhaka`), `technician@voltops.test` (`TECH-001`, `branch: "Dhaka"`, `currentArea: "Gazipur"`), `AST-EPZ-101..103`, `SR-1001..1002`, `WO-2001`, and `INV-3001` remain completely untouched.
- **Matching engine (`src/services/matchingService.ts`)**:
  - Upgrade proximity scoring so an exact normalized zone match between `(candidate.currentArea || candidate.branch)` and `resolveZoneFromContext({ zone, facilityAddress, customerHub })` awards the full **35 proximity points**, while preserving exact `branchNorm === hubNorm` matching (35 pts) so Savar/EPZ (`customerHub: "Dhaka"`, `branch: "Dhaka"`) tests in `tests/matching.test.ts` pass identically with zero score drift.
- **Technician matching criteria for Zone + Trade**:
  - A technician matches a queried `zone` if normalized `currentArea === targetZone` OR normalized `branch === targetZone`.
  - A technician matches a queried `trade` if `department` equals `targetTrade` (case-insensitive) OR any linked `TechnicianSkill.skill.name` equals `targetTrade` (case-insensitive).

---

## 4. Non-Destructive, Idempotent Seed Plan (42 Technicians + 14 Active Work Orders)

### 4.1 Seed Architecture (`prisma/seedZones.ts` invoked from `prisma/seed.ts`)
Keep `prisma/seed.ts` clean and readable by placing the Mirpur 1 & Mirpur 2 roster definitions and idempotent seeder in `prisma/seedZones.ts` (exported as `seedDemoZoneRoster(prisma, { adminId, dispatcherId, passwordHash })`), called at the end of `prisma/seed.ts` after existing Savar/EPZ records.

### 4.2 Deterministic Identifiers & Roster Design
1. **Canonical Skills Master Table**:
   - Upsert all 7 `CANONICAL_TRADES` into `skills` (`where: { name }`) alongside existing electrical skills.
2. **Trade Certifications Master Table**:
   - Upsert 7 trade-specific certifications into `certifications` (`where: { name }`):
     | Trade Code | Canonical Trade | Certification Name | Issuing Authority |
     | :--- | :--- | :--- | :--- |
     | `ELEC` | `Electrical and power systems` | `ABC Electrical Supervisor License` | `Electrical Licensing Board (ELB) Bangladesh` |
     | `HVAC` | `AC, HVAC, and cooling` | `Commercial HVAC & Refrigeration Certificate` | `BTEB HVAC Engineering Board` |
     | `CCTV` | `CCTV and security` | `IP Surveillance & Access Security Certification` | `Bangladesh Security Systems Council` |
     | `NETW` | `Internet, networking, and hardware` | `Enterprise Network & Fiber Cabling License` | `BTRC / BTEB Networking Directorate` |
     | `ITSP` | `IT and software support` | `Enterprise IT Systems & Endpoint Support Cert` | `Bangladesh Computer Council (BCC)` |
     | `PLMB` | `Plumbing and water systems` | `Commercial Plumbing & Pump Systems License` | `DWASA / BTEB Sanitary Board` |
     | `FACM` | `Facility maintenance` | `Building Facility & Civil Maintenance Cert` | `PWD Facility Operations Board` |
3. **2 Dedicated Demo Customer Profiles (Mirpur 1 & Mirpur 2)**:
   - Upserted by email (never touching `customer@voltops.test` / Pacific Fabrics EPZ):
     - `mirpur1.client@voltops.test` → `Mirpur 1 Commercial Plaza` (`hub: "Mirpur 1"`, `address: "Plot 12, Sony Square Road, Mirpur 1, Dhaka"`)
     - `mirpur2.client@voltops.test` → `Mirpur 2 Tech & Diagnostics Hub` (`hub: "Mirpur 2"`, `address: "House 18, Stadium Commercial Area, Mirpur 2, Dhaka"`)
   - Provision each with an active `PLAN_A` (Pay-As-You-Go) or `PLAN_C` subscription (idempotent `findFirst` check) so active work orders reflect realistic B2B accounts without visit-allowance exhaustion.
4. **42 Verified Technicians (`2 zones × 7 trades × 3 slots`)**:
   - Deterministic `email`: `tech.<m1|m2>.<tradeCode>.<01|02|03>@voltops.test`
   - Deterministic `employeeId`: `TECH-<M1|M2>-<TRADE>-<01|02|03>` (e.g., `TECH-M1-ELEC-01`, `TECH-M2-PLMB-03`)
   - All 42 technicians have distinct, realistic Bangladeshi names (e.g., `Kamrul Islam`, `Mahmudul Hasan`, `Tanvir Ahmed`, `Ashraful Alam`, `Sajjad Hossain`, `Naimur Rahman`, etc. — 42 unique full names).
   - Every technician is seeded with:
     - `branch`: `"Mirpur 1"` or `"Mirpur 2"`
     - `currentArea`: `"Mirpur 1"` or `"Mirpur 2"`
     - `department`: exact `CanonicalTrade` string
     - `verificationStatus: VerificationStatus.VERIFIED`
     - `verifiedAt: now`, `verifiedBy: adminId`
     - `licenseNumber`: `BD-<TRADE>-<M1|M2>-2026-<01|02|03>`
     - `issuingAuthority`: trade-specific authority from table above
     - `licenseExpiryDate`: `now + 2 years` (valid future date)
     - `TechnicianSkill` upsert linking the exact `CanonicalTrade` skill (`@@unique([technicianProfileId, skillId])`)
     - `TechnicianCertification` upsert linking the trade's certification with `expiryDate = now + 2 years` (`@@unique([technicianProfileId, certificationId])`)
     - `TechnicianVerification` row (`status: VERIFIED`) created only if none exists for that `technicianId`
   - **Initial Status per Slot**:
     - Slot `01`: `TechnicianStatus.ON_JOB` (`BUSY`)
     - Slot `02`: `TechnicianStatus.AVAILABLE` (`AVAILABLE`)
     - Slot `03`: `TechnicianStatus.AVAILABLE` (`AVAILABLE`)
5. **14 Active In-Progress Work Orders (1 per Zone × Trade → assigned to Slot `01`)**:
   - Deterministic `ServiceRequest.trackingNumber`: `SR-<M1|M2>-<TRADE>-01` (`idempotencyKey: "seed-zone-sr-<m1|m2>-<trade>-01"`, `status: CONVERTED`, `zone: "Mirpur 1" | "Mirpur 2"`, trade-realistic problem title & Mirpur 1 / Mirpur 2 street address).
   - Deterministic `WorkOrder.orderNumber`: `WO-<M1|M2>-<TRADE>-01` (`serviceRequestId` unique, `assignedTechnicianId: slot01.id`, `assignedByDispatcherId: dispatcherId`, `category: trade`, `status: WorkOrderStatus.ON_SITE` or `WorkOrderStatus.TRAVELLING`, `planCodeSnapshot: "PLAN_C"`, `slaStartAt: now`, `slaDeadline: now + 40 min`).
   - Deterministic `WorkOrderAssignmentHistory` entry created only if none exists for that `workOrderId`.

### 4.3 Idempotency & Non-Destructive Re-Seed Behavior
- Re-running `npm run seed` executes **zero deletes** and **zero duplicate inserts**:
  - `user.upsert({ where: { email }, update: {} })`
  - `technicianProfile.upsert({ where: { employeeId }, update: { branch, currentArea, department, verificationStatus: VERIFIED, licenseExpiryDate } })` — intentionally does **not** overwrite `status` on existing rows if a live demo already transitioned a technician, unless the technician has an active seeded work order and still has default `OFF_DUTY`.
  - `serviceRequest.upsert({ where: { trackingNumber }, update: {} })`
  - `workOrder.upsert({ where: { orderNumber }, update: {} })`
- Result on 1st run and Nth run: exact same 42 demo technicians, 14 demo work orders, 0 duplicate rows, and Savar/EPZ untouched.

---

## 5. Live Availability Service & API Contract

### 5.1 Live Availability Resolution Rules (`src/services/availabilityService.ts`)

```mermaid
flowchart TD
    A["TechnicianProfile (isActive = true)"] --> B{"status == ON_LEAVE OR<br/>active APPROVED LeaveRequest today?"}
    B -->|"Yes"| C["availabilityStatus = ON_LEAVE"]
    B -->|"No"| D{"activeWorkOrders.length > 0?"}
    D -->|"Yes"| E["availabilityStatus = BUSY<br/>Attach primary activeWorkOrder<br/>(workOrderCode, status, location, problemTitle)"]
    D -->|"No"| F{"status IN [ON_JOB, TRAVELLING,<br/>UNAVAILABLE, BREAK, OFF_DUTY]?"}
    F -->|"Yes"| G["availabilityStatus = BUSY<br/>(activeWorkOrder = null)"]
    F -->|"No (status == AVAILABLE)"| H["availabilityStatus = AVAILABLE<br/>Eligible for recommendedTechnician"]
```

Where **active work order statuses** are:
```ts
export const ACTIVE_WORK_ORDER_STATUSES: WorkOrderStatus[] = [
  WorkOrderStatus.ASSIGNED,
  WorkOrderStatus.TRAVELLING,
  WorkOrderStatus.ON_SITE,
  WorkOrderStatus.WORK_COMPLETED_AWAITING_CONFIRMATION,
];
```

### 5.2 Primary Endpoint: `GET /api/technicians/availability`
- **Auth:** `requireAuth`, `authorize("DISPATCHER", "ADMIN")`
- **Route placement:** Registered in `src/routes/technicianRoutes.ts` **before** `/:id/*` routes.
- **Query Parameters:**
  | Param | Required | Description |
  | :--- | :---: | :--- |
  | `zone` | Conditional* | Target zone (e.g., `Mirpur 1`, `Mirpur 2`, `Savar`). Normalized via `normalizeZoneName()`. |
  | `trade` | Conditional* | Canonical trade from `CANONICAL_TRADES` (case-insensitive match). |
  | `serviceRequestId` | Optional | Auto-resolves `zone` (from `sr.zone ?? resolveZoneFromContext(...)`) and `trade` (`sr.category`) when `zone`/`trade` are omitted. |
  | `workOrderId` | Optional | Auto-resolves `zone` and `trade` from `WorkOrder` + linked `ServiceRequest`. |
  | `verifiedOnly` | Optional | `"true"` to restrict to `VERIFIED` technicians with non-expired credentials (defaults to `false` so all matching zone+trade techs are visible with verification badges, while recommendation prefers verified+valid). |

  *\*Either (`zone` + `trade`), `serviceRequestId`, or `workOrderId` must resolve at least a `zone` or `trade`; if both `zone` and `trade` are missing and no `serviceRequestId`/`workOrderId` is given, returns `400 Bad Request`.*

- **JSON Response Shape (`200 OK`):**
  ```json
  {
    "query": {
      "zone": "Mirpur 1",
      "trade": "Electrical and power systems",
      "serviceRequestId": null,
      "workOrderId": null,
      "verifiedOnly": false
    },
    "summary": {
      "totalCount": 3,
      "availableCount": 2,
      "busyCount": 1,
      "onLeaveCount": 0
    },
    "recommendedTechnician": {
      "id": "clx_tech_02",
      "userId": "clx_user_02",
      "employeeId": "TECH-M1-ELEC-02",
      "name": "Mahmudul Hasan",
      "email": "tech.m1.elec.02@voltops.test",
      "zone": "Mirpur 1",
      "branch": "Mirpur 1",
      "currentArea": "Mirpur 1",
      "trade": "Electrical and power systems",
      "designation": "Senior Electrical Technician",
      "skills": ["Electrical and power systems"],
      "availabilityStatus": "AVAILABLE",
      "rawStatus": "AVAILABLE",
      "verificationStatus": "VERIFIED",
      "licenseNumber": "BD-ELEC-M1-2026-02",
      "issuingAuthority": "Electrical Licensing Board (ELB) Bangladesh",
      "licenseExpiryDate": "2028-12-28T00:00:00.000Z",
      "licenseValid": true,
      "activeWorkOrderCount": 0,
      "activeWorkOrder": null,
      "isRecommended": true
    },
    "technicians": [
      {
        "id": "clx_tech_02",
        "userId": "clx_user_02",
        "employeeId": "TECH-M1-ELEC-02",
        "name": "Mahmudul Hasan",
        "email": "tech.m1.elec.02@voltops.test",
        "zone": "Mirpur 1",
        "branch": "Mirpur 1",
        "currentArea": "Mirpur 1",
        "trade": "Electrical and power systems",
        "designation": "Senior Electrical Technician",
        "skills": ["Electrical and power systems"],
        "availabilityStatus": "AVAILABLE",
        "rawStatus": "AVAILABLE",
        "verificationStatus": "VERIFIED",
        "licenseNumber": "BD-ELEC-M1-2026-02",
        "issuingAuthority": "Electrical Licensing Board (ELB) Bangladesh",
        "licenseExpiryDate": "2028-12-28T00:00:00.000Z",
        "licenseValid": true,
        "activeWorkOrderCount": 0,
        "activeWorkOrder": null,
        "isRecommended": true
      },
      {
        "id": "clx_tech_03",
        "userId": "clx_user_03",
        "employeeId": "TECH-M1-ELEC-03",
        "name": "Tanvir Ahmed",
        "email": "tech.m1.elec.03@voltops.test",
        "zone": "Mirpur 1",
        "branch": "Mirpur 1",
        "currentArea": "Mirpur 1",
        "trade": "Electrical and power systems",
        "designation": "Electrical Field Technician",
        "skills": ["Electrical and power systems"],
        "availabilityStatus": "AVAILABLE",
        "rawStatus": "AVAILABLE",
        "verificationStatus": "VERIFIED",
        "licenseNumber": "BD-ELEC-M1-2026-03",
        "issuingAuthority": "Electrical Licensing Board (ELB) Bangladesh",
        "licenseExpiryDate": "2028-12-28T00:00:00.000Z",
        "licenseValid": true,
        "activeWorkOrderCount": 0,
        "activeWorkOrder": null,
        "isRecommended": false
      },
      {
        "id": "clx_tech_01",
        "userId": "clx_user_01",
        "employeeId": "TECH-M1-ELEC-01",
        "name": "Kamrul Islam",
        "email": "tech.m1.elec.01@voltops.test",
        "zone": "Mirpur 1",
        "branch": "Mirpur 1",
        "currentArea": "Mirpur 1",
        "trade": "Electrical and power systems",
        "designation": "Lead Electrical Technician",
        "skills": ["Electrical and power systems"],
        "availabilityStatus": "BUSY",
        "rawStatus": "ON_JOB",
        "verificationStatus": "VERIFIED",
        "licenseNumber": "BD-ELEC-M1-2026-01",
        "issuingAuthority": "Electrical Licensing Board (ELB) Bangladesh",
        "licenseExpiryDate": "2028-12-28T00:00:00.000Z",
        "licenseValid": true,
        "activeWorkOrderCount": 1,
        "activeWorkOrder": {
          "id": "clx_wo_01",
          "workOrderCode": "WO-M1-ELEC-01",
          "status": "ON_SITE",
          "priority": "HIGH",
          "problemTitle": "Main distribution board breaker tripping under peak load",
          "location": "Sony Square Commercial Complex, Mirpur 1, Dhaka",
          "customerName": "Mirpur 1 Commercial Plaza"
        },
        "isRecommended": false
      }
    ]
  }
  ```

### 5.3 Ordering & Recommendation Determinism
1. **Sort Priority:**
   - `availabilityStatus`: `AVAILABLE` (0) → `BUSY` (1) → `ON_LEAVE` (2)
   - Within `AVAILABLE`: `VERIFIED` + `licenseValid` first → then `employeeId` ascending.
   - Within `BUSY`: fewest `activeWorkOrderCount` first → then `employeeId` ascending.
   - Within `ON_LEAVE`: `employeeId` ascending.
2. **`recommendedTechnician` Selection:**
   - First technician with `availabilityStatus === "AVAILABLE"`, `verificationStatus === "VERIFIED"`, and `licenseValid === true`.
   - Fallback: first `AVAILABLE` technician (if none verified).
   - Otherwise `null` (when `availableCount === 0`).

### 5.4 Complementary Enhancements to Existing Endpoints
- **`GET /api/technicians/zones`** (`DISPATCHER`, `ADMIN`): Returns `{ primaryZones: ["Mirpur 1", "Mirpur 2"], trades: CANONICAL_TRADES }` plus per-zone live counts (`totalCount`, `availableCount`, `busyCount`, `onLeaveCount`) for Dispatcher zone filter pills.
- **`GET /api/technicians`** (`DISPATCHER`, `ADMIN`): Add optional `?zone=` filter matching `branch` or `currentArea` (case-insensitive) alongside existing `?status=`, `?trade=`, `?verified=`.
- **`GET /api/dispatch/match/:workOrderId`** (`DISPATCHER`, `ADMIN`): Enrich each ranked candidate with `zone`, `availabilityStatus`, and `activeWorkOrder` (`workOrderCode`, `location`, `status`), and use `resolveZoneFromContext()` for zone-aware proximity scoring without breaking Savar/EPZ `customer.hub` matching.

---

## 6. Live State Transition Design (`workOrderController.ts`)

| Action & Endpoint | Required Transactional Side Effect on `TechnicianProfile` | Socket.IO Event |
| :--- | :--- | :--- |
| **Assign Technician**<br>`PATCH /api/work-orders/:id/assign` | 1. Update newly assigned technician's `status` → `TechnicianStatus.ON_JOB` (so live availability immediately flips `AVAILABLE` → `BUSY`).<br>2. If **reassigned** away from `previousTechnicianId !== technician.id`, count `previousTechnicianId`'s remaining active work orders (`id != workOrder.id`, `status notIn [COMPLETED, CANCELLED]`) and check no active approved leave; if `0` and not on leave, reset `previousTechnicianId.status` → `TechnicianStatus.AVAILABLE`. | Existing `work-order:assigned` + `technician:availability-changed` to `dispatcher` room |
| **Status Update**<br>`PATCH /api/work-orders/:id/status` | - `TRAVELLING` → `TechnicianStatus.TRAVELLING` (`BUSY`).<br>- `ON_SITE` → `TechnicianStatus.ON_JOB` (`BUSY`).<br>- `WORK_COMPLETED_AWAITING_CONFIRMATION` → remains `BUSY` until sign-off.<br>- `CANCELLED` / `UNASSIGNED` → if `otherActive === 0` and no active approved leave (`status !== ON_LEAVE`), reset → `TechnicianStatus.AVAILABLE`. | Existing `work-order:status-changed` + `technician:availability-changed` (on `CANCELLED` / `UNASSIGNED`) |
| **Dispatcher Sign-Off**<br>`POST /api/work-orders/:id/sign-off` | Marks `WorkOrder` = `COMPLETED`, `ServiceRequest` = `RESOLVED`. Counts `remainingActive` active work orders for `assignedTechnicianId`; if `0` and technician is not `ON_LEAVE` (and has no active approved leave today), resets `status` → `TechnicianStatus.AVAILABLE`. | Existing `work-order:completed` + `technician:availability-changed` to `dispatcher` room |

> **Mock-Safety Note for Existing Vitest Suites:** Guard all new transactional Prisma calls (`tx.technicianProfile?.update`, `tx.workOrder?.count`, `tx.leaveRequest?.findFirst`) with `typeof ... === "function"` checks (matching the existing convention in `workOrderController.ts` L584, L603, L1046) so existing unit tests with minimal Prisma mocks continue passing without breakage.
