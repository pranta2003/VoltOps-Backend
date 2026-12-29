<div align="center">
  <img src="./docs/assets/voltops-backend-banner.svg" alt="VoltOps Backend Banner" width="100%" />
</div>

<div align="center">
  <a href="https://git.io/typing-svg">
    <img src="https://readme-typing-svg.demolab.com?font=Fira+Code&size=16&pause=1000&color=10B981&center=true&vCenter=true&width=700&lines=Node.js+%2B+Express+%2B+TypeScript;Prisma+ORM+%2B+Neon+PostgreSQL;Deterministic+Matching+%26+Socket.io+Dispatch" alt="Typing SVG" />
  </a>
</div>

<p align="center">
  <img src="https://img.shields.io/badge/Node.js-20_LTS-0f172a?style=for-the-badge&logo=node.js&logoColor=10b981" alt="Node.js 20 LTS" />
  <img src="https://img.shields.io/badge/TypeScript-5.6-0f172a?style=for-the-badge&logo=typescript&logoColor=06b6d4" alt="TypeScript 5.6" />
  <img src="https://img.shields.io/badge/Express-4.21-0f172a?style=for-the-badge&logo=express&logoColor=ffffff" alt="Express 4.21" />
  <img src="https://img.shields.io/badge/Prisma-5.20-0f172a?style=for-the-badge&logo=prisma&logoColor=10b981" alt="Prisma 5.20" />
  <img src="https://img.shields.io/badge/PostgreSQL-Neon_Cloud-0f172a?style=for-the-badge&logo=postgresql&logoColor=06b6d4" alt="PostgreSQL" />
  <img src="https://img.shields.io/badge/Socket.io-4.8-0f172a?style=for-the-badge&logo=socket.io&logoColor=ffffff" alt="Socket.io" />
  <a href="https://github.com/pranta2003/VoltOps-Backend/actions/workflows/ci.yml">
    <img src="https://img.shields.io/github/actions/workflow/status/pranta2003/VoltOps-Backend/ci.yml?branch=main&style=for-the-badge&label=CI%20Build&color=10b981" alt="CI Build" />
  </a>
  <a href="https://github.com/pranta2003/VoltOps-Frontend">
    <img src="https://img.shields.io/badge/Frontend_Repo-VoltOps--Frontend-0f172a?style=for-the-badge&logo=github&logoColor=10b981" alt="Frontend Repo" />
  </a>
</p>

---

## 1. Overview & Links

**VoltOps Backend** is the core REST and WebSocket API powering the VoltOps Commercial Field Service Platform. It orchestrates real-time triage, deterministic technician matching across 7 commercial trades, SLA tracking, and multi-role operations for Admin, Dispatcher, Technician, and Customer portals.

- **Frontend Repository:** [https://github.com/pranta2003/VoltOps-Frontend](https://github.com/pranta2003/VoltOps-Frontend)
- **Live Application:** [https://voltops-frontend.vercel.app](https://voltops-frontend.vercel.app)
- **SDP-4 Project Plan:** [`PROJECT_PLAN.md`](PROJECT_PLAN.md)
- **Implementation Progress Ledger:** [`docs/IMPLEMENTATION_PROGRESS.md`](docs/IMPLEMENTATION_PROGRESS.md)

---

## 2. Quick Local Setup

```bash
# 1. Clone repository & install dependencies
git clone https://github.com/pranta2003/VoltOps-Backend.git
cd VoltOps-Backend
npm ci

# 2. Configure environment variables (Windows PowerShell: Copy-Item; Linux/macOS: cp)
Copy-Item .env.example .env

# 3. Validate schema, generate Prisma Client, migrate & seed demo accounts
npx prisma validate
npm run prisma:generate
npm run prisma:migrate
npm run seed

# 4. Start local development server with hot-reload (http://localhost:5000/api)
npm run dev
```

- **Health Check:** `GET http://localhost:5000/api/health` (verifies API uptime and PostgreSQL connectivity)
- **Interactive API Docs (Swagger UI):** `http://localhost:5000/api/docs` (raw OpenAPI 3.0.3 JSON at `/api/docs.json`)

### Demo Login Credentials
All seeded accounts (core demo roles + all 42 Mirpur 1 & Mirpur 2 zone technicians) use the shared password: **`password123`**

| Role | Email | Password | Access Scope |
|---|---|---|---|
| **Admin** | `admin@voltops.test` | `password123` | Enterprise user management, credential audit, system logs |
| **Dispatcher** | `dispatcher@voltops.test` | `password123` | SLA board, live zone availability, work order Kanban |
| **Technician (Default Savar)** | `technician@voltops.test` | `password123` | Mobile job queue, status stepper, skill passport |
| **Customer** | `customer@voltops.test` | `password123` | Breakdown requests, SLA arrival tracking, invoices |

> **Full 42-Technician Directory (Mirpur 1 & Mirpur 2):** See [`TECHNICIAN_CREDENTIALS.md`](TECHNICIAN_CREDENTIALS.md) for every seeded technician's email, password, trade, and initial status.

#### Quick Reference — Top Available Technicians per Zone (`password123`)

| Zone | Trade | Technician Name | Email | Status |
|---|---|---|---|---|
| **Mirpur 1** | Electrical and power systems | Mahmudul Hasan | `tech.m1.elec.02@voltops.test` | `AVAILABLE` |
| **Mirpur 1** | Electrical and power systems | Tanvir Ahmed | `tech.m1.elec.03@voltops.test` | `AVAILABLE` |
| **Mirpur 1** | AC, HVAC, and cooling | Sajjad Hossain | `tech.m1.hvac.02@voltops.test` | `AVAILABLE` |
| **Mirpur 1** | CCTV and security | Rashedul Haque | `tech.m1.cctv.02@voltops.test` | `AVAILABLE` |
| **Mirpur 2** | Electrical and power systems | Nazmul Huda | `tech.m2.elec.02@voltops.test` | `AVAILABLE` |
| **Mirpur 2** | AC, HVAC, and cooling | Towhidul Islam | `tech.m2.hvac.02@voltops.test` | `AVAILABLE` |
| **Mirpur 2** | CCTV and security | Sumon Mia | `tech.m2.cctv.02@voltops.test` | `AVAILABLE` |

---

## 3. Team Branches & Contribution Flow

| Teammate | Working Branch | Primary Module Ownership |
|---|---|---|
| **Pranta** | `pranta` | Project Lead, system integration, architectural review, PR approvals |
| **Bani** | `bani` | Dispatcher dashboard, service requests, work orders, technician matching |
| **Meshba** | `meshba` | Registration & admin foundation, staff/technician/customer management |
| **Prity** | `prity` | Customer requests, arrival tracking, technician daily jobs, invoices |

```
your-branch ──> Pull Request ──> CI Pass ──> pranta ──> Release PR ──> main
```

---

## 4. PR & Team Git Rules (বাংলা — আবশ্যকীয় নির্দেশিকা)

### 4.1 Daily Sync & Push (প্রতিদিনের ৪টি কমান্ড)
প্রতিদিন কাজ শুরু করার আগে এবং কাজ শেষে push করার নিরাপদ ক্রম:

```bash
# ১. রিমোটের সর্বশেষ তথ্য আনো
git fetch origin

# ২. নিজের নির্ধারিত branch-এ যাও (উদাহরণ: bani)
git switch bani

# ৩. নিজের রিমোট branch-এর আপডেট নিরাপদে নামাও
git pull --ff-only origin bani

# ৪. কোড লেখার পর schema validate ও build পরীক্ষা করো, তারপর push করো
npx prisma validate && npm run build
git push origin bani
```

### 4.2 Pull Request Steps (PR করার নিয়মাবলী)
1. **Push:** নিজের branch-এ সব intended changes commit ও push করো।
2. **Open PR:** GitHub-এ যাও → New Pull Request → **`base: pranta`** ← **`compare: your-branch`** নির্বাচন করো (`main`-এ নয়)।
3. **Check Diff:** PR-এর Files Changed ট্যাবে যাচাই করো কোনো `.env`, secrets বা অন্যের ফাইল ভুল করে ঢুকেছে কি না।
4. **CI & Approval:** GitHub Actions CI (`build`, `prisma validate`) পাস হওয়া এবং টিম লিডের approval ছাড়া merge করবে না।
5. **Branch Retention:** PR merge হওয়ার পরও নিজের personal branch (`pranta`, `bani`, `meshba`, `prity`) কখনোই delete করবে না।

### 4.3 Mandatory Team Git Rules (কঠোরভাবে পালনীয়)
- **`main`-এ সরাসরি push সম্পূর্ণ নিষিদ্ধ;** সকল কোড PR ও CI পাসের মাধ্যমে `pranta` হয়ে `main`-এ যাবে।
- শুধুমাত্র নিজের নির্ধারিত branch-এ কাজ ও push করবে; অন্যের branch-এ অনুমতি ছাড়া push করবে না।
- **Force push (`git push --force`) কখনোই চালাবে না।**
- টিম লিডের অনুমতি ছাড়া `git reset --hard` বা `git clean -fd` চালিয়ে কাজ মুছবে না।
- Merge conflict হলে কাজ থামিয়ে সাহায্য নাও; আন্দাজে file overwrite করবে না।
- `.env`, database URL, API keys বা JWT secrets কখনোই commit বা push করবে না।
- PR করার পূর্বে স্থানীয়ভাবে `npx prisma validate` এবং `npm run build` সফলভাবে সম্পন্ন হতে হবে।
- কাজ শেষ হলেও `pranta`, `bani`, `meshba`, `prity` পার্সোনাল ব্রাঞ্চগুলো স্থায়ীভাবে সংরক্ষিত থাকবে।

---

## 5. Deploy on Render & Live Smoke Test

### Deploy on Render
This repository includes a `render.yaml` blueprint configured for Node.js:
- **Build Command:** `npm ci && npx prisma generate && npm run build`
- **Start Command:** `npx prisma migrate deploy && npm start`
- **Health Check Path:** `/api/health`
- **Required Environment Variables:** `DATABASE_URL`, `JWT_SECRET`, `FRONTEND_URL` (comma-separated allowed origins, e.g. `http://localhost:5173,https://voltops-frontend.vercel.app`), `NODE_ENV=production`

### Live API Smoke Test
Run the zero-dependency smoke test against a running server (defaults to `http://localhost:5000`):
```bash
npm run smoke
# or against a deployed URL:
BASE_URL=https://your-service.onrender.com npm run smoke
```

---

## 6. Production Infrastructure (Docker, Redis, Read Replicas & Cloudflare)

### Docker & Local Full-Stack Compose
Build and run the full stack (`postgres`, `redis`, and `api`) locally with Docker Compose:
```bash
docker compose up --build
```
- The multi-stage `Dockerfile` (`node:20-alpine`) compiles TypeScript in a builder stage and runs as the non-root `node` user on port `5000` with a `/api/health` `HEALTHCHECK`.

### Redis Caching & Rate Limiting (`REDIS_URL`)
- `REDIS_URL` is **optional**. When set, `ioredis` powers:
  - Fixed-window rate limiting (`INCR` + `EXPIRE`) on `/api/auth` (30 req / 15 min) and `/api` (200 req / 15 min).
  - 60-second response caching for `GET /api/customers/subscription` (`sub:<customerId>`), automatically invalidated when a work order deducts a visit.
- When `REDIS_URL` is unset or unreachable, the API gracefully falls back to an in-memory rate-limit `Map` and skips cache reads/writes without crashing.

### PostgreSQL Read Replicas (`DATABASE_REPLICA_URL`)
- `DATABASE_REPLICA_URL` is **optional**. When set, `@prisma/extension-read-replicas` routes read queries to the replica while writes go to the primary `DATABASE_URL`.
- `GET /api/health` reports `redis` (`"connected" | "disabled" | "disconnected"`) and `readReplica` (`"enabled" | "disabled"`).

### Cloudflare Setup
- `src/middleware/cloudflare.ts` extracts the real client IP via `CF-Connecting-IP` → `X-Forwarded-For` → `req.ip` and attaches `req.clientIp`.
- Sets `Cache-Control: no-store` on `/api/*` responses so Cloudflare never caches private user data, while allowing short public caching on `GET /` and `GET /api/docs.json`.

---

<div align="center">
  <img src="./docs/assets/voltops-footer-wave.svg" alt="VoltOps Footer" width="100%" />
</div>
