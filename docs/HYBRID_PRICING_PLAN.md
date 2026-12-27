# VoltOps Backend — Hybrid Pricing Implementation & Verification Plan

Follow these steps in order. Keep all schema changes additive and preserve `PLAN_A`–`PLAN_D` codes throughout.

---

## Phase 1: Single Source of Truth & Additive Schema

- [ ] **1.1 Create centralized pricing & Fair Billing catalog** (`src/constants/pricingCatalog.ts`)
  - Define `HYBRID_PLANS` (`PLAN_A`, `PLAN_B`, `PLAN_C`, `PLAN_D`), `PLAN_ALIAS_MAP` (new slugs + backward-compatible legacy slugs `8hr`, `8hr-daily`, `12hr`, `24hr`, `standard`, `247-standard`, `priority`, `247-priority`, `enterprise`, `custom`, `custom-coverage`), `FAIR_BILLING_POLICY` (3 rules), and `FLAT_RATE_PRICE_BOOK` (mapped to `CANONICAL_TRADES` + service groups).
  - Export helper `resolvePlanTier(rawPlan: string)` and `PLAN_BASE_PRICE_BY_CODE`.

- [ ] **1.2 Apply additive-only Prisma schema fields** (`prisma/schema.prisma`)
  - Add nullable/defaulted metadata fields to `CoveragePlan`: `billingModel`, `monthlyPriceBdt`, `inspectionFeeBdt`, `preventiveCheckupsPerMonth`, `flatRateDiscountPercent`, `slaSummary`.
  - Verify zero dropped/renamed tables or columns.

- [ ] **1.3 Update idempotent database seed** (`prisma/seed.ts`)
  - Replace hardcoded `planDefs` (5/10/15 visits, 40m/20m SLA) with `HYBRID_PLANS` from `src/constants/pricingCatalog.ts`.
  - Ensure `coveragePlan.upsert` updates existing `PLAN_A`–`PLAN_D` rows with the new names, windows, visit counts (`null`, `4`, `8`, `null`), SLAs (`null`, `null`, `40`, `null`), and additive metadata.
  - Update seeded demo customer (`PLAN_B` Office Care) `VisitAllowance` to `includedVisits: 4, consumedVisits: 1, remainingVisits: 3` and adjust `WO-2001` `slaDeadline` (`null` for `PLAN_B`).

---

## Phase 2: Subscriptions, Zero-Fee `PLAN_A`, Visits & SLA Engine

- [ ] **2.1 Update server-side SLA engine** (`src/services/slaService.ts`)
  - Set `PLAN_DEFAULT_SLA_MINUTES` to `{ PLAN_A: null, PLAN_B: null, PLAN_C: 40 }`.
  - Keep `PLAN_D` using `customArrivalSlaMinutes ?? null` and `evaluateArrivalSla()` unchanged.

- [ ] **2.2 Refactor subscription activation & SSLCommerz flow** (`src/controllers/customerController.ts`)
  - Replace local `TIER_PLAN_*` constants and `PLAN_TIER_MAP` with `resolvePlanTier()` from `src/constants/pricingCatalog.ts`.
  - In `activateSubscriptionSchema`: keep `paymentMethod` optional (and accept `"NONE"` for `PLAN_A`).
  - In `activateSubscriptionForUser`:
    - Sync/create `CoveragePlan` with new catalog metadata.
    - Provision `VisitAllowance` as `0/0/0` (unbounded) for `PLAN_A`, `4/0/4` for `PLAN_B`, `8/0/8` for `PLAN_C`, and custom for `PLAN_D`.
    - Support custom `auditAction` so direct `PLAN_A` activations log `SUBSCRIPTION_ACTIVATED_PAYG` while paid SSLCommerz activations continue logging `SSLCOMMERZ_SUBSCRIPTION_ACTIVATED` with `tranId` idempotency.
  - In `initSslcommerzSession`:
    - Reject `PLAN_D` with `400` (custom quote required).
    - Short-circuit `PLAN_A` (`monthlyPriceBdt === 0`) **before** calling SSLCommerz: activate directly via `activateSubscriptionForUser` and return `200 { activated: true, mode: "zero_fee_direct", planCode: "PLAN_A", tranId, gatewayUrl, subscription }`.
    - Keep `PLAN_B` (`3500 * 1.05 = 3675.00 BDT`) and `PLAN_C` (`8000 * 1.05 = 8400.00 BDT`) on SSLCommerz v4 + hosted sandbox fallback + `validateSslcommerzValId` + `AuditLog` idempotency.
  - In `getCustomerSubscription`:
    - Return `isUnlimited: true` / `includedVisits: null, remainingVisits: null` for `PLAN_A` (and unnegotiated `PLAN_D`) while keeping `consumedVisits` accurate.
  - In `getCustomerInvoices`:
    - Update `PLAN_BASE_PRICE_BY_CODE` (`PLAN_A: 0`, `PLAN_B: 3500`, `PLAN_C: 8000`).
    - Skip synthetic `SUBSCRIPTION` receipts for `৳0` (`PLAN_A`) and unquoted `PLAN_D` subscriptions.
    - Update `activePlan.slaLabel` to reflect the new plan SLA summaries.

- [ ] **2.3 Allow unbounded Pay-As-You-Go requests & conversions** (`src/controllers/requestController.ts`, `src/controllers/workOrderController.ts`)
  - In `requestController.ts`: update `PLAN_A` auto-provisioning to new Pay-As-You-Go metadata; bypass the `remainingVisits <= 0` (`403`) check when `activeSub.plan.code === "PLAN_A"` (in addition to `PLAN_D` with `customIncludedVisits === null`).
  - In `workOrderController.ts`: bypass the `remainingVisits <= 0` (`403`) check and skip `remainingVisits` decrement for `PLAN_A` (still increment `consumedVisits` and write the `VisitUsageLedger` audit entry when `visitAllowance` exists).

---

## Phase 3: Public Pricing API, Caching & OpenAPI Docs

- [ ] **3.1 Add pricing controller & routes** (`src/controllers/pricingController.ts`, `src/routes/pricingRoutes.ts`, `src/routes/index.ts`)
  - Implement `GET /api/pricing/catalog` (plans + Fair Billing Policy + price book summary).
  - Implement `GET /api/pricing/price-book` (flat-rate tasks with optional `?trade=` and `?group=` filters).
  - Mount `/pricing` in `src/routes/index.ts`.

- [ ] **3.2 Enable public CDN caching for static pricing routes** (`src/middleware/cloudflare.ts`)
  - Allow `Cache-Control: public, max-age=60, s-maxage=300` on `GET /api/pricing/catalog` and `GET /api/pricing/price-book`.

- [ ] **3.3 Update OpenAPI / Swagger specification** (`src/docs/openapi.ts`)
  - Update `/api/customers/subscription/activate` tier descriptions/examples.
  - Add `/api/customers/subscription/sslcommerz/init` (documenting `zero_fee_direct` for `PLAN_A` and `400` for `PLAN_D`).
  - Add `/api/pricing/catalog` and `/api/pricing/price-book` schemas and example payloads.

---

## Phase 4: AI Assistant Knowledge & Tools Sync

- [ ] **4.1 Update AI system prompt** (`src/services/ai/systemPrompt.ts`)
  - Replace old plan prices/visits/SLAs in `PLATFORM FACTS` and competitor guidance with the 4 hybrid plans and 3 Fair Billing Policy rules.

- [ ] **4.2 Update bilingual RAG knowledge base** (`src/services/ai/ragStore.ts`)
  - Update `coverage-plans` and `arrival-sla` chunks (EN + BN) and keywords.
  - Add `fair-billing-and-price-book` chunk (EN + BN) covering Flat-Rate Price Book, ৳350 Inspection + Upfront Capped Quote, and 7-Day Free Rework.

- [ ] **4.3 Update AI account context formatting** (`src/services/ai/cacheRouter.ts`, `src/services/ai/tools.ts`)
  - Handle `PLAN_A` (`Pay-As-You-Go`) gracefully in `getMySubscription` and `loadAuthenticatedAccountContext` (no `"0 visits remaining"`).

---

## Phase 5: Tests & End-to-End Verification

### Unit & Integration Tests to Update / Add
- [ ] `tests/sla.test.ts`: verify `PLAN_A -> null`, `PLAN_B -> null`, `PLAN_C -> +40m`, `PLAN_D -> custom / null`.
- [ ] `tests/customers.test.ts`:
  - Update plan activation matrix for new & legacy slugs (`pay-as-you-go`, `office-care`, `priority-sla`, `8hr-daily`, `247-standard`, `247-priority`).
  - Assert `POST /api/customers/subscription/sslcommerz/init` with `PLAN_A` returns `200` with `mode: "zero_fee_direct"`, activates directly, and **never** calls `https.request`.
  - Assert `PLAN_D` on `sslcommerz/init` returns `400`.
  - Assert `GET /api/customers/invoices` returns no fake ৳1,260 receipt for `PLAN_A`, and returns `subtotal: 3500, vatAmount: 175, totalAmount: 3675` for `PLAN_B` / `8000 / 400 / 8400` for `PLAN_C`.
- [ ] `tests/preDefenseBatch.test.ts`:
  - Verify `PLAN_B` sends `total_amount=3675.00` (and `PLAN_C` sends `8400.00`), `currency=BDT`, and `ipn_url` to SSLCommerz.
  - Verify Card (`success`) + Mobile Banking (`ipn`) idempotency for the same `tran_id` on `PLAN_B`.
- [ ] `tests/requests.test.ts` & `tests/workOrders.test.ts`:
  - Verify `PLAN_A` allows request creation and work-order conversion even with `remainingVisits: 0`.
  - Verify `PLAN_B` (4 visits) and `PLAN_C` (8 visits) still enforce `403` when exhausted and decrement cleanly.
- [ ] `tests/chatAgent.eval.test.ts`:
  - Update RAG/eval assertions for `৳0` Pay-As-You-Go, `৳3,500` Office Care, `৳8,000` 24/7 Priority SLA (`30–40 min`), and Fair Billing Policy (EN + BN).
- [ ] `tests/pricing.test.ts` (new):
  - Verify `GET /api/pricing/catalog` returns all 4 plans + 3 Fair Billing rules + public `Cache-Control` header.
  - Verify `GET /api/pricing/price-book` returns flat-rate tasks and supports `?trade=` / `?group=` filtering.

### Verification Commands (Run in Order)
```powershell
# 1. Validate Prisma schema & generate client
npx prisma validate
npm run build

# 2. Run full Vitest suite (all suites must pass)
npm test

# 3. Sync additive schema to DB & re-seed idempotently (when DATABASE_URL is configured)
npm run db:push
npm run seed

# 4. Run smoke checks against local server (optional live check)
npm run smoke
```

### Final Acceptance Checklist
- [ ] Zero references to legacy prices (`1200`, `1800`, `2500`, `4000`, `6000`), legacy visit limits (`15`, `25`, `30`), or `20-minute` SLA remain in `src/`, `prisma/`, or `tests/`.
- [ ] `PLAN_A` activates via both `/subscription/activate` and `/subscription/sslcommerz/init` with zero SSLCommerz HTTP calls and clean `AuditLog` tracking.
- [ ] `PLAN_B` (৳3,675 incl. VAT) and `PLAN_C` (৳8,400 incl. VAT) preserve SSLCommerz v4 + 5% VAT + `AuditLog` idempotency.
- [ ] `prisma db push` applies cleanly with zero destructive warnings on an existing seeded database.
- [ ] `npm run build` and `npm test` exit with code `0`.
