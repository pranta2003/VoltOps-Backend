# VoltOps Backend — Unified Billing & Payment Implementation Plan (v2)

**Target Branch:** `feat/unified-billing-payment-v2`  
**Merge Strategy:** `gh pr merge --merge --delete-branch` (preserve atomic commit history per `AGENTS.md`)

---

## Phase 1: Branch Setup & Additive Schema

- [ ] **1.1 Create feature branch**
  - Create and switch to `feat/unified-billing-payment-v2` from latest `main`.
- [ ] **1.2 Commit planning docs**
  - Commit `docs/BILLING_PAYMENT_ARCHITECTURE.md` and `docs/BILLING_PAYMENT_PLAN.md` separately.
- [ ] **1.3 Additive Prisma schema update (`prisma/schema.prisma`)**
  - Add optional `laborFee Float?` to `WorkOrder` (additive-only, zero destructive changes).
  - Run `npx prisma validate` and `npx prisma generate`.

---

## Phase 2: Canonical Plan Resolution & Deterministic Billing Service (`src/services/billingService.ts`)

- [ ] **2.1 Add canonical plan-tier billing helper**
  - Implement `resolveEffectiveBillingPlan(planCodeSnapshot, activeSubPlanCode)` using `resolvePlanTier()` from `src/constants/pricingCatalog.ts`.
  - Treat `PLAN_A` (including aliases/case variations) OR absence of an active paid plan (`PLAN_B`/`PLAN_C`/`PLAN_D`) as Pay-As-You-Go; treat `PLAN_B`/`PLAN_C`/`PLAN_D` as labor-covered (`৳0`).
- [ ] **2.2 Upgrade `buildWorkOrderInvoiceDraft()`**
  - Support optional `laborFee?: number | null` override for `PLAN_A` (defaults to `INSPECTION_FEE_BDT = 350`; clamped to `>= 0`).
  - Always enforce `laborFee = 0` for `PLAN_B`, `PLAN_C`, and `PLAN_D`.
  - Add `Extra Parts / Equipment` line item whenever `extraPartsCost > 0`.
  - Use deterministic `Prisma.Decimal` rounding for `subtotal` and `totalAmount`.
- [ ] **2.3 Harden `ensureWorkOrderInvoice()`**
  - Resolve active subscription fallback when `planCodeSnapshot` is missing or non-canonical.
  - Eliminate unsafe `P2002` catch inside an active PostgreSQL `$transaction` by pre-checking both `workOrderId` and `invoiceNumber` (generating a collision-safe suffix if needed).
  - Return the created/existing invoice with `items` included so callers can format and return it directly.
- [ ] **2.4 Upgrade `backfillCustomerWorkOrderInvoices()` & `reconcilePaygWorkOrderInvoices()`**
  - Fetch the customer's active subscription once (`hasActivePrepaidAmc`).
  - Query all `COMPLETED` work orders for `customerId` with `{ invoice: { is: null } }` (removing the overly narrow `planCodeSnapshot === "PLAN_A"` filter so legacy/non-canonical Pay-As-You-Go jobs are always caught).
  - Pass `hasActivePrepaidAmc` and `laborFee` into `ensureWorkOrderInvoice()`.
  - Keep `reconcilePaygWorkOrderInvoices()` idempotent: add missing `৳350` Visit / Labor Fee to legacy unpaid (`ISSUED`/`DRAFT`) Pay-As-You-Go parts-only invoices without ever mutating `PAID`/`VOID`/`REFUNDED` invoices.
- [ ] **2.5 Add shared `computeCustomerOutstandingBalance()` helper**
  - Aggregate `totalAmount` across ALL unpaid invoices for `customerId` where `status NOT IN [PAID, VOID, REFUNDED]` (works across pagination and after payment).
- [ ] **2.6 Add shared `payWorkOrderInvoice()` service helper**
  - Centralize payment validation (`BKASH` | `NAGAD` | `ROCKET` | `SSLCOMMERZ`), ownership check (`403`), status guards (`PAID` → `409`, `VOID`/`REFUNDED` → `400`), atomic `Invoice` update + `AuditLog` write, recalculated `outstandingBalance`, and clean `receipt` payload.
- [ ] **2.7 Extract shared `formatInvoicePayload()` helper**
  - Move `formatInvoicePayload()` to `src/services/billingService.ts` so `billingController.ts`, `customerController.ts`, and `workOrderController.ts` emit identical clean JSON.

---

## Phase 3: Work-Order Completion & Dispatcher Sign-Off (`src/controllers/workOrderController.ts`, `src/routes/workOrderRoutes.ts`)

- [ ] **3.1 Switch `workOrderController.ts` to shared `prisma` singleton**
  - Replace local `new PrismaClient()` with `import { prisma } from "../lib/prisma"` to eliminate connection-pool split and read-replica lag.
- [ ] **3.2 Add `signOffWorkOrderSchema` Zod validation**
  - Validate optional `laborFee` (`z.coerce.number().min(0).optional()`), `extraPartsCost` (`z.coerce.number().min(0).optional()`), `extraPartsDescription`, `partsUsed`/`materialsUsed`, and `dispatcherNote`/`approvalNote`.
  - Attach `validate({ body: signOffWorkOrderSchema })` to `POST /api/work-orders/:id/sign-off` in `src/routes/workOrderRoutes.ts`.
- [ ] **3.3 Update `signOffWorkOrder()`**
  - Look up customer's active subscription inside the transaction as fallback if `planCodeSnapshot` is missing/non-canonical.
  - Compute `finalLaborFee` (`PLAN_A`: `body.laborFee ?? workOrder.laborFee ?? 350`; `PLAN_B/C/D`: `0`) and `finalExtraPartsCost` (`body.extraPartsCost ?? workOrder.extraPartsCost ?? 0`).
  - Persist `laborFee`, `extraPartsCost`, `extraPartsDescription`, `dispatcherNote` on `WorkOrder`.
  - Call `ensureWorkOrderInvoice(tx, ...)` once atomically (remove redundant duplicate call or keep `onWorkOrderCompleted()` strictly no-op when invoice already exists).
  - Return `{ workOrder: updated, invoice: formattedInvoice }` (with `invoice: null` when `PLAN_B/C/D` has `extraPartsCost === 0`).
- [ ] **3.4 Refine `submitCompletionReport()`**
  - Ensure `extraPartsCost` (optional) and `extraPartsDescription` persist cleanly alongside `materialsUsed` (`partsUsed`), and include a clear dispatcher notification whenever `partsUsed` is present even if `extraPartsCost === 0` so the dispatcher is reminded to confirm parts cost at sign-off.

---

## Phase 4: Unified Invoice Listing & Payment Endpoints (`src/controllers/billingController.ts`, `src/controllers/customerController.ts`)

- [ ] **4.1 Switch `customerController.ts` & `requestController.ts` to shared `prisma` singleton**
  - Replace local `new PrismaClient()` with `import { prisma } from "../lib/prisma"`.
- [ ] **4.2 Update `GET /api/invoices` (`billingController.ts`)**
  - Run `backfillCustomerWorkOrderInvoices(prisma, customerProfile.id)` for `CUSTOMER` role.
  - Compute `outstandingBalance` via `computeCustomerOutstandingBalance(prisma, customerProfile.id)` (full customer total, not just current page).
- [ ] **4.3 Update `GET /api/invoices/:id` (`billingController.ts`)**
  - Return `formatInvoicePayload(invoice)` so single-invoice responses include numeric totals and `breakdown`.
- [ ] **4.4 Update `GET /api/customers/invoices` (`customerController.ts`)**
  - Run `backfillCustomerWorkOrderInvoices(prisma, customer.id)`.
  - Fix unpaid status filter to exclude `["PAID", "VOID", "REFUNDED"]` (replacing invalid `"CANCELLED"`).
  - Use shared `formatInvoicePayload()` and `computeCustomerOutstandingBalance()`.
- [ ] **4.5 Unify `POST /api/invoices/:id/pay` and `POST /api/customers/invoices/:id/pay`**
  - Delegate both handlers to `payWorkOrderInvoice()` in `src/services/billingService.ts`.
  - Return `{ invoice, outstandingBalance, transactionId, receipt }` identically on both routes.
- [ ] **4.6 Fix `handleInvoiceSslcommerzSuccess()` (`customerController.ts`)**
  - Persist `paymentMethod: "SSLCOMMERZ"` and `transactionId: tranId` alongside `status: "PAID"` and `paidAt`.
- [ ] **4.7 Update OpenAPI / Swagger docs (`src/docs/openapi.ts`)**
  - Document `laborFee` on `POST /api/work-orders/:id/sign-off` and `outstandingBalance` + `receipt` on `POST /api/invoices/:id/pay`.

---

## Phase 5: Comprehensive Vitest Suite & Verification

### Tests to Add / Expand (`tests/workOrderInvoices.test.ts` & `tests/billing.test.ts`)
- [ ] **Plan A (Pay-As-You-Go) billing**
  - Default labor fee (`৳350`) + extra parts (`৳500`) = `৳850` `ISSUED` invoice on sign-off.
  - Dispatcher-confirmed custom `laborFee` (e.g., `৳600`) + `৳0` parts = `৳600` `ISSUED` invoice.
  - Legacy/non-canonical `planCodeSnapshot` (e.g., `"pay-as-you-go"`, `"plan_a"`, `""`) with active `PLAN_A` or no active paid plan still bills `৳350` labor.
  - Technician submits free-text `partsUsed` without numeric `extraPartsCost`, dispatcher confirms numeric `extraPartsCost: 500` at sign-off → `৳850` invoice (`৳350` labor + `৳500` seal kit).
- [ ] **Plan B (Office Care), Plan C (24/7 Priority), Plan D (Enterprise) billing**
  - `extraPartsCost === 0` → `laborFee = 0`, no unpaid invoice created (`invoice: null`), `outstandingBalance = 0`.
  - `extraPartsCost > 0` (e.g., `৳500`) → `laborFee = 0`, `ISSUED` invoice for **Extra Parts only** (`৳500`).
  - Even if dispatcher sends a non-zero `laborFee` on `PLAN_B`/`PLAN_C`/`PLAN_D`, backend enforces `laborFee = 0`.
- [ ] **Self-Heal Backfill & Reconciliation**
  - Already-completed `PLAN_A` job (including non-canonical snapshot or missing `Invoice` row) is auto-backfilled on `GET /api/invoices` and `GET /api/customers/invoices`.
  - Already-completed `PLAN_B`/`PLAN_C`/`PLAN_D` job with `extraPartsCost > 0` and missing `Invoice` row is auto-backfilled with parts-only invoice.
  - Legacy unpaid Pay-As-You-Go parts-only invoice (`INV-EP-*`) has `৳350` labor reconciled idempotently; `PAID`/`VOID`/`REFUNDED` invoices are never mutated.
- [ ] **All 4 Payment Gateways (`BKASH`, `NAGAD`, `ROCKET`, `SSLCOMMERZ`)**
  - Test `POST /api/invoices/:id/pay` and `POST /api/customers/invoices/:id/pay` for each of `BKASH`, `NAGAD`, `ROCKET`, and `SSLCOMMERZ`.
  - Verify `status: "PAID"`, `paidAt`, `paymentMethod`, `transactionId`, `payerReference`, `AuditLog`, recalculated `outstandingBalance` (`0` when last unpaid invoice is paid, remaining sum when multiple unpaid invoices exist), and clean `receipt`.
  - Verify guard rails: `403` for another customer's invoice, `409` on double-pay, `400` on `VOID` or `REFUNDED` invoice, `400` on unsupported payment method.

### Verification Commands
```powershell
npx prisma validate
npm run build
npm test
```
