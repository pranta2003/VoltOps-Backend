# VoltOps Backend — Hybrid Pricing & Fair Billing Architecture

## 1. Business Model Upgrade Summary

Replaces legacy time-window plans (`PLAN_A` ৳1,200/15 visits, `PLAN_B` ৳2,500/25 visits, `PLAN_C` ৳4,000/30 visits) with a B2B **Hybrid Pricing + Fair Billing** model while preserving canonical plan codes (`PLAN_A`–`PLAN_D`) so existing `coverage_plans`, `customer_subscriptions`, `work_orders.planCodeSnapshot`, and foreign-key relations never break.

| Plan Code | New Plan Name | Billing Model | Monthly Fee (Excl. VAT) | Monthly Total (+5% VAT) | Visits / Cycle | Preventive Checkups | Window & SLA | Flat-Rate Task Discount |
| :--- | :--- | :--- | :---: | :---: | :---: | :---: | :--- | :---: |
| `PLAN_A` | Pay-As-You-Go (On-Demand) | `PAY_AS_YOU_GO` | ৳0 | ৳0 (no SSLCommerz) | Unbounded (pay per visit: ৳350 fee + task + parts) | 0 | 08:00–17:00 scheduling, no emergency SLA (`arrivalSlaMinutes: null`) | 0% |
| `PLAN_B` | Office Care (Monthly AMC) | `AMC_SUBSCRIPTION` | ৳3,500 | ৳3,675 | 4 standard visits | 1 / month | 08:00–17:00 window, standard scheduled response (`arrivalSlaMinutes: null`) | 10% |
| `PLAN_C` | 24/7 Priority SLA | `PRIORITY_SLA` | ৳8,000 | ৳8,400 | 8 service visits | 2 / month | 24/7 emergency priority, 30–40 min emergency arrival SLA (`arrivalSlaMinutes: 40`) | 0% (priority coverage) |
| `PLAN_D` | Enterprise Custom | `ENTERPRISE_CUSTOM` | Custom Quote (`null`) | Custom | Custom (`customIncludedVisits`) | Custom | Custom SLA (`customArrivalSlaMinutes`), multi-facility scaling | Negotiated |

> **SLA Engine Decision (`PLAN_B` vs `PLAN_C`):** Under the new model, `PLAN_B` operates in the 08:00–17:00 scheduled window without an emergency arrival timer (`arrivalSlaMinutes: null`), while `PLAN_C` carries the **30–40 min emergency arrival SLA**, enforced server-side with `arrivalSlaMinutes: 40` (ceiling deadline = `slaStartAt + 40 min`) so `evaluateArrivalSla()` evaluates breaches accurately.

### Fair Billing Policy (3 Pillars)
1. **Standard Repairs → Flat-Rate Price Book:** Fixed BDT price per standard task regardless of whether the repair takes 10 minutes or 2 hours.
2. **Complex Jobs → ৳350 Inspection + Upfront Capped Quote:** Fixed ৳350 diagnostic/visit fee plus written capped quote approved by the customer before work begins.
3. **Quality Guarantee → 7-Day Free Rework:** Same-issue rework within 7 calendar days of completion is covered at ৳0 labor.

---

## 2. Codebase Audit — Exact Impacted Files

### Database & Seed
| File | Current Behavior | Required Change |
| :--- | :--- | :--- |
| `prisma/schema.prisma` | `CoveragePlan` (L262–276) has `code`, `name`, `coverageWindow`, `includedVisits Int?`, `arrivalSlaMinutes Int?`, `isActive`. `VisitAllowance.includedVisits` is non-null `Int`. | Add optional/defaulted metadata columns to `CoveragePlan` (additive only; see §3). Keep all existing columns, tables, and enums untouched. |
| `prisma/seed.ts` | Upserts `PLAN_A` (5 visits, `null` SLA), `PLAN_B` (10 visits, 40m SLA), `PLAN_C` (15 visits, 20m SLA), `PLAN_D` (`null`). Seeds demo customer on `PLAN_B` with `VisitAllowance(10, 1, 9)` and `WO-2001` with `+40m` SLA. | Sync `planDefs` from centralized catalog (`PLAN_A`: `null` visits / `null` SLA, `PLAN_B`: 4 visits / `null` SLA, `PLAN_C`: 8 visits / 40m SLA, `PLAN_D`: `null`). Update seeded `PLAN_B` `VisitAllowance` to `(includedVisits: 4, consumedVisits: 1, remainingVisits: 3)` and `WO-2001` SLA snapshot accordingly. |

### Controllers & Business Logic
| File | Current Behavior | Required Change |
| :--- | :--- | :--- |
| `src/controllers/customerController.ts` | Hardcodes `TIER_PLAN_A` (৳1,200 / 15 visits), `TIER_PLAN_A_12HR` (৳1,800 / 20 visits), `TIER_PLAN_B` (৳2,500 / 25 visits / 40m), `TIER_PLAN_C` (৳4,000 / 30 visits / 20m), `TIER_PLAN_D` (৳6,000 / 30 visits) in `PLAN_TIER_MAP` (L343–412); `initSslcommerzSession` (L700–810) sends all plans to SSLCommerz (`baseAmount * 1.05`); `PLAN_BASE_PRICE_BY_CODE` (L1044–1049) synthesizes paid `SUBSCRIPTION` receipts in `getCustomerInvoices` (L1099–1119); `getCustomerSubscription` (L88–136) assumes numeric `includedVisits`. | Import canonical plan definitions from `src/constants/pricingCatalog.ts`. Add new plan slugs (`pay-as-you-go`, `payg`, `on-demand`, `office-care`, `amc`, `priority-sla`) while keeping legacy slugs (`8hr`, `8hr-daily`, `247-standard`, `247-priority`, `custom-coverage`) mapped for backward compatibility. Implement `PLAN_A` zero-fee direct activation bypass (§4), block `PLAN_D` self-checkout on SSLCommerz, handle `PLAN_A` unbounded allowance in `getCustomerSubscription`, and skip synthetic ৳0 monthly receipts in `getCustomerInvoices`. |
| `src/controllers/requestController.ts` | Auto-provisions `PLAN_A` with `includedVisits: 15` (L197–238). Only bypasses `remainingVisits <= 0` (`403`) for `PLAN_D` with `customIncludedVisits === null` (L240–251). | Auto-provision `PLAN_A` as Pay-As-You-Go (`includedVisits: null` on `CoveragePlan`; allowance created with `0` or omitted). Treat `PLAN_A` (Pay-As-You-Go) as unbounded on-demand so `remainingVisits <= 0` never returns `403` for `PLAN_A`. |
| `src/controllers/workOrderController.ts` | On conversion `POST /api/work-orders` (L240–260), throws `403` if `remainingVisits <= 0` unless `PLAN_D` with `customIncludedVisits === null`, and decrements `remainingVisits`. | Bypass `remainingVisits <= 0` guard and skip `remainingVisits` decrement for `PLAN_A` (still increment `consumedVisits` if a `VisitAllowance` row exists, and write `VisitUsageLedger` for auditability). Keep strict allowance enforcement for `PLAN_B` (4 visits) and `PLAN_C` (8 visits). |
| `src/services/slaService.ts` | `PLAN_DEFAULT_SLA_MINUTES` (L8–12): `PLAN_A: null`, `PLAN_B: 40`, `PLAN_C: 20`. | Update defaults to `PLAN_A: null`, `PLAN_B: null`, `PLAN_C: 40` (30–40 min emergency arrival SLA), and keep `PLAN_D` using `customArrivalSlaMinutes ?? null`. |

### AI Support Assistant & RAG
| File | Current Behavior | Required Change |
| :--- | :--- | :--- |
| `src/services/ai/systemPrompt.ts` | Hardcodes old plans & SLAs in `PLATFORM FACTS` (L27–31) and competitor comparison guidance (`20-minute/40-minute`, L41). | Update `PLATFORM FACTS` to the 4 hybrid plans, ৳350 inspection fee, 10% AMC discount, 30–40 min `PLAN_C` SLA, and the 3 Fair Billing Policy rules (Flat-Rate Price Book, Capped Quote, 7-Day Free Rework). |
| `src/services/ai/ragStore.ts` | `coverage-plans` chunk (L10–51) & `arrival-sla` chunk (L53–76) embed `1200/2500/4000`, `15/25/30` visits, and `40m/20m` SLAs in EN + BN. | Update EN + BN chunks and keywords (`pay-as-you-go`, `payg`, `350`, `office care`, `amc`, `3500`, `8000`, `preventive`, `flat-rate`, `fair billing`, `rework`, `capped quote`). Add a dedicated `fair-billing-and-price-book` RAG chunk (EN + BN). |
| `src/services/ai/cacheRouter.ts` | Summarizes customer plan as `${d.remainingVisits} visits remaining` (L165–167). | Format `PLAN_A` as `Pay-As-You-Go (on-demand)` when `planCode === "PLAN_A"` or `remainingVisits === null`, avoiding `"0 visits remaining"` confusion. |
| `src/services/ai/tools.ts` | `getMySubscription` (L46–69) returns `includedVisits` and `remainingVisits` from `visitAllowance`. | Return `includedVisits: null, remainingVisits: null, billingModel: "PAY_AS_YOU_GO"` for `PLAN_A` so AI tool output stays accurate. |

### Routing, Docs & Middleware
| File | Current Behavior | Required Change |
| :--- | :--- | :--- |
| `src/routes/index.ts` | Mounts all `/api/*` routers (L22–50). | Mount new public pricing router at `/pricing` (`GET /api/pricing/catalog`, `GET /api/pricing/price-book`). |
| `src/middleware/cloudflare.ts` | Sets `public, max-age=60, s-maxage=300` only on `/` and `/api/docs.json`; sets `no-store` on other `/api/*`. | Allow short public caching on `GET /api/pricing/catalog` and `GET /api/pricing/price-book` (static public pricing data). |
| `src/docs/openapi.ts` | Documents `/api/customers/subscription/activate` with old tier examples (`8hr`, `12hr`, `24hr`, L171–205); lacks `/api/customers/subscription/sslcommerz/init` and `/api/pricing/*` specs. | Update subscription schema descriptions/examples to hybrid plan codes/slugs; document zero-fee `PLAN_A` behavior and new `/api/pricing/*` endpoints. |

### Test Suite
| File | Current Assertions Impacted |
| :--- | :--- |
| `tests/customers.test.ts` | L123–164 (`247-standard` 25 visits, `247-priority` 30 visits, `8hr-daily` 15 visits); L254–333 (`PLAN_A` invoice receipt `subtotal: 1200, vatAmount: 60, totalAmount: 1260`). Add zero-fee `PLAN_A` SSLCommerz bypass + `PLAN_B` ৳3,675 / `PLAN_C` ৳8,400 tests. |
| `tests/preDefenseBatch.test.ts` | L266–391: asserts `PLAN_A` sends `1260.00` BDT to SSLCommerz and tests Card+IPN idempotency using `PLAN_A`. Update to assert `PLAN_A` bypasses SSLCommerz cleanly (`zero_fee_direct`), and test SSLCommerz amount (`3675.00` for `PLAN_B` / `8400.00` for `PLAN_C`) + Card/IPN idempotency on `PLAN_B`. |
| `tests/sla.test.ts` | L15–29: asserts `PLAN_B` = `+40m` and `PLAN_C` = `+20m`. Update to `PLAN_A` = `null`, `PLAN_B` = `null`, `PLAN_C` = `+40m`, `PLAN_D` = custom. |
| `tests/workOrders.test.ts` | L93–115: uses `PLAN_B` with `arrivalSlaMinutes: 40` and `remainingVisits: 5`. Update mock/assertions (`PLAN_B` 4 visits / `null` SLA or `PLAN_C` 8 visits / 40m SLA) and add `PLAN_A` unbounded conversion test. |
| `tests/requests.test.ts` | L85–109: tests `403` visit exhaustion on `PLAN_B` (still valid). Add test verifying `PLAN_A` never hits `403` visit exhaustion. |
| `tests/chatAgent.eval.test.ts` | L40–54, L103–104, L209, L272–294, L412–445, L470–515: asserts old `2,500`/`4,000`, `40-minute`/`20-minute`, `30 visits`. Update expectations to hybrid pricing & Fair Billing RAG chunks. |

---

## 3. Schema Safety Rule (Additive-Only, `prisma db push` Safe)

> **Hard Constraint:** Production/staging Postgres runs `npm run db:sync` (`prisma db push --skip-generate`). **Never** drop tables, drop columns, rename columns, or narrow nullability on existing columns.

### Safe Additive Changes to `prisma/schema.prisma`
Add only nullable or defaulted fields on `CoveragePlan`:

```prisma
model CoveragePlan {
  id                         String   @id @default(cuid())
  code                       String   @unique // "PLAN_A" | "PLAN_B" | "PLAN_C" | "PLAN_D"
  name                       String
  coverageWindow             String
  includedVisits             Int?     // null for PLAN_A (pay-per-visit) & PLAN_D (custom)
  arrivalSlaMinutes          Int?     // null for PLAN_A, PLAN_B, unnegotiated PLAN_D; 40 for PLAN_C
  // --- Additive Hybrid Pricing metadata (safe for prisma db push) ---
  billingModel               String   @default("SUBSCRIPTION") // "PAY_AS_YOU_GO" | "AMC_SUBSCRIPTION" | "PRIORITY_SLA" | "ENTERPRISE_CUSTOM"
  monthlyPriceBdt            Int?     // 0 for PLAN_A, 3500 for PLAN_B, 8000 for PLAN_C, null for PLAN_D
  inspectionFeeBdt           Int      @default(350)
  preventiveCheckupsPerMonth Int      @default(0) // 0, 1, 2, 0(custom)
  flatRateDiscountPercent    Int      @default(0) // 0, 10, 0, 0
  slaSummary                 String?  // human-readable SLA label
  isActive                   Boolean  @default(true)
  createdAt                  DateTime @default(now())
  updatedAt                  DateTime @updatedAt

  subscriptions CustomerSubscription[]

  @@map("coverage_plans")
}
```

### Backward-Compatibility Guarantees
- **Existing `CustomerSubscription` rows:** Continue referencing `CoveragePlan.id` by FK; `PLAN_A`–`PLAN_D` codes stay identical.
- **Existing `VisitAllowance` rows:** Keep `includedVisits Int` unchanged. For `PLAN_A` subscriptions, `VisitAllowance` may either be omitted (`null`) or initialized with `includedVisits: 0, consumedVisits: 0, remainingVisits: 0` while `requestController.ts` & `workOrderController.ts` treat `plan.code === "PLAN_A"` as unbounded pay-per-visit. (Keeping `VisitAllowance` present with `includedVisits: 0` also allows `VisitUsageLedger` to continue recording every on-demand conversion with `delta: -1` and `consumedVisits` tracking without schema changes!)
- **Existing `WorkOrder.planCodeSnapshot` & `Invoice` rows:** Untouched; historical invoices retain their stored `subtotal`, `vatAmount`, and `totalAmount`.

---

## 4. Payment & Activation Flow (`PLAN_A` ৳0/mo vs `PLAN_B` / `PLAN_C` SSLCommerz)

### Why `PLAN_A` Must Bypass SSLCommerz
SSLCommerz v4 (`/gwprocess/v4/api.php`) rejects `total_amount <= 0` (`FAILED` / minimum transaction validation error). Sending `PLAN_A` (`priceBdt: 0`) through `initSslcommerzSession` would break customer onboarding.

### Unified Flow by Plan Code

```mermaid
flowchart TD
    A["Client selects plan"] --> B{"Endpoint called"}
    B -->|"POST /api/customers/subscription/activate"| C{"Plan Code?"}
    B -->|"POST /api/customers/subscription/sslcommerz/init"| D{"Plan Code?"}

    C -->|"PLAN_A (৳0/mo)"| E["Direct activation: paymentMethod optional<br/>Write AuditLog SUBSCRIPTION_ACTIVATED_PAYG<br/>Invalidate Redis sub:<customerId>"]
    C -->|"PLAN_B / PLAN_C"| F["Activate with verified paymentMethod / txId"]
    C -->|"PLAN_D"| G["400: Custom Quote required (or Admin-provisioned)"]

    D -->|"PLAN_A (৳0/mo)"| H["Short-circuit BEFORE SSLCommerz HTTP call<br/>Call activateSubscriptionForUser(tranId: PAYG-...)<br/>Write AuditLog idempotency record<br/>Return 200 { activated: true, mode: 'zero_fee_direct', gatewayUrl: '<frontend>/customer?payment=success&plan=PLAN_A' }"]
    D -->|"PLAN_B (৳3,500 + 5% VAT = ৳3,675)<br/>PLAN_C (৳8,000 + 5% VAT = ৳8,400)"| I["POST SSLCommerz v4 gwprocess<br/>(or hosted_sandbox_fallback on timeout)<br/>Return { gatewayUrl, tranId, mode }"]
    I --> J["SSLCommerz /success or /ipn callback<br/>validateSslcommerzValId()<br/>Idempotent AuditLog check (SSLCOMMERZ_SUBSCRIPTION_ACTIVATED)<br/>Activate subscription + VisitAllowance"]
    D -->|"PLAN_D (Custom)"| K["400: Contact sales for Enterprise Custom quote"]
```

### Key Implementation Rules
1. **`initSslcommerzSession` (`src/controllers/customerController.ts`):**
   - If `tierDef.code === "PLAN_D"` (or `tierDef.priceBdt === null`): return `400` (`"Enterprise Custom (PLAN_D) requires a tailored quote. Please contact VoltOps sales."`).
   - If `tierDef.priceBdt === 0` (`PLAN_A`):
     - Do **not** call `sslcommerzHttpsRequest`.
     - Generate `tranId = "PAYG-${Date.now()}-${userId.slice(-4)}"`.
     - Call `activateSubscriptionForUser({ userId, plan: "PLAN_A", billingCycle, facilityName, address: facilityAddress, tranId, auditAction: "SUBSCRIPTION_ACTIVATED_PAYG" })`.
     - Return `200` with:
       ```json
       {
         "activated": true,
         "mode": "zero_fee_direct",
         "planCode": "PLAN_A",
         "tranId": "PAYG-1735300000000-st-1",
         "gatewayUrl": "<FRONTEND_URL>/customer?payment=success&plan=PLAN_A&mode=payg&tran_id=PAYG-...",
         "subscription": { "...": "..." }
       }
       ```
     - Returning `gatewayUrl` pointing to the success page keeps any frontend that unconditionally does `window.location.href = data.gatewayUrl` working seamlessly without a `৳0` gateway failure.
   - For `PLAN_B` (`3500`) and `PLAN_C` (`8000`):
     - Compute `baseAmount = isAnnual ? tierDef.priceBdt * 12 : tierDef.priceBdt` and `totalAmount = Math.round(baseAmount * 1.05)` (`3675.00` for `PLAN_B` monthly, `8400.00` for `PLAN_C` monthly).
     - Keep existing SSLCommerz v4 POST, hosted sandbox fallback, `validateSslcommerzValId`, and transactional `AuditLog` idempotency (`category: BILLING`, `action: "SSLCOMMERZ_SUBSCRIPTION_ACTIVATED"`, `targetId: tranId`).
2. **`activateSubscriptionForUser` (`src/controllers/customerController.ts`):**
   - Upsert/sync `CoveragePlan` metadata if missing (and prefer `seed.ts` to keep existing DB rows updated).
   - For `PLAN_A`: create `VisitAllowance` with `includedVisits: 0, consumedVisits: 0, remainingVisits: 0` (unlimited flag derived from `plan.code === "PLAN_A"`).
   - For `PLAN_B`: `includedVisits: 4, remainingVisits: 4`.
   - For `PLAN_C`: `includedVisits: 8, remainingVisits: 8`.
3. **`getCustomerInvoices` (`src/controllers/customerController.ts`):**
   - Update `PLAN_BASE_PRICE_BY_CODE` to `{ PLAN_A: 0, PLAN_B: 3500, PLAN_C: 8000 }` (`PLAN_D: null`).
   - Do **not** generate synthetic `SUBSCRIPTION` receipt rows when `subtotal <= 0` (i.e., `PLAN_A` Pay-As-You-Go has no monthly subscription bill; customers are billed per Work Order invoice via `Invoice` table).
   - Update `activePlan.slaLabel`:
     - `PLAN_C`: `"30–40 Minute Emergency Arrival SLA"` (when `arrivalSlaMinutes === 40`)
     - `PLAN_B`: `"08:00–17:00 Scheduled Window (1 Preventive Checkup/mo)"`
     - `PLAN_A`: `"On-Demand Scheduling (08:00–17:00)"`
     - `PLAN_D`: custom SLA label or `"Custom Enterprise SLA"`.

---

## 5. Static Catalog & Public API Design (Fair Billing + Flat-Rate Price Book)

### Single Source of Truth: `src/constants/pricingCatalog.ts`
Centralize all plan definitions, legacy/new slug aliases, Fair Billing Policy rules, and the sample Flat-Rate Task Price Book in one typed module imported by `seed.ts`, `customerController.ts`, `pricingController.ts`, `slaService.ts`, and AI RAG/prompt builders.

#### Proposed TypeScript Interfaces
```ts
import { CanonicalTrade } from "./trades";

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
  monthlyPriceBdt: number | null;       // 0 | 3500 | 8000 | null
  vatRate: number;                      // 0.05
  monthlyTotalWithVatBdt: number | null;// 0 | 3675 | 8400 | null
  inspectionFeeBdt: number;             // 350 for PLAN_A, 0 for included visits on AMC/Priority
  coverageWindow: string;               // "08:00–17:00" | "24/7" | "Custom"
  includedVisits: number | null;        // null (unbounded PAYG) | 4 | 8 | null (custom)
  preventiveCheckupsPerMonth: number | null; // 0 | 1 | 2 | null (custom)
  arrivalSlaMinutes: number | null;     // null | null | 40 | null (custom)
  slaSummary: string;
  flatRateDiscountPercent: number;      // 0 | 10 | 0 | 0
  supportsSelfCheckout: boolean;        // true (direct) | true (SSLCommerz) | true (SSLCommerz) | false (quote)
  requiresPaymentGateway: boolean;      // false | true | true | false
  highlights: string[];
}

export interface FairBillingRule {
  id: "FLAT_RATE_STANDARD" | "CAPPED_QUOTE_COMPLEX" | "SEVEN_DAY_REWORK";
  title: string;
  summary: string;
  inspectionFeeBdt?: number;
  reworkWarrantyDays?: number;
}

export interface FlatRateTaskItem {
  code: string;                 // e.g. "ELEC-MCB-01"
  serviceGroup:
    | "Electrical"
    | "HVAC/AC"
    | "CCTV/Security"
    | "Plumbing"
    | "Generator"
    | "IT/Network"
    | "Access Control"
    | "IT Support"
    | "Facility Maintenance";
  trade: CanonicalTrade;        // maps 1:1 to CANONICAL_TRADES
  taskName: string;
  description: string;
  flatRateBdt: number;          // labor flat rate (excl. spare parts & 5% VAT)
  amcDiscountedBdt: number;     // 10% off for PLAN_B Office Care
  partsIncluded: false;
  warrantyDays: 7;
}
```

### Sample Flat-Rate Task Price Book (Mapped to All 7 Canonical Trades)

| Code | Service Group | Canonical Trade (`CANONICAL_TRADES`) | Standard Task | Flat Rate (BDT) | PLAN_B (-10%) |
| :--- | :--- | :--- | :--- | :---: | :---: |
| `ELEC-01` | Electrical | `Electrical and power systems` | MCB / RCCB breaker replacement (up to 63A) | ৳600 | ৳540 |
| `ELEC-02` | Electrical | `Electrical and power systems` | Distribution board (DB) thermal check & loose lug tightening | ৳800 | ৳720 |
| `GEN-01` | Generator | `Electrical and power systems` | Standby generator battery, coolant & AVR diagnostic service | ৳1,500 | ৳1,350 |
| `GEN-02` | Generator | `Electrical and power systems` | ATS (Auto Transfer Switch) contactor testing & relay reset | ৳1,200 | ৳1,080 |
| `HVAC-01` | HVAC/AC | `AC, HVAC, and cooling` | Split AC (1.5–2 Ton) jet-wash servicing & drainage flush | ৳900 | ৳810 |
| `HVAC-02` | HVAC/AC | `AC, HVAC, and cooling` | AC capacitor replacement & cooling pressure check | ৳1,100 | ৳990 |
| `CCTV-01` | CCTV/Security | `CCTV and security` | IP/HD camera fault diagnosis, BNC/RJ45 re-termination & focus | ৳650 | ৳585 |
| `CCTV-02` | CCTV/Security | `CCTV and security` | NVR/DVR HDD health check & remote viewing reconfiguration | ৳850 | ৳765 |
| `ACC-01` | Access Control | `CCTV and security` | Biometric / RFID door lock alignment & power-supply reset | ৳950 | ৳855 |
| `PLMB-01` | Plumbing | `Plumbing and water systems` | Commercial sink/toilet flush valve or angle-stop replacement | ৳550 | ৳495 |
| `PLMB-02` | Plumbing | `Plumbing and water systems` | Pressure pump air-lock clearing & float switch calibration | ৳850 | ৳765 |
| `NET-01` | IT/Network | `Internet, networking, and hardware` | Cat6/fiber patch troubleshooting & router/switch port recovery | ৳750 | ৳675 |
| `NET-02` | IT/Network | `Internet, networking, and hardware` | Office Wi-Fi Access Point mount, PoE check & SSID tuning | ৳900 | ৳810 |
| `IT-01` | IT Support | `IT and software support` | Workstation OS/printer/network-share troubleshooting (per unit) | ৳700 | ৳630 |
| `FAC-01` | Facility Maintenance | `Facility maintenance` | Commercial door closer, hinge, or ceiling-tile/fixture repair | ৳600 | ৳540 |

### Public Read-Only Endpoints (New)
Mount under `/api/pricing` in `src/routes/index.ts` (no auth required; cached publicly via `cloudflareMiddleware` for `max-age=60, s-maxage=300`):
- **`GET /api/pricing/catalog`**: Returns `{ currency: "BDT", vatRate: 0.05, plans, fairBillingPolicy, priceBookSummary }`.
- **`GET /api/pricing/price-book`**: Returns `{ currency: "BDT", vatRate: 0.05, inspectionFeeBdt: 350, reworkWarrantyDays: 7, fairBillingPolicy, items }`, supporting optional query filters `?trade=<CanonicalTrade>` and `?group=<ServiceGroup>`.
