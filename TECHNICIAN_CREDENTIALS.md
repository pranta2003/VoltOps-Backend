# VoltOps — Demo & Technician Login Credentials

> **Shared Password (All Seeded Demo Accounts & All 42 Zone Technicians):** `password123`
>
> All accounts below are seeded idempotently via `npm run seed` / `npm run seed:zones` (`prisma/seed.ts` and `prisma/seedZones.ts`) and authenticate via `POST /api/auth/login`.

---

## Default Demo Accounts

| Role | Name | Email | Password | Scope / Zone |
| :--- | :--- | :--- | :--- | :--- |
| **Admin** | Ayesha Admin | `admin@voltops.test` | `password123` | Enterprise user management, credential verification, audit logs |
| **Dispatcher** | Rafiq Dispatcher | `dispatcher@voltops.test` | `password123` | SLA board, live zone availability, work order dispatch & sign-off |
| **Customer** | Karim Customer | `customer@voltops.test` | `password123` | Pacific Fabrics EPZ (Savar / Dhaka) |
| **Technician (Default Savar)** | Sohel Technician | `technician@voltops.test` | `password123` | `TECH-001` — Dhaka / Gazipur (Electrical) |
| **Customer (Mirpur 1 Demo)** | Farhana Yasmin | `mirpur1.client@voltops.test` | `password123` | Mirpur 1 Commercial Plaza |
| **Customer (Mirpur 2 Demo)** | Mahbubur Rahman | `mirpur2.client@voltops.test` | `password123` | Mirpur 2 Tech & Diagnostics Hub |

---

## Mirpur 1 (21 Technicians)

3 verified technicians per canonical trade (`1 BUSY` on an active `ON_SITE` work order + `2 AVAILABLE`).

| Trade | Technician Name | Email | Password | Initial Status |
| :--- | :--- | :--- | :--- | :--- |
| Electrical and power systems | Kamrul Islam | `tech.m1.elec.01@voltops.test` | `password123` | `BUSY` (`WO-M1-ELEC-01`) |
| Electrical and power systems | Mahmudul Hasan | `tech.m1.elec.02@voltops.test` | `password123` | `AVAILABLE` |
| Electrical and power systems | Tanvir Ahmed | `tech.m1.elec.03@voltops.test` | `password123` | `AVAILABLE` |
| AC, HVAC, and cooling | Ashraful Alam | `tech.m1.hvac.01@voltops.test` | `password123` | `BUSY` (`WO-M1-HVAC-01`) |
| AC, HVAC, and cooling | Sajjad Hossain | `tech.m1.hvac.02@voltops.test` | `password123` | `AVAILABLE` |
| AC, HVAC, and cooling | Naimur Rahman | `tech.m1.hvac.03@voltops.test` | `password123` | `AVAILABLE` |
| CCTV and security | Faisal Kabir | `tech.m1.cctv.01@voltops.test` | `password123` | `BUSY` (`WO-M1-CCTV-01`) |
| CCTV and security | Rashedul Haque | `tech.m1.cctv.02@voltops.test` | `password123` | `AVAILABLE` |
| CCTV and security | Shafiqul Islam | `tech.m1.cctv.03@voltops.test` | `password123` | `AVAILABLE` |
| Internet, networking, and hardware | Mehedi Hasan | `tech.m1.netw.01@voltops.test` | `password123` | `BUSY` (`WO-M1-NETW-01`) |
| Internet, networking, and hardware | Tariqul Islam | `tech.m1.netw.02@voltops.test` | `password123` | `AVAILABLE` |
| Internet, networking, and hardware | Ariful Haque | `tech.m1.netw.03@voltops.test` | `password123` | `AVAILABLE` |
| IT and software support | Sakibul Alam | `tech.m1.itsp.01@voltops.test` | `password123` | `BUSY` (`WO-M1-ITSP-01`) |
| IT and software support | Nafis Chowdhury | `tech.m1.itsp.02@voltops.test` | `password123` | `AVAILABLE` |
| IT and software support | Farhan Sadik | `tech.m1.itsp.03@voltops.test` | `password123` | `AVAILABLE` |
| Plumbing and water systems | Mizanur Rahman | `tech.m1.plmb.01@voltops.test` | `password123` | `BUSY` (`WO-M1-PLMB-01`) |
| Plumbing and water systems | Jahidul Islam | `tech.m1.plmb.02@voltops.test` | `password123` | `AVAILABLE` |
| Plumbing and water systems | Habibur Rahman | `tech.m1.plmb.03@voltops.test` | `password123` | `AVAILABLE` |
| Facility maintenance | Monirul Islam | `tech.m1.facm.01@voltops.test` | `password123` | `BUSY` (`WO-M1-FACM-01`) |
| Facility maintenance | Delwar Hossain | `tech.m1.facm.02@voltops.test` | `password123` | `AVAILABLE` |
| Facility maintenance | Rubel Mia | `tech.m1.facm.03@voltops.test` | `password123` | `AVAILABLE` |

---

## Mirpur 2 (21 Technicians)

3 verified technicians per canonical trade (`1 BUSY` on an active `ON_SITE` work order + `2 AVAILABLE`).

| Trade | Technician Name | Email | Password | Initial Status |
| :--- | :--- | :--- | :--- | :--- |
| Electrical and power systems | Shariful Islam | `tech.m2.elec.01@voltops.test` | `password123` | `BUSY` (`WO-M2-ELEC-01`) |
| Electrical and power systems | Nazmul Huda | `tech.m2.elec.02@voltops.test` | `password123` | `AVAILABLE` |
| Electrical and power systems | Rakibul Hasan | `tech.m2.elec.03@voltops.test` | `password123` | `AVAILABLE` |
| AC, HVAC, and cooling | Imran Hossain | `tech.m2.hvac.01@voltops.test` | `password123` | `BUSY` (`WO-M2-HVAC-01`) |
| AC, HVAC, and cooling | Towhidul Islam | `tech.m2.hvac.02@voltops.test` | `password123` | `AVAILABLE` |
| AC, HVAC, and cooling | Rezaul Karim | `tech.m2.hvac.03@voltops.test` | `password123` | `AVAILABLE` |
| CCTV and security | Masud Rana | `tech.m2.cctv.01@voltops.test` | `password123` | `BUSY` (`WO-M2-CCTV-01`) |
| CCTV and security | Sumon Mia | `tech.m2.cctv.02@voltops.test` | `password123` | `AVAILABLE` |
| CCTV and security | Saiful Islam | `tech.m2.cctv.03@voltops.test` | `password123` | `AVAILABLE` |
| Internet, networking, and hardware | Fahim Faisal | `tech.m2.netw.01@voltops.test` | `password123` | `BUSY` (`WO-M2-NETW-01`) |
| Internet, networking, and hardware | Zobayer Ahmed | `tech.m2.netw.02@voltops.test` | `password123` | `AVAILABLE` |
| Internet, networking, and hardware | Shakhawat Hossain | `tech.m2.netw.03@voltops.test` | `password123` | `AVAILABLE` |
| IT and software support | Tanjim Rahman | `tech.m2.itsp.01@voltops.test` | `password123` | `BUSY` (`WO-M2-ITSP-01`) |
| IT and software support | Asif Mahmud | `tech.m2.itsp.02@voltops.test` | `password123` | `AVAILABLE` |
| IT and software support | Rifat Karim | `tech.m2.itsp.03@voltops.test` | `password123` | `AVAILABLE` |
| Plumbing and water systems | Belal Hossain | `tech.m2.plmb.01@voltops.test` | `password123` | `BUSY` (`WO-M2-PLMB-01`) |
| Plumbing and water systems | Alamin Sheikh | `tech.m2.plmb.02@voltops.test` | `password123` | `AVAILABLE` |
| Plumbing and water systems | Nurul Amin | `tech.m2.plmb.03@voltops.test` | `password123` | `AVAILABLE` |
| Facility maintenance | Mostafizur Rahman | `tech.m2.facm.01@voltops.test` | `password123` | `BUSY` (`WO-M2-FACM-01`) |
| Facility maintenance | Sirajul Islam | `tech.m2.facm.02@voltops.test` | `password123` | `AVAILABLE` |
| Facility maintenance | Babul Akter | `tech.m2.facm.03@voltops.test` | `password123` | `AVAILABLE` |
