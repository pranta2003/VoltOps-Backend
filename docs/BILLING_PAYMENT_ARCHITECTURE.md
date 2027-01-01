# VoltOps Backend — Unified Billing & Payment Architecture (v2)

> **Scope:** Read-only audit findings from the live Pay-As-You-Go (`ramin`) empty-invoice incident + target end-to-end architecture for work-order invoicing, dispatcher sign-off, self-heal backfill, and multi-gateway invoice payment (`BKASH`, `NAGAD`, `ROCKET`, `SSLCOMMERZ`).

---

## 1. Root-Cause Audit (Why `ramin` Saw `৳0` / "No Invoices Yet")

Audit of `src/controllers/workOrderController.ts`, `src/services/billingService.ts`, `src/controllers/billingController.ts`, `src/controllers/customerController.ts`, `src/services/workOrderHooks.ts`, and `prisma/schema.prisma` identified **five compounding defects**:

### RC-1: Strict `planCodeSnapshot` Check & Dead Subscription Fallback (Critical)
- In `src/services/billingService.ts` (`buildWorkOrderInvoiceDraft`):
  ```ts
  const isPayAsYouGo =
    workOrder.planCodeSnapshot === "PLAN_A" ||
    (!workOrder.planCodeSnapshot && workOrder.hasActivePrepaidAmc === false);
  ```
- **Failure A:** `planCodeSnapshot` is checked with strict string equality (`=== "PLAN_A"`) without normalizing through `resolvePlanTier()` (so legacy/slug/cased values such as `"pay-as-you-go"`, `"plan_a"`, `"8hr"`, or whitespace fail and resolve `isPayAsYouGo = false`).
- **Failure B:** **No caller ever passes `hasActivePrepaidAmc`** (`signOffWorkOrder`, `onWorkOrderCompleted`, and `backfillCustomerWorkOrderInvoices` all omit it), so `workOrder.hasActivePrepaidAmc === false` is always `undefined === false` (`false`).
- **Failure C:** `backfillCustomerWorkOrderInvoices()` filters `WorkOrder` with:
  ```ts
  OR: [{ planCodeSnapshot: "PLAN_A" }, { extraPartsCost: { gt: 0 } }]
  ```
  If a Pay-As-You-Go customer's completed work order has a non-canonical/missing `planCodeSnapshot` (or was created before switching to Pay-As-You-Go) **and** `extraPartsCost === 0`, neither `signOffWorkOrder` nor `backfillCustomerWorkOrderInvoices` creates an invoice. Because `getCustomerInvoices()` also suppresses `৳0` synthetic `PLAN_A` subscription receipts, `/customer/invoices` renders completely empty (`[]`, `৳0`, `No Invoices Yet`).

### RC-2: Free-Text `partsUsed` vs. Numeric `extraPartsCost` Disconnect (Directly Observed Live)
- In the live incident, technician `Tanvir Ahmed` wrote `"i used seal kit . price was 500"` in free-text `partsUsed` and dispatcher `Rafiq Dispatcher` approved with `dispatcherNote: "extra Seal kit was buyed"` without entering a numeric `extraPartsCost`.
- `submitCompletionReport()` stores `partsUsed` in `WorkCompletionReport.materialsUsed` as unstructured text/JSON while `WorkOrder.extraPartsCost` defaults to `0` whenever numeric `extraPartsCost` is omitted.
- `signOffWorkOrder()` has no Zod validation schema on `POST /api/work-orders/:id/sign-off`, does not accept a confirmed `laborFee`, and falls back to `workOrder.extraPartsCost ?? 0` (`0`) when `req.body.extraPartsCost` is omitted.
- Result: The `৳500` seal kit is never billed, and if Pay-As-You-Go labor detection also fails (RC-1) or the customer is on an AMC plan, `draft.totalAmount === 0` → **no invoice is created**.

### RC-3: No Dispatcher-Confirmed `laborFee` & Unsafe `P2002` Catch Inside `$transaction`
- `WorkOrder` has no persisted `laborFee` column (`Float?`), and `signOffWorkOrder()` cannot accept a dispatcher-confirmed Pay-As-You-Go labor fee (`৳350` default or confirmed override).
- `ensureWorkOrderInvoice()` catches Prisma `P2002` inside the PostgreSQL `$transaction` block of `signOffWorkOrder()`. In PostgreSQL, any unique-constraint error inside an active transaction puts the transaction into aborted state (`25P02`), causing subsequent queries in `signOffWorkOrder()` to fail if an invoice number collision occurs.
- `signOffWorkOrder()` calls `ensureWorkOrderInvoice(tx, ...)` inside the transaction and then `onWorkOrderCompleted()` calls `ensureWorkOrderInvoice(prisma, ...)` a second time outside the transaction (redundant).

### RC-4: `customerId` Resolution & Prisma Client / Read-Replica Split
- **Schema check (verified consistent):** `WorkOrder.customerId`, `Invoice.customerId`, `ServiceRequest.customerId`, and `CustomerSubscription.customerId` all reference `CustomerProfile.id` (never `User.id`). Both `GET /api/invoices` and `GET /api/customers/invoices` resolve `CustomerProfile.id` via `prisma.customerProfile.findUnique({ where: { userId: req.user.userId } })`.
- **Adjacent consistency bugs found:**
  1. `workOrderController.ts`, `customerController.ts`, and `requestController.ts` each instantiate `new PrismaClient()` instead of importing the shared `prisma` singleton from `src/lib/prisma.ts`. When `DATABASE_REPLICA_URL` is configured, writes via `workOrderController.ts` go to primary while `billingController.ts` reads via the replica extension — risking read-after-write empty results right after sign-off or backfill.
  2. `getCustomerInvoices()` silently returns `200 { invoices: [], outstandingBalance: 0 }` when a `CustomerProfile` is missing, whereas `listInvoices()` returns `404`.
  3. `getInvoiceById()` returns raw Prisma Decimal strings without `formatInvoicePayload()` or `breakdown`.

### RC-5: Divergent Payment Handlers & Inconsistent `outstandingBalance` Calculation
- Payment logic is duplicated in `billingController.ts` (`payInvoice` on `POST /api/invoices/:id/pay`) and `customerController.ts` (`payCustomerInvoice` on `POST /api/customers/invoices/:id/pay`):
  - `payCustomerInvoice()` does not block `VOID` or `REFUNDED` invoices, omits `items`/`breakdown`, and returns raw Prisma Decimal strings.
  - Neither `payInvoice()` nor `payCustomerInvoice()` returns the recalculated `outstandingBalance` after payment.
  - `listInvoices()` calculates `outstandingBalance` only over the current page (`formatted`) rather than all unpaid invoices for the customer.
  - `getCustomerInvoices()` filters unpaid invoices with `!["PAID", "VOID", "CANCELLED"].includes(inv.status)` — `"CANCELLED"` is not a valid `InvoiceStatus` enum value, and `"REFUNDED"` invoices are wrongly counted in `outstandingBalance`.
  - `handleInvoiceSslcommerzSuccess()` sets `status: "PAID"` and `paidAt` but omits `paymentMethod: "SSLCOMMERZ"` and `transactionId`.

---

## 2. Target End-to-End State Flow

```mermaid
flowchart LR
  A["1. Technician Completion\nPOST /api/work-orders/:id/completion-report\n(notes, partsUsed, optional extraPartsCost & extraPartsDescription)"] --> B["WorkOrder:\nWORK_COMPLETED_AWAITING_CONFIRMATION"]
  B --> C["2. Dispatcher Approval / Sign-Off\nPOST /api/work-orders/:id/sign-off\n(laborFee? for PLAN_A, extraPartsCost?, extraPartsDescription?, dispatcherNote?)"]
  C --> D["Resolve Plan Billing Tier\n(canonical planCodeSnapshot + active subscription fallback)"]
  D --> E["Build Deterministic Invoice Draft\nPLAN_A: laborFee (default ৳350) + extraPartsCost\nPLAN_B/C/D: laborFee ৳0 + extraPartsCost"]
  E --> F{"totalAmount > 0?"}
  F -- "Yes" --> G["Upsert/Create Invoice (ISSUED)\n+ InvoiceItem rows + AuditLog"]
  F -- "No (AMC/Enterprise, ৳0 parts)" --> H["No unpaid balance\n(WorkOrder COMPLETED)"]
  G --> I["3. Customer Invoices\nGET /api/invoices & GET /api/customers/invoices\n(Self-heal backfill + accurate outstandingBalance)"]
  I --> J["4. Customer Payment\nPOST /api/invoices/:id/pay\n(BKASH | NAGAD | ROCKET | SSLCOMMERZ)"]
  J --> K["Invoice -> PAID\nRecalculate outstandingBalance\nAuditLog + Clean Receipt"]
```

### Stage Rules
1. **Technician Completion (`POST /api/work-orders/:id/completion-report`)**
   - Accepts `workPerformed` / `diagnosticFindings` / `notes` / `completionNotes`, `partsUsed` / `materialsUsed`, and optional numeric `extraPartsCost` (`>= 0`) + `extraPartsDescription`.
   - If `extraPartsCost` is omitted/0 but `partsUsed` / `materialsUsed` is provided, store `materialsUsed` cleanly on `WorkCompletionReport` and keep `WorkOrder.extraPartsCost = 0` so the dispatcher sees the technician's parts text and confirms the exact numeric BDT amount at sign-off.
2. **Dispatcher Final Approval / Sign-Off (`POST /api/work-orders/:id/sign-off`)**
   - Validated with a Zod schema (`signOffWorkOrderSchema`).
   - Resolves the customer's effective plan tier:
     - First normalize `workOrder.planCodeSnapshot` via `resolvePlanTier()`.
     - If missing or unrecognized, fall back to the customer's latest `ACTIVE` `CustomerSubscription.plan.code`.
     - If no active paid AMC/Priority/Enterprise subscription exists, treat as `PLAN_A` (Pay-As-You-Go).
   - **Labor fee resolution:**
     - `PLAN_A` (Pay-As-You-Go): `finalLaborFee = body.laborFee ?? workOrder.laborFee ?? 350` (`INSPECTION_FEE_BDT`, `>= 0`).
     - `PLAN_B` / `PLAN_C` / `PLAN_D`: `finalLaborFee = 0` (always covered by subscription).
   - **Extra parts resolution:**
     - `finalExtraPartsCost = body.extraPartsCost ?? workOrder.extraPartsCost ?? 0` (`>= 0`).
     - `finalExtraPartsDescription = body.extraPartsDescription ?? (typeof body.partsUsed === "string" ? body.partsUsed : undefined) ?? workOrder.extraPartsDescription ?? null`.
   - Persists `laborFee`, `extraPartsCost`, `extraPartsDescription`, `dispatcherNote`, `dispatcherSignedOff = true`, `status = COMPLETED` on `WorkOrder`.
   - Atomically creates (or updates if `DRAFT`) the single `Invoice` + `InvoiceItem` rows inside the transaction using deterministic `Prisma.Decimal` math.
3. **Self-Heal Backfill (`backfillCustomerWorkOrderInvoices`)**
   - Runs before listing invoices on both `GET /api/invoices` (for `CUSTOMER`) and `GET /api/customers/invoices`.
   - Determines whether the customer has an active paid AMC/Priority/Enterprise subscription (`PLAN_B` / `PLAN_C` / `PLAN_D`).
   - Fetches all `COMPLETED` work orders for `customerId` with `{ invoice: { is: null } }`, evaluates each with canonical plan normalization + active-subscription fallback, and creates missing `ISSUED` invoices idempotently.
   - Runs `reconcilePaygWorkOrderInvoices()` to add the missing `৳350` Visit / Labor Fee line item to any legacy unpaid Pay-As-You-Go parts-only invoice (`ISSUED` / `DRAFT`) without touching `PAID` / `VOID` / `REFUNDED` invoices.
   - Uses the shared `prisma` client from `src/lib/prisma.ts` across all controllers so writes and reads are consistent.
4. **Customer Invoice Payment (`POST /api/invoices/:id/pay` & `POST /api/customers/invoices/:id/pay`)**
   - Both endpoints delegate to a single shared `payWorkOrderInvoice()` service function.
   - Validates `paymentMethod` in `["BKASH", "NAGAD", "ROCKET", "SSLCOMMERZ"]`, optional `payerReference`, optional `transactionId`.
   - Enforces ownership (`invoice.customerId === customer.id` → `403` otherwise) and status guards (`PAID` → `409`, `VOID` / `REFUNDED` → `400`).
   - Marks `Invoice` as `PAID` with `paidAt`, `paymentMethod`, `transactionId`, `payerReference`, writes a `BILLING` `AuditLog`, recalculates the customer's total `outstandingBalance` across all remaining unpaid invoices (`status NOT IN ["PAID", "VOID", "REFUNDED"]`), and returns a clean receipt payload.

---

## 3. Plan Billing Matrix

| Plan Code | Plan Name | Visit / Labor Fee | Extra Parts (`extraPartsCost > 0`) | Extra Parts (`extraPartsCost === 0`) | Monthly Subscription Receipt |
|---|---|---|---|---|---|
| **`PLAN_A`** (or no active paid plan) | Pay-As-You-Go (On-Demand) | **`৳350`** default (or dispatcher-confirmed `laborFee`) | `ISSUED` invoice: Labor + Extra Parts | `ISSUED` invoice: Labor only (`৳350` or confirmed `laborFee`) | Suppressed (`৳0/mo`) |
| **`PLAN_B`** | Office Care (Monthly AMC) | **`৳0`** (covered by plan) | `ISSUED` invoice: **Extra Parts only** | No unpaid balance (no unpaid invoice) | `PAID` receipt (`৳3,500 + 5% VAT = ৳3,675`) |
| **`PLAN_C`** | 24/7 Priority SLA | **`৳0`** (covered by plan) | `ISSUED` invoice: **Extra Parts only** | No unpaid balance (no unpaid invoice) | `PAID` receipt (`৳8,000 + 5% VAT = ৳8,400`) |
| **`PLAN_D`** | Enterprise Custom | **`৳0`** (covered by contract) | `ISSUED` invoice: **Extra Parts only** | No unpaid balance (no unpaid invoice) | Suppressed unless custom price configured |

> **Note on Work-Order Invoice VAT:** Work-order auto-invoices (`ensureWorkOrderInvoice`) use `vatRate = 0`, `vatAmount = 0`, `totalAmount = subtotal = laborFee + extraPartsCost` (clean BDT totals matching the live customer UI). Manual admin invoices (`POST /api/invoices`) keep existing 5% VAT behavior.

---

## 4. Additive Schema Change (`prisma/schema.prisma`)

Additive-only, zero breaking changes:
- Add `laborFee Float?` to `WorkOrder` (nullable; stores dispatcher-confirmed Pay-As-You-Go labor fee when explicitly set at sign-off; `null` falls back to `350` for `PLAN_A` and `0` for `PLAN_B`/`PLAN_C`/`PLAN_D`).

---

## 5. Exact API Request / Response Contracts

### 5.1 Technician Completion Report
`POST /api/work-orders/:id/completion-report` (`TECHNICIAN`)

**Request:**
```json
{
  "workPerformed": "Replaced worn pump seal kit and pressure tested.",
  "diagnosticFindings": "Water pump seal leaking under load.",
  "partsUsed": "Seal kit",
  "extraPartsCost": 500,
  "extraPartsDescription": "Pump seal kit"
}
```
*(Note: `extraPartsCost` and `extraPartsDescription` remain optional; `extraPartsCost` defaults to `0`.)*

**Response (`201`):**
```json
{
  "completionReport": {
    "id": "cr_123",
    "workOrderId": "wo_123",
    "diagnosticFindings": "Water pump seal leaking under load.",
    "workPerformed": "Replaced worn pump seal kit and pressure tested.",
    "materialsUsed": "Seal kit",
    "submittedAt": "2027-01-01T04:00:00.000Z"
  }
}
```

### 5.2 Dispatcher Sign-Off & Approval
`POST /api/work-orders/:id/sign-off` (`DISPATCHER`, `ADMIN`)

**Request:**
```json
{
  "laborFee": 350,
  "extraPartsCost": 500,
  "extraPartsDescription": "Seal kit",
  "dispatcherNote": "Extra seal kit purchased on site"
}
```
*(All body fields are optional. For `PLAN_A`, omitted `laborFee` defaults to `350`. For `PLAN_B`/`PLAN_C`/`PLAN_D`, `laborFee` is always coerced to `0`.)*

**Response (`200`):**
```json
{
  "workOrder": {
    "id": "wo_123",
    "orderNumber": "WO-512889-909",
    "status": "COMPLETED",
    "dispatcherSignedOff": true,
    "laborFee": 350,
    "extraPartsCost": 500,
    "extraPartsDescription": "Seal kit",
    "dispatcherNote": "Extra seal kit purchased on site"
  },
  "invoice": {
    "id": "inv_123",
    "invoiceNumber": "INV-512889-909",
    "status": "ISSUED",
    "currency": "BDT",
    "subtotal": 850,
    "vatAmount": 0,
    "totalAmount": 850,
    "breakdown": {
      "laborFee": 350,
      "extraPartsCost": 500,
      "subtotal": 850,
      "vatAmount": 0,
      "totalDue": 850
    },
    "items": [
      {
        "id": "item_1",
        "description": "Technician Visit / Labor Fee (Pay-As-You-Go) — WO-512889-909",
        "quantity": 1,
        "unitPrice": 350,
        "lineTotal": 350
      },
      {
        "id": "item_2",
        "description": "Extra Parts / Equipment: Seal kit (WO-512889-909)",
        "quantity": 1,
        "unitPrice": 500,
        "lineTotal": 500
      }
    ]
  }
}
```
*(For `PLAN_B`/`PLAN_C`/`PLAN_D` with `extraPartsCost === 0`, `invoice` is `null`.)*

### 5.3 List Customer Invoices
- `GET /api/invoices` (`CUSTOMER`, `ADMIN`, `DISPATCHER`)
- `GET /api/customers/invoices` (`CUSTOMER`)

**Response (`200` — `GET /api/invoices`):**
```json
{
  "data": [ /* formatted invoices */ ],
  "invoices": [ /* same formatted invoices */ ],
  "outstandingBalance": 850,
  "pagination": { "page": 1, "limit": 20, "total": 1, "totalPages": 1 }
}
```

**Response (`200` — `GET /api/customers/invoices`):**
```json
{
  "invoices": [ /* work-order invoices + paid monthly subscription receipts, newest first */ ],
  "outstandingBalance": 850,
  "activePlan": {
    "tier": "PLAN_A",
    "name": "Pay-As-You-Go (On-Demand)",
    "slaLabel": "On-Demand Scheduling (08:00–17:00)",
    "status": "ACTIVE"
  }
}
```
*(In both endpoints, `outstandingBalance` is always aggregated across ALL unpaid invoices of that customer where `status NOT IN ["PAID", "VOID", "REFUNDED"]`.)*

### 5.4 Pay Invoice (Multi-Gateway)
- `POST /api/invoices/:id/pay` (and `PATCH /api/invoices/:id/pay`) (`CUSTOMER`)
- `POST /api/customers/invoices/:id/pay` (`CUSTOMER`)

**Request:**
```json
{
  "paymentMethod": "BKASH",
  "payerReference": "01711000000",
  "transactionId": "TXN-OPTIONAL-123"
}
```
*Supported `paymentMethod` enum: `"BKASH" | "NAGAD" | "ROCKET" | "SSLCOMMERZ"`.*

**Response (`200`):**
```json
{
  "invoice": {
    "id": "inv_123",
    "invoiceNumber": "INV-512889-909",
    "status": "PAID",
    "currency": "BDT",
    "subtotal": 850,
    "vatAmount": 0,
    "totalAmount": 850,
    "paymentMethod": "BKASH",
    "transactionId": "TXN-BKASH-M8K1Z-4821",
    "payerReference": "01711000000",
    "paidAt": "2027-01-01T04:05:00.000Z",
    "items": [ /* line items */ ],
    "breakdown": {
      "laborFee": 350,
      "extraPartsCost": 500,
      "subtotal": 850,
      "vatAmount": 0,
      "totalDue": 0
    }
  },
  "outstandingBalance": 0,
  "transactionId": "TXN-BKASH-M8K1Z-4821",
  "receipt": {
    "invoiceId": "inv_123",
    "invoiceNumber": "INV-512889-909",
    "amountPaid": 850,
    "currency": "BDT",
    "paymentMethod": "BKASH",
    "payerReference": "01711000000",
    "transactionId": "TXN-BKASH-M8K1Z-4821",
    "paidAt": "2027-01-01T04:05:00.000Z"
  }
}
```

**Error Codes:**
- `400`: Invalid payload, or invoice is `VOID` / `REFUNDED`.
- `403`: Customer attempting to pay another customer's invoice.
- `404`: Customer profile or invoice not found.
- `409`: Invoice is already `PAID`.
