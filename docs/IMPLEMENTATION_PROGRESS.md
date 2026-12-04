# VOLTOPS BACKEND — IMPLEMENTATION PROGRESS & MILESTONE LOG

This document tracks all backend architectural milestones, database schema enhancements, security configurations, CI/CD pipelines, and verified commit ledgers.

---

## Repository Governance & Contribution Standards

- **Primary Repository**: `https://github.com/pranta2003/VoltOps-Backend`
- **Frontend Counterpart**: `https://github.com/pranta2003/VoltOps-Frontend`
- **Protected Production Branch**: `main` (Protected via GitHub Ruleset `Protect main`)
- **Primary Integration Branch**: `pranta`
- **Teammate Working Branches**:
  - `bani` — Dispatcher operations, service requests, work orders, technician matching engine
  - `meshba` — Registration, user & staff management, technician skill passports, credential verification
  - `prity` — Customer requests, arrival tracking, technician job workflow, invoices & billing
- **Contribution Pipeline**:
  `feature/<name> ──> Pull Request ──> Review & CI ──> pranta ──> Final PR ──> main`
- **Commit Convention**: Strictly Conventional Commits (`feat:`, `fix:`, `refactor:`, `docs:`, `test:`, `chore:`).

---

## Milestone Accounting & Engineering Ledger

### Milestone 1 — Backend API Foundation & Authentication Baseline ✅
- **Date**: 30 September 2026
- **Branch**: `main`
- **Key Commits**:
  - `d1a1e0b` — `concluting files` (Express application foundation, auth routes, models)
  - `855562c` — `Add CI workflow for build and quality checks`
  - `980dad1` — `chore: add package-lock.json`
- **Accomplishments**:
  1. Built Express TypeScript server architecture (`src/server.ts`, `src/app.ts`).
  2. Integrated Prisma ORM with PostgreSQL database (`prisma/schema.prisma`).
  3. Defined initial schema models: `User`, `TechnicianProfile`, `Skill`, `Certification`, `TechnicianSkill`, `TechnicianCertification`.
  4. Implemented JWT authentication endpoints: `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me`.
  5. Implemented role-based authorization middleware (`src/middleware/authorize.ts`).
  6. Added test database seeding script (`prisma/seed.ts`).

---

### Milestone 2 — Admin Schema Preparation & Credential Passports ✅
- **Date**: 11 November 2026
- **Branch**: `pranta`
- **Key Commits**:
  - `326992c` — `feat(schema): add AuditLog model and technician verification passport fields`
  - `c38c004` — `feat(db): add targetId field and composite index to AuditLog model`
- **Accomplishments**:
  1. Added immutable administrative `AuditLog` model to `prisma/schema.prisma` with `AuditCategory` and `AuditSeverity` enums.
  2. Added technician verification passport fields to `TechnicianProfile`:
     - `verificationStatus` (`VERIFIED`, `PENDING_REVIEW`, `REJECTED`)
     - `verifiedAt`, `verifiedBy`, `verificationNotes`
     - `licenseNumber`, `issuingAuthority`, `licenseExpiryDate`
  3. Added composite index `@@index([targetEntity, targetId])` for audit entity inspection queries.
  4. Preserved 100% backward compatibility with all existing records and seeds.

---

### Milestone 2.2 — Repository Governance, Branch Protection & CI/CD Pipeline ✅
- **Date**: 20 November 2026
- **Branch**: `pranta` (via `feature/repository-governance-and-ci`)
- **Key Accomplishments**:
  1. **GitHub Main Branch Ruleset (`Protect main`)**:
     - Configured GitHub Ruleset ID `27745162` enforcing branch protection on `main`.
     - Blocked direct pushes to `main`; all changes require Pull Requests.
     - Blocked branch deletion and non-fast-forward (force) pushes.
     - Mandated `build` GitHub Actions CI status check before merge approval.
  2. **Automated CI Workflow Upgrade (`.github/workflows/ci.yml`)**:
     - Dual-branch integration triggers: `push` on `main` and `pranta`; `pull_request` targeting `main` and `pranta`.
     - Pinned to stable Node.js 20 LTS runtime with npm dependency caching.
     - Step pipeline: `npm ci` → `npx prisma validate` → `npm run prisma:generate` → `npm run build` (`tsc`).
     - Added safe synthetic `DATABASE_URL` placeholder in CI environment for headless schema validation without live database dependencies.
  3. **Standardized Pull Request Template (`.github/pull_request_template.md`)**:
     - Mandates Conventional Commit titles, structured change logs, affected modules, verification checklists, and limitations.
  4. **Security & Secrets Hygiene (`.gitignore`)**:
     - Hardened ignore patterns to strictly block `.env`, `.env.*`, `*.pem`, `*.key`, `*.cert`, `*.crt`, and private logs while preserving `.env.example`.
  5. **Documentation Alignment (`README.md`)**:
     - Documented official 4-member branch ownership (`pranta`, `bani`, `meshba`, `prity`).
     - Documented local setup, seeding credentials, and deployment instructions.

---

### Stage 1 — Track A & Track B Operational Schema Expansion & Seeding ✅
- **Date**: 04 December 2026
- **Branch**: `pranta` (via `feat/stage1-operational-schema-and-seed`)
- **Key Accomplishments**:
  1. **Track A Schema Models (`prisma/schema.prisma`)**:
     - Added `CoveragePlan`, `CustomerProfile`, `CustomerSubscription`, `VisitAllowance`, `VisitUsageLedger`, `CustomerAsset`, `ServiceRequest`, and `CustomerServiceConfirmation`.
  2. **Track B Schema Models (`prisma/schema.prisma`)**:
     - Added `WorkOrder`, `WorkOrderAssignmentHistory`, `WorkCompletionReport`, and `Notification`.
  3. **Idempotent Seeding (`prisma/seed.ts`)**:
     - Seeded all 4 `CoveragePlan` records (`PLAN_A`–`PLAN_D`), `CustomerProfile` (Pacific Fabrics EPZ), active `PLAN_B` subscription with `VisitAllowance` and `VisitUsageLedger`, 3 `CustomerAsset` records, 2 `ServiceRequest` records (`SR-1001`, `SR-1002`), and 1 `WorkOrder` (`WO-2001`).
  4. **Governance**:
     - Preserved all Milestone 1 models and excluded Track C models (`Invoice`, `Payment`, `LeaveRequest`, etc.) for Prity's Track C PR.

---

### Stage 2 — Track A: Customer Subscription, Entitlements, Assets & Service Requests ✅
- **Date**: 04 December 2026
- **Branch**: `pranta` (via `feat/stage2-track-a-customer-intake`)
- **Key Accomplishments**:
  1. **Shared Utilities & Validation**:
     - Added 7 canonical trades constant & Zod enum (`src/constants/trades.ts`).
     - Added reusable Zod request validation middleware (`src/middleware/validate.ts`).
     - Added pagination & sorting helper (`src/utils/pagination.ts`).
  2. **Customer Subscription & Assets APIs (`src/controllers/customerController.ts`, `src/routes/customerRoutes.ts`)**:
     - `GET /api/customers/subscription` — returns active subscription, plan, `VisitAllowance`, and recent `VisitUsageLedger` (with Plan D custom fields).
     - `GET /api/customers/assets`, `POST /api/customers/assets`, `PATCH /api/customers/assets/:id` — paginated, unique `tagNumber` (`409`), strict customer ownership (`403`).
  3. **Service Requests, Triage & Confirmations (`src/controllers/requestController.ts`, `src/controllers/confirmationController.ts`)**:
     - `GET /api/requests`, `POST /api/requests`, `GET /api/requests/:id`, `PATCH /api/requests/:id/status` — idempotent request creation, visit allowance check, IDOR asset check, controlled triage transitions.
     - `POST /api/work-orders/:id/confirm` — customer satisfaction & rating confirmation with duplicate prevention (`409`).
  4. **Testing**:
     - Configured Vitest & Supertest (`tests/customers.test.ts`, `tests/requests.test.ts`, 7 passing tests).

---

### Stage 3 — Track B: Work Orders, Server-Side SLA Engine, Deterministic Matching & Socket.io ✅
- **Date**: 04 December 2026
- **Branch**: `pranta` (via `feat/stage3-track-b-dispatch-sla-socket`)
- **Key Accomplishments**:
  1. **Core Services & Real-Time Layer**:
     - Server-side SLA engine (`src/services/slaService.ts`) computing `slaDeadline` (`PLAN_A`: `null`, `PLAN_B`: `+40m`, `PLAN_C`: `+20m`, `PLAN_D`: custom) and `evaluateArrivalSla`.
     - Work order state machine (`src/services/workOrderStateMachine.ts`) enforcing strict lifecycle transitions and rejecting invalid jumps (`400`).
     - Deterministic technician matching engine (`src/services/matchingService.ts`) with eligibility gates (trade, certification, leave/off-duty) and 40/35/25 weighted scoring + advisory explanation (never auto-assigns).
     - Socket.io JWT handshake auth, server-side room authorization (`user:<userId>`, `role:dispatcher`, `role:admin`), and post-commit emitters (`src/lib/socket.ts`).
     - Clean `onWorkOrderCompleted` hook stub (`src/services/workOrderHooks.ts`) for Track C billing integration.
  2. **Work Orders, Dispatch & Notification APIs**:
     - `GET /api/work-orders`, `POST /api/work-orders` (atomic `prisma.$transaction` conversion + `VisitAllowance` deduction + `VisitUsageLedger`), `PATCH /api/work-orders/:id/assign`, `PATCH /api/work-orders/:id/status`, `POST /api/work-orders/:id/completion-report`, `POST /api/work-orders/:id/sign-off`.
     - `GET /api/dispatch/match/:workOrderId` (`DISPATCHER`, `ADMIN`).
     - `GET /api/notifications` & `PATCH /api/notifications/:id/read` (strict `userId` ownership).
  3. **Testing**:
     - Added `tests/sla.test.ts`, `tests/matching.test.ts`, and `tests/workOrders.test.ts` (19 total passing tests across 5 suites).

---

### Stage 4 — Health Check (`/api/health`), Swagger UI (`/api/docs`) & CI Test Gate ✅
- **Date**: 04 December 2026
- **Branch**: `pranta` (via `feat/stage4-health-check-and-swagger`)
- **Key Accomplishments**:
  1. **Database-Aware Health Check (`src/controllers/healthController.ts`, `src/routes/healthRoutes.ts`)**:
     - `GET /api/health` runs `SELECT 1` via Prisma `$queryRaw` and returns HTTP `200` (`status: "ok"`, `database: "connected"`, uptime, environment, timestamp) or HTTP `503` (`status: "degraded"`, `database: "disconnected"`).
  2. **Interactive Swagger UI & OpenAPI 3.0.3 Spec (`src/docs/openapi.ts`, `src/app.ts`)**:
     - Mounted interactive Swagger UI at `GET /api/docs` and raw OpenAPI JSON at `GET /api/docs.json` covering Health, Auth, Track A, and Track B endpoints with `bearerAuth`.
  3. **Testing & CI Upgrade**:
     - Added `tests/health.test.ts` (22 total passing tests across 6 suites).
     - Added `npm test` step to `.github/workflows/ci.yml` before `npm run build`.

---

### Stage 5 — Render Deployment Readiness, Production CORS Hardening & Live Smoke Test ✅
- **Date**: 04 December 2026
- **Branch**: `pranta` (via `feat/stage5-deployment-readiness`)
- **Key Accomplishments**:
  1. **Multi-Origin CORS & Reverse Proxy Support (`src/lib/cors.ts`, `src/app.ts`, `src/lib/socket.ts`)**:
     - Enabled `app.set("trust proxy", 1)` for Render/cloud reverse proxies.
     - Parsed `FRONTEND_URL` as comma-separated allowed origins (defaulting to `http://localhost:5173,https://voltops-frontend.vercel.app`) for both Express and Socket.io.
  2. **Root Landing Route (`src/app.ts`)**:
     - Added `GET /` returning `200` JSON with service status, `/api/health`, `/api/docs`, and `/api/docs.json` links.
  3. **Render Blueprint & Smoke Test (`render.yaml`, `scripts/smoke-test.mjs`, `package.json`, `.env.example`)**:
     - Added `render.yaml` web service blueprint and `npm run smoke` live API smoke test script.
     - Added unit test in `tests/health.test.ts` verifying `GET /` (23 total passing tests across 6 suites).

---

### Stage 6 — Track C (Part 1): Schema Expansion, Decimal BDT Invoicing (5% VAT) & Idempotent Payments ✅
- **Date**: 05 December 2026
- **Branch**: `pranta` (via `feat/track-c-part1-schema-and-billing`)
- **Key Accomplishments**:
  1. **Track C Schema & Idempotent Seeding (`prisma/schema.prisma`, `prisma/seed.ts`)**:
     - Added `Invoice`, `InvoiceItem`, `Payment`, `PaymentAttempt`, `PaymentWebhookEvent`, `Refund`, `LeaveRequest`, and `TechnicianVerification` models plus `BILLING` `AuditCategory`.
     - Seeded idempotent sample BDT invoice (`INV-3001` with 5% VAT) and sample `LeaveRequest`.
  2. **Deterministic Decimal Billing & WorkOrder Hook (`src/services/billingService.ts`, `src/services/workOrderHooks.ts`)**:
     - Implemented `Prisma.Decimal` BDT + 5% VAT math (`calculateInvoiceTotals`), transactional `generateInvoiceForWorkOrder` with unique `workOrderId` enforcement (`409`), `AuditLog` entries, and issued line-item immutability (`409`).
     - Wired `onWorkOrderCompleted` to trigger idempotent invoice generation on work order sign-off.
  3. **Idempotent Payments, Webhooks & Refunds (`src/services/paymentService.ts`, `src/controllers/billingController.ts`, `src/routes/billingRoutes.ts`, `src/docs/openapi.ts`)**:
     - Implemented `POST /api/payments/initiate` (`idempotencyKey`), `POST /api/payments/webhooks/:provider` (HMAC-SHA256 verification + `PaymentWebhookEvent.eventId` idempotency), `POST /api/payments/:id/refund` (`ADMIN` only), and `GET/POST/PATCH /api/invoices`.
     - Documented all Track C billing & payment endpoints in `src/docs/openapi.ts`.
  4. **Testing**:
     - Added `tests/billing.test.ts` (28 total passing tests across 7 suites).

---

### Stage 7 — Google Auth, Dispatcher Dashboard Routes & Track C (Part 2): Leave, Admin & Audit Logs ✅
- **Date**: 05 December 2026
- **Branch**: `pranta` (via `feat/track-c-part2-google-auth-and-hr-admin`)
- **Key Accomplishments**:
  1. **Firebase Google Sign-In (`src/controllers/authController.ts`, `src/routes/authRoutes.ts`)**:
     - Implemented `POST /api/auth/google` verifying Firebase ID tokens against Google's official X.509 certificates (`jsonwebtoken`, `RS256`, `aud` & `iss` checks) and returning `{ token, user }` (creating `CUSTOMER` user + `CustomerProfile` on first login).
  2. **Live Dispatcher Dashboard Routes (`src/controllers/dispatcherController.ts`, `src/routes/dispatcherRoutes.ts`)**:
     - Implemented `GET /api/dispatcher/metrics`, `GET /api/dispatcher/work-orders`, `GET /api/dispatcher/requests`, and `GET /api/dispatcher/events` (`DISPATCHER`, `ADMIN`).
  3. **Technician Passport & Leave Management (`src/controllers/technicianController.ts`, `src/controllers/leaveController.ts`, `src/routes/leaveRoutes.ts`)**:
     - Enhanced `GET /api/technicians` (filterable by `status`, `trade`, `verified`) and `GET /api/technicians/me` (passport + `activeWorkOrderCount`).
     - Added `PATCH /api/technicians/me/status` (`AVAILABLE | BUSY | OFF_DUTY`, blocked when approved leave covers today).
     - Added `POST /api/leave-requests` (overlap check `409`), `GET /api/leave-requests`, and `PATCH /api/leave-requests/:id/review` (transactional `ON_LEAVE` sync + `AuditLog`).
  4. **Admin Governance & Audit Logs (`src/controllers/adminController.ts`, `src/routes/adminRoutes.ts`, `src/docs/openapi.ts`)**:
     - Added `GET /api/admin/users`, `PATCH /api/admin/users/:id/role` (self-demotion/self-deactivation blocked `400` + `AuditLog`), `GET /api/admin/verifications`, `PATCH /api/admin/verifications/:id`, and `GET /api/admin/audit-logs`.
     - Documented all new endpoints in `src/docs/openapi.ts`.
  5. **Testing**:
     - Added `tests/trackCAdminLeave.test.ts` (38 total passing tests across 8 suites).

---

### Stage 6 — Production Infrastructure (Docker, Redis, Read Replicas & Cloudflare Readiness) ✅
- **Date**: 05 December 2026
- **Branch**: `pranta` (via `feat/stage6-docker-redis-replication-cloudflare`)
- **Key Accomplishments**:
  1. **Docker Containerization (`.dockerignore`, `Dockerfile`, `docker-compose.yml`)**:
     - Added multi-stage `node:20-alpine` `Dockerfile` running as non-root `node` user with `/api/health` `HEALTHCHECK`.
     - Added `docker-compose.yml` orchestrating `postgres:16-alpine`, `redis:7-alpine`, and `api` with healthchecks and volumes.
  2. **Redis Caching & Rate Limiting (`src/lib/redis.ts`, `src/middleware/rateLimit.ts`, `src/controllers/customerController.ts`, `src/controllers/workOrderController.ts`)**:
     - Added `ioredis` client initialized only when `REDIS_URL` is set, with safe `getCache`, `setCache`, `deleteCache`, and `pingRedis` helpers.
     - Added Redis/in-memory rate limiters for `/api/auth` (30/15m) and `/api` (200/15m) keyed by `CF-Connecting-IP` → `X-Forwarded-For` → `req.ip`.
     - Added 60s Redis caching on `GET /api/customers/subscription` (`sub:<customerId>`) with automatic invalidation on work-order visit deduction.
  3. **Prisma Read-Replica Support (`src/lib/prisma.ts`)**:
     - Integrated `@prisma/extension-read-replicas` when `DATABASE_REPLICA_URL` is configured, with `isReadReplicaEnabled()` helper.
  4. **Cloudflare Readiness & Health Check (`src/middleware/cloudflare.ts`, `src/app.ts`, `src/controllers/healthController.ts`, `.env.example`, `render.yaml`)**:
     - Attached `req.clientIp` and enforced `Cache-Control: no-store` on `/api/*` (while allowing short public caching on `/` and `/api/docs.json`).
     - Upgraded `GET /api/health` to report `redis` and `readReplica` statuses.
  5. **Testing**:
     - Added `tests/infrastructure.test.ts` covering Redis fallback, Cloudflare IP/cache headers, rate limiting, and `/api/health`.

---

## Release Verification Checklist

- [x] Node.js 20 compatibility confirmed for all backend dependencies.
- [x] `npx prisma validate` passed with 0 errors.
- [x] `npm run prisma:generate` generated Prisma Client models cleanly.
- [x] `npm run build` (`tsc`) compiled with 0 TypeScript errors.
- [x] GitHub Ruleset active on `pranta2003/VoltOps-Backend` (`Protect main`).
- [x] GitHub Actions CI workflow triggers on both `pranta` and `main`.
