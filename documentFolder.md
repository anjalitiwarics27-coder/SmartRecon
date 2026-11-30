# Smart Recon — Complete Project Documentation

> **Smart Recon** (repo `smart-recon`, app name "Smart Recon Enterprise API" / "Smart Recon"):
> an **automated invoice-reconciliation & accounts-payable (AP) financial-operations platform**.
> It ingests supplier **invoices**, extracts structured data from **text-based PDFs**, reconciles them
> against contracted **Purchase Orders (POs)** with a configurable **6-stage 3-way matching engine**,
> routes exceptions to a **manual review queue**, keeps an **immutable audit trail**, and exports
> **CSV / Excel reports**. React + TypeScript + Vite frontend, Node.js + Express backend,
> embedded **SQLite via sql.js (WebAssembly)**. Built as a final-year project demo / enterprise SaaS prototype.

This file documents **what everything is, how everything works, what is going on right now**, and
**how to run / build / test / push** it. Everything below was verified against the actual source in
this repository; nothing is invented.

---

## Table of Contents

1. [Project at a Glance](#1-project-at-a-glance)
2. [Current State — "What's Going On Right Now"](#2-current-state--whats-going-on-right-now)
3. [Technology Stack](#3-technology-stack)
4. [Repository / Folder Structure](#4-repository--folder-structure)
5. [Frontend (`client/`)](#5-frontend-client)
6. [Backend (`server/`)](#6-backend-server)
7. [Database Schema & Persistence](#7-database-schema--persistence)
8. [Seeded / Demo Data](#8-seeded--demo-data)
9. [The 3-Way Reconciliation Engine](#9-the-3-way-reconciliation-engine)
10. [Document Extraction (PDF → Data)](#10-document-extraction-pdf--data)
11. [Purchase-Order Spreadsheet Import](#11-purchase-order-spreadsheet-import)
12. [HTTP API Reference](#12-http-api-reference)
13. [Authentication, Roles & Security](#13-authentication-roles--security)
14. [Configuration & Environment Variables](#14-configuration--environment-variables)
15. [How to Install, Run, Build, Test](#15-how-to-install-run-build-test)
16. [Sample Data & QA Documents](#16-sample-data--qa-documents)
17. [Test Suite](#17-test-suite)
18. [Backend Scripts](#18-backend-scripts)
19. [Git & Deployment / Pushing](#19-git--deployment--pushing)
20. [Known Limitations & Quirks](#20-known-limitations--quirks)
21. [Glossary](#21-glossary)

---

## 1. Project at a Glance

| Field | Value |
|---|---|
| Project name | `smart-recon` (Smart Recon) |
| Version | `1.0.0` |
| Description | "Smart Recon — Automated Invoice Reconciliation System" |
| Working directory | `C:\Users\PC\Desktop\smart-recon` |
| Git repo | yes; branch `main`; remote `origin` → `https://github.com/anjalitiwarcs27-coder/SmartRecon.git` |
| Frontend package | `smart-recon-client` (React 18 + TypeScript + Vite, Tailwind CSS) |
| Backend package | `smart-recon-server` (Node.js + Express 4, CommonJS) |
| Database | embedded SQLite file `server/smart_recon.sqlite` via `sql.js` (WASM); **not** git-tracked; auto-created + seeded |
| Auth | JWT (`jsonwebtoken`) + `bcryptjs` salted password hashing; `Bearer` token in `Authorization` header |
| Frontend port | `5173` (Vite dev; proxies `/api` → `http://localhost:5001`) |
| Backend port | `5001` (`process.env.PORT || 5001`) |
| Unified app URL | `http://localhost:5001` (serves built `client/dist` + API) |
| API health | `GET http://localhost:5001/api/health` |
| Node requirement | Node.js **v18+** (tested on Node v24); npm **v10+** |
| Session storage key | `smart_recon_token` in browser `localStorage` |
| Currency | `USD` default; currency hint `Currency: XXX` supported in parsing |
| Keywords | `invoice-reconciliation`, `fintech`, `accounts-payable`, `smart-recon` |

### Core purpose / what it does

Smart Recon replaces error-prone manual line-by-line invoice verification with **algorithmic 3-way
matching**. A "3-way match" cross-checks three sources:

1. **Invoice** (from the supplier; uploaded as a PDF; structured data extracted automatically),
2. **Purchase Order** (`purchase_orders` + `po_items`; in the registry; importable from Excel/CSV),
3. **Receipt / acceptance** (in this implementation, represented by contracted quantities on the PO
   and tolerance rules; there is no separate goods-receipt table).

It produces a per-invoice **reconciliation result** with a **status** (`MATCHED`, `PARTIAL_MATCH`,
`MISMATCH`, `REVIEW_REQUIRED`, `CORRUPT`), a **confidence score**, a **discrepancy amount**, a list
of **discrepancies** (field, expected, actual, variance, severity, description), writes **invoice /
review status** back onto the invoice, emits **notifications**, and logs **activity**. Exceptions
go to a **Review Queue** where a human records **APPROVE / REJECT / RETURN / RE_RUN** with a reason
and notes; every action is audit-logged. Outputs: dashboard KPIs, reconciliation list, review
queue, invoice directory, executive reports + **CSV/XLSX export**, activity log.

---

## 2. Current State — "What's Going On Right Now"

### 2.1 Runtime behavior (when you start the server)

1. `node server/src/index.js` (or root `npm start`, `start.bat`, VS Code task "Start Smart Recon",
   or `cd server && npm run dev`) launches Express on `PORT` (default `5001`).
2. `startServer()` runs:
   - `getDb()` (`server/src/db/database.js`): loads `server/smart_recon.sqlite` if present, else
     creates a fresh in-memory DB; runs `initSchema()` (`CREATE TABLE IF NOT EXISTS ...`); writes
     the DB back to disk via `saveDb()`. The `server/uploads/` directory is created if missing.
   - `seedData(db)` (`server/src/db/seeds.js`): **always** updates the three known users' names;
     if **no user exists** (`SELECT id FROM users LIMIT 1` empty) it seeds **3 users**, **7
     settings**, **5 purchase orders** (with line items), **5 invoices** (with items +
     reconciliations + discrepancies), **6 activity logs**, **4 notifications**. Prints
     "Seeding Smart Recon initial database..." / "...seeded successfully...". On subsequent starts
     it returns early after fixing user names.
   - Mounts routes; serves `/uploads` static; serves `/sample-data` static; serves `client/dist`
     static; SPA fallback `app.get('*')` returns `index.html` for non-`/api`, non-`/uploads`,
     non-`/sample-data` paths. Prints `Smart Recon Application running on port ...`.
3. Public (no JWT): `GET /api/health`, `POST /api/auth/login`, `POST /api/auth/register`,
   `POST /api/auth/forgot-password`. `GET /api/auth/me`, `POST /api/auth/change-password` require
   JWT (mounted on the auth router **and** not behind the router-level `authenticateToken`, they
   check the token themselves). **All** `/api/invoices`, `/api/purchase-orders`,
   `/api/reconciliation`, `/api/reviews`, `/api/dashboard`, `/api/reports`, `/api/activity`,
   `/api/settings` routes are protected by `authenticateToken`.
4. On each invoice **upload**, `extractDocument()` runs; if `auto_match_on_upload === 'true'`
   (default) `runReconciliation()` runs immediately; an `INVOICE_UPLOAD` activity log is written;
   `201` returned with `{ message, invoiceId, extracted, reconciliation }`.
5. `POST /api/reconciliation/run` and `/run-all`, invoice `correct`, review `RE_RUN`, etc. re-run
   the engine; re-running **replaces** the existing reconciliation row + discrepancies for an
   invoice (no duplicates).
6. Notifications are generated for `MISMATCH` / `CORRUPT` / `REVIEW_REQUIRED` and review
   decisions; `activity_logs` are append-only event records.

### 2.2 What was recently changed (git history, `main`)

Most recent commits (newest first):

- `c68fc5b` **Restrict invoice uploads to PDFs, add severity filter to reviews, migrate server to
  mysql2** — note: commit message says "migrate server to mysql2", but the current working tree
  **reverts that**: `server/package.json` now uses **`sql.js`** instead of `mysql2` (see §2.3).
  Invoice upload `fileFilter` allows **only `application/pdf`**; reviews support **`severity`**
  filter (`CRITICAL`/`HIGH`/`MEDIUM`/`LOW`, ranked 4/3/2/1, `HAVING max_severity_level >= ?`).
- `f86ef12` **Refresh stats after session; rebuild client bundle** — `App.tsx` re-fetches
  dashboard stats + notifications when `user` is set; rebuilt `client/dist`.
- `4c79246` **add pages**.
- `596bbf9` **first commit**.
- `9add2dc` **Add project file**.

The `README.md` at root matches this feature set (3-way matching, tolerances, review queue, audit
logging, CSV/XLSX, PDF-only, no OCR, sql.js persistence, seeded `Password@123` accounts, etc.).

### 2.3 Uncommitted working-tree state (as found before writing this document)

Branch `main`, up to date with `origin/main`, plus local changes. (This document itself,
`documentFolder.md`, is added on top.)

**Modified:**
- `README.md`
- `client/dist/index.html` (asset renamed to `/assets/index-rGt8ovZ_.js`)
- `client/dist/assets/index-DS_LJ5Mp.js` **deleted**
- `client/dist/assets/index-rGt8ovZ_.js` **untracked** (new rebuilt bundle)
- `client/src/views/ReportsView.tsx` (`/api/reports/export/xlsx` now appends `?token=...` from
  `localStorage.smart_recon_token`, matching the CSV `?token=` pattern; note `authenticateToken`
  must accept query `token` for these downloads — see §13)
- `server/package.json` + `server/package-lock.json` (**`mysql2` removed; `sql.js@^1.17.0`
  added**)
- `server/src/services/excelParser.js` (XLSX `raw: true` on read + `sheet_to_json` so ISO dates
  like `2026-10-14` are **not** converted to Excel serial numbers / corrupted)
- `server/src/services/extractor.js` (dates formatted in **local time** `YYYY-MM-DD` instead of
  UTC `toISOString()`, avoiding a day-shift in UTC+ timezones; applies to invoice date + due date)
- `server/src/services/reconciliation.js` (removed hard-coded `ORD-` prefix before `po_number` in
  two message strings)
- `server/src/index.js` (`require('dotenv').config({ path: <server>/.env })` added; loads
  `server/.env` for `PORT`, `JWT_SECRET`, etc.)
- `server/src/db/database.js` (`PRAGMA foreign_keys = ON;`; `transactionDepth` `WeakMap`;
  `runSql` **skips `saveDb` inside a transaction**; `transaction()` supports **nested**
  transactions + `saveDb` on commit; recent concurrency/atomicity hardening)
- `server/uploads/.gitkeep` **deleted** (gitignored dir; `*` in `server/uploads/*`; note `.gitkeep`
  was previously force-added and `!server/uploads/.gitkeep` re-includes it in `.gitignore`, but
  the file itself was removed from disk)
- `.vscode/tasks.json`, `Smart-recon/*` — `.vscode/` is gitignored; `Smart-recon` is a **nested
  separate git repo** tracked in the parent only as a **gitlink** (see §4.6).

**Untracked runtime artifacts (gitignored):** `client/node_modules/`, `server/node_modules/`,
`server/smart_recon.sqlite`, `server/uploads/invoice_*.pdf`, `*.log`, `.env*`, `*.sqlite-journal`.
`client/dist/`, `server/uploads/.gitkeep`, `README.md`, `start.bat`, `package.json`, `.gitignore`
**are** tracked.

### 2.4 What "what is going on" means for each part of the system

- **Frontend `client/`**: React SPA. No router library; a `currentView` string picks the view.
  Starts on `landing`; session restored from `localStorage.smart_recon_token` via `GET
  /api/auth/me`. After login, `user` is set and stats + notifications refresh. Dashboard
  auto-refreshes stats. Ctrl/Cmd+K opens global search; Ctrl/Cmd+R on reconciliation triggers
  batch reconcile; single keys `u/i/p/a/s/w` navigate. "Switch Role" (Admin / Finance Reviewer /
  Auditor) is a **UI-only** convenience (sets `user`, not a re-fetch of token permissions).
- **Backend `server/`**: stateless REST API + static hosting; single shared in-memory DB handle
  (`app.locals.db`) flushed to `smart_recon.sqlite` after every write (`runSql` → `saveDb`);
  `transaction()` helper (`BEGIN`/`COMMIT`/`ROLLBACK`). Everything synchronous except PDF parsing
  + bcrypt + file IO.
- **Reconciliation**: re-evaluated from scratch each run; reads `settings`; recomputes; upserts
  one `reconciliations` row + rewrites `discrepancies`; updates `invoices.status` +
  `invoices.review_status`; logs `RECONCILIATION_RUN`; may add notification. Confidence and
  discrepancy amounts recomputed.
- **Uploads**: stored on disk `server/uploads/invoice_<ts>_<uuid8>.<ext>`; `document_url`
  `/uploads/<filename>`; **only PDF**; 15 MB; original raw text snippet (first 1500 chars) kept
  in `invoices.extracted_raw` (JSON with extraction + `isCorrupt` + `corruptFlags` +
  `confidence`); `file_type` = MIME.
- **Reviews**: `reviews` rows + status transitions + `REVIEW_*` activity + notification; invoice
  `reviewer_id` / `reviewer_notes`; `reviewer_name` defaults `'Swapnil'` server-side.
- **Settings**: key/value `settings` table; 7 keys; `PUT /api/settings` upserts; read by engine.
- **Activity**: append-only `activity_logs` (+ filter by `action`); `notifications` with
  `is_read`, `mark-read`; IP `127.0.0.1` default.
- **Reports**: `GET /api/reports/summary`; `GET /api/reports/export/csv`; `GET
  /api/reports/export/xlsx`; XLSX via `xlsx`; token via `Authorization` header **or** `?token=`.

---

## 3. Technology Stack

### Frontend (`client/`, `smart-recon-client`)
- **React 18.3** + **TypeScript 5.7**; **Vite 6** (`@vitejs/plugin-react`); ESM (`"type":"module"`).
- **Tailwind CSS 3.4** (`tailwind.config.js`, PostCSS, Autoprefixer); custom dark financial SaaS
  theme; `index.css`.
- **lucide-react** icons; **Recharts 2** analytics; **canvas-confetti** celebrations;
  **clsx** + **tailwind-merge**; `clsx`.
- `fetch`-based API layer `client/src/services/api.ts`; `localStorage` token; no axios; no router;
  no state library; no test runner.
- Scripts: `dev` (vite, port 5173, proxy `/api`→5001), `build` (`tsc && vite build` → `dist/`),
  `preview`. Built output `client/dist/` **is committed**.
- `tsconfig.json`, `vite.config.ts`, `index.html`, `postcss.config.js`, `tailwind.config.js`.

### Backend (`server/`, `smart-recon-server`, CommonJS)
- **Node.js 18+**; **Express 4**; **CORS**; JSON body 20 MB; `dotenv`.
- **sql.js ^1.17.0** (SQLite compiled to **WebAssembly**); persistent file sync; `uuid` v4;
  **bcryptjs**; **jsonwebtoken**; **multer** (disk storage for invoices / memory for spreadsheets);
  **pdf-parse** (PDF text extraction); **xlsx** (Excel/CSV read + CSV/XLSX write);
  **isomorphic-git** (`scripts/git-init.js`, `scripts/git-push.js`).
- Scripts: `start` / `dev` = `node src/index.js`. No test framework; `node scripts/test-workflows.js`.
- Root-level also exposes `test` (`node server/scripts/test-workflows.js`), `install:all`,
  `dev:server`, `dev:client`, `build:client`.

### Root (`smart-recon`)
- Not an npm workspace; thin root `package.json`; `start.bat` (Windows launcher; `cd server &&
  node src/index.js`, `pause`); `.gitignore`; `.vscode/tasks.json`; `sample-data/`; nested
  `Smart-recon/`; `README.md`; `documentFolder.md` (this file).

---

## 4. Repository / Folder Structure

```
smart-recon/                                  (repo root, C:\Users\PC\Desktop\smart-recon)
├── package.json                              root scripts (start/test/install:all/dev/build)
├── README.md                                 project readme (feature/usage docs)
├── documentFolder.md                         THIS comprehensive documentation file
├── start.bat                                 Windows: start full-stack server, pause
├── .gitignore                                node_modules, *.sqlite, uploads, .env, .vscode, ...
├── .vscode/
│   └── tasks.json                            VS Code task "Start Smart Recon" -> npm start (gitignored)
├── sample-data/                              test assets (see §16)
│   ├── VoltTech_Valid_PO_and_Invoice.pdf
│   ├── VoltTech_Corrupt_QA_Test.pdf
│   ├── Purchase_Orders_Standard.xlsx
│   └── Purchase_Orders_Custom_Headers.csv
├── Smart-recon/                              NESTED, SEPARATE git repo; tracked in parent as gitlink
│   ├── .git / .gitattributes / README.md     ("# Smart-recon"; its own origin; NOT part of this repo's tree)
├── client/                                   React + TS + Vite frontend (smart-recon-client)
│   ├── package.json / package-lock.json / tsconfig.json / vite.config.ts
│   ├── tailwind.config.js / postcss.config.js / index.html
│   ├── node_modules/                         (gitignored)
│   ├── dist/                                 BUILT output, COMMITTED (index.html + assets/*.js + *.css)
│   └── src/
│       ├── main.tsx                          entry; ReactDOM createRoot; StrictMode
│       ├── App.tsx                           root component, view routing, session, toasts, shortcuts
│       ├── index.css                         Tailwind + theme
│       ├── views/                            12 views (see §5.2)
│       ├── components/                       Sidebar, Navbar, NotificationDrawer, Toast, Modal,
│       │                                     GlobalSearch, ui/*
│       ├── services/api.ts                   typed fetch API client (all endpoints, §12)
│       └── types/index.ts                    shared TS types (User, NotificationItem, DashboardStats, ...)
└── server/                                   Node + Express backend (smart-recon-server)
    ├── package.json / package-lock.json      (mysql2 removed; sql.js present in working tree)
    ├── node_modules/                         (gitignored)
    ├── smart_recon.sqlite                    runtime DB file (gitignored; auto-created)
    ├── uploads/                              uploaded invoice PDFs (gitignored; .gitkeep tracked)
    │   └── .gitkeep                          (currently deleted on disk in working tree)
    ├── scripts/                              generate-samples.js, git-init.js, git-push.js,
    │                                         test-workflows.js (see §18)
    └── src/
        ├── index.js                          app bootstrap, middleware, route mounting, static, SPA
        ├── db/
        │   ├── database.js                   sql.js init, schema, queryAll/queryOne/runSql/saveDb/transaction
        │   └── seeds.js                      seed users/settings/POs/invoices/recons/logs/notifications
        ├── services/
        │   ├── extractor.js                  PDF → invoice fields + line items + corruption checks
        │   ├── excelParser.js                XLSX/CSV → rows + detected column mapping
        │   └── reconciliation.js             6-stage 3-way matching engine
        └── routes/                           auth, invoices, purchaseOrders, reconciliation,
                                              reviews, dashboard, reports, activity, settings
```

### 4.1 Root `package.json` scripts

- `npm start` → `node server/src/index.js`
- `npm test` → `node server/scripts/test-workflows.js`
- `npm run install:all` → install server + client deps
- `npm run dev:server` → `cd server && npm run dev`
- `npm run dev:client` → `cd client && npm run dev`
- `npm run build:client` → `cd client && npm run build`

### 4.2 `server/package.json` scripts
`start`/`dev` → `node src/index.js`.

### 4.3 `client/package.json` scripts
`dev`, `build` (`tsc && vite build`), `preview`.

### 4.4 `.gitignore`
Ignores `node_modules/`, `client/node_modules/`, `server/node_modules/`, `*.sqlite`,
`*.sqlite-journal`, `server/uploads/*` (with `!server/uploads/.gitkeep`), `.env`, `.env.local`,
`.env.*.local`, logs, `.vscode/`, `.idea/`, OS junk. **Does not** ignore `client/dist`.

### 4.5 Tracked vs untracked
- **Tracked:** source, `client/dist/*`, `server/uploads/.gitkeep`, `README.md`, `start.bat`,
  `package.json`, `.gitignore`, `Smart-recon` (gitlink), etc.
- **Untracked/ignored:** `node_modules`, `server/smart_recon.sqlite`, `server/uploads/invoice_*`,
  `.vscode/tasks.json`, `.env`, logs.

### 4.6 `Smart-recon/` nested repo
A **separate git repository** nested inside; parent tracks only a **gitlink** named `Smart-recon`.
Contents: `.gitattributes`, `README.md` ("# Smart-recon"), own `.git`. Its remote diverged
("1 and 2 different commits"). It is **not** the main app and isn't needed to run; pushing the
parent does not push it. Do not `git add` its inner files in the parent.

---

## 5. Frontend (`client/`)

### 5.1 Entry & routing
- `main.tsx`: `ReactDOM.createRoot(...).render(<StrictMode><App/></StrictMode>)`.
- `App.tsx`: no router; `currentView` ∈ `landing`, `dashboard`, `upload`, `purchase-orders`,
  `reconciliation`, `review-queue`, `invoices`, `reports`, `activity`, `settings`, `help`; unknown
  → `dashboard`; `landing` is public; rest need session. `isSessionLoading` "Restoring your
  session...". `localStorage.smart_recon_token`. Logout clears token + user + → `landing`.
- **Keyboard:** `Ctrl/Cmd+K` global search; `Ctrl/Cmd+R` batch reconcile on reconciliation view;
  `u`→upload, `i`→invoices, `p`→purchase-orders, `a`→activity, `s`→settings, `w`→reports (not in
  inputs). `KNOWN_VIEWS` guard.
- **Role switch** (Navbar `onSwitchRole`): Admin→Swapnil/admin@smartrecon.io; Finance
  Reviewer→Sujal Keshri/reviewer@smartrecon.io; Auditor→Arjun/auditor@smartrecon.io; org
  "Volt Enterprise Finance"; **client-side only**.
- **Toasts** (`addToast`), **notification drawer**, **global search**, **modal**, **confetti**.
- Stats + notifications refresh on mount and on user set; `refreshStats` / `refreshNotifications`.

### 5.2 Views (`client/src/views/`, 12)
- **`LandingPage.tsx`** — public marketing page, 4-step workflow, features, contact form,
  sign-in/register CTAs, Terms/Privacy modal. (This is the standalone `landing` view; note the
  built bundle also contains a variant.)
- **`AuthModal.tsx`** — sign-in / register, demo logins, `Password@123`, sets token.
- **`DashboardView.tsx`** — KPI cards (5), charts (volume trend, status donut, discrepancy
  root-cause), batch reconcile, refresh. Data `GET /api/dashboard/stats`.
- **`UploadView.tsx`** — drag/drop + file pick; **PDF only**; upload → extraction table with
  editable corrections → `POST /api/invoices/upload`, `POST /api/invoices/:id/correct`; shows
  reconciliation result; auto-match.
- **`PurchaseOrdersView.tsx`** — list POs (search/status), detail, **manual add**, **Excel/CSV
  import wizard + interactive Column Mapper** (`/parse-file` + `/import`).
- **`ReconciliationView.tsx`** — reconciliation list/results, run single / run-all, status
  filters, discrepancy detail; `Ctrl/Cmd+R`.
- **`ReviewQueueView.tsx`** — exceptions (`MISMATCH`/`REVIEW_REQUIRED`/`CORRUPT`), severity +
  supplier filters (severity filter recently added), side-by-side PO vs invoice diff, decision
  form **APPROVE / REJECT / RETURN / RE_RUN**, reason + notes + reviewer, severity colors.
- **`InvoicesView.tsx`** — searchable invoice directory (status/search/limit/offset), detail
  modal (header totals + itemized breakdown + discrepancies + reviews + audit note), delete,
  re-open.
- **`ReportsView.tsx`** — executive summary KPIs, reconciliation audit log table, **Export CSV**,
  **Export Excel (.XLSX)** (now `?token=` appended), print view, refresh.
- **`ActivityLogView.tsx`** — immutable audit log, filter by action (ALL, RECONCILIATION_RUN,
  INVOICE_UPLOAD, PO_IMPORT, REVIEW_APPROVE, SETTINGS_UPDATE, ...), actor/role/IP/timestamp.
- **`SettingsView.tsx`** — reconciliation tolerances (amount %, abs $, qty %, date days, strict
  line items, auto-match, require-approval-mismatch), security (change password), profile; `GET`/
  `PUT /api/settings`, `POST /api/auth/change-password`.
- **`HelpView.tsx`** — operational docs, 3-step guide, FAQ (matching logic, Mismatch vs Partial,
  CORRUPT handling, audit overrides), support ticket form.

### 5.3 Components (`client/src/components/`)
`Sidebar.tsx`, `Navbar.tsx`, `NotificationDrawer.tsx`, `Toast.tsx`, `Modal.tsx`,
`GlobalSearch.tsx`, `ui/*`. Sidebar navigation + pending-review badge + user + logout + collapse;
Navbar search trigger, notifications, batch reconcile, role switch, etc.

### 5.4 API client (`client/src/services/api.ts`)
`API_BASE='/api'`; `getHeaders` adds `Content-Type: application/json` (skipped for `FormData`) +
`Authorization: Bearer <token>`; methods for every endpoint (see §12): `getHealth`, `login`,
`register`, `getMe`, `changePassword`, `forgotPassword`, `getDashboardStats`, `getInvoices`,
`getInvoice`, `uploadInvoice`, `correctInvoice`, `deleteInvoice`, `getPurchaseOrders`,
`getPurchaseOrder`, `parsePoSpreadsheet`, `importPurchaseOrders`, `runReconciliation`,
`runAllReconciliations`, `getReconciliations`, `getReconciliation`, `getReviewQueue`,
`submitReviewDecision`, `getReportsSummary`, `getActivityLogs`, `getNotifications`,
`markNotificationsRead`, `getSettings`, `updateSettings`. CSV/XLSX exports use direct `<a href>`
downloads (not `fetch`), appending `?token=`.

### 5.5 Types (`client/src/types/index.ts`)
`User`, `NotificationItem`, `DashboardStats`, invoice/PO/reconciliation/discrepancy/review types,
etc.

### 5.6 Build
`npm run build` → `tsc` type-check + `vite build` → `client/dist/` (`index.html` +
`assets/index-*.js` + `assets/index-*.css`, Google Fonts Inter + JetBrains Mono). Output committed.
Vite proxy `/api`→`http://localhost:5001` in dev. `client/node_modules` not committed.

---

## 6. Backend (`server/`)

### 6.1 `server/src/index.js` (app bootstrap)
- `express`, `cors`, JSON/urlencoded 20 MB, `PORT=process.env.PORT||5001`.
- `getDb()` + `seedData()`; `app.locals.db`.
- `/uploads` → `server/uploads`; `/sample-data` → repo `sample-data`; `client/dist` static; SPA
  fallback.
- `GET /api/health` → `{status:'ONLINE', service:'Smart Recon Enterprise API', version:'1.0.0',
  timestamp}`.
- Route mounting (§2.1): `/api/auth` public; listed resources protected with `authenticateToken`.
- `dotenv`: `require('dotenv').config({ path: path.join(__dirname, '../.env') })` loads
  `server/.env`; `PORT`, `JWT_SECRET` read from env; `.env` gitignored; **no required env**;
  defaults work out of the box.

### 6.2 Services
- **`extractor.js` `extractDocument(fileBuffer, mimeType, originalName)`** — only
  `application/pdf` → `extractFromPdf()`; else throws "Image OCR is not configured...". (§10)
- **`excelParser.js` `parseSpreadsheet(fileBuffer, originalName)`** — XLSX/CSV →
  `{ headers, rows, detectedMapping, preview, ... }`; `raw:true`; (§11)
- **`reconciliation.js` `runReconciliation(db, invoiceId, actorName='System Engine',
  actorRole='Automated Agent')`** — 6-stage engine; `saveReconciliationResult()`. (§9)

### 6.3 DB layer (`server/src/db/database.js`)
- `initSqlJs()`, load/`saveDb`, `initSchema`, `queryAll`, `queryOne`, `runSql`, `saveDb`,
  `transaction`, `getDb`. `dbFilePath = server/smart_recon.sqlite`. Writes are synchronous;
  `runSql` flushes whole DB to disk each call **unless inside a `transaction()`**; `transaction`
  `BEGIN/COMMIT/ROLLBACK`, **nested** (`transactionDepth` `WeakMap`, inner joins outer), `saveDb`
  once on outer `COMMIT`. `PRAGMA foreign_keys = ON;`. Schema declares FKs; app also does manual
  cascades on delete.
- `server/src/db/seeds.js` `seedData(db)`. (§8)

### 6.4 Routes (see full table §12)
`auth.js`, `invoices.js`, `purchaseOrders.js`, `reconciliation.js`, `reviews.js`, `dashboard.js`,
`reports.js`, `activity.js`, `settings.js`. All use `req.app.locals.db`, `query*`, `runSql`,
`uuid`. Errors → `res.status(500).json({error: err.message})`; validation → `400`; missing →
`404`; auth → `401`/`403`.

---

## 7. Database Schema & Persistence

Persistence: **sql.js** in-memory SQLite + `fs.writeFileSync(smart_recon.sqlite, db.export())`
after every mutation (and on `transaction()` commit; skipped per-statement inside a transaction);
`CREATE TABLE IF NOT EXISTS`; file gitignored; fresh DB auto-created + seeded. `saveDb`
catches/logs errors. `transaction()` for multi-write atomicity (nested-safe). `PRAGMA
foreign_keys = ON;`. IDs are **UUID v4** strings; timestamps `CURRENT_TIMESTAMP`; money `REAL`.
**No migrations framework**; schema additive. **`mysql2` was removed; not MySQL anymore** (commit
message notwithstanding).

### Tables

**`users`**: `id` PK; `name` NOT NULL; `email` UNIQUE NOT NULL; `password_hash` NOT NULL;
`role` NOT NULL default `'Finance Reviewer'`; `organization` default `'Volt Enterprise Ltd'`;
`created_at` default now. (Seeds use org `Volt Enterprise Finance` / `Volt Enterprise Audit`.)

**`purchase_orders`**: `id` PK; `po_number` UNIQUE NOT NULL; `supplier` NOT NULL;
`order_date` NOT NULL (text `YYYY-MM-DD`); `subtotal` REAL NOT NULL; `tax_amount` REAL NOT NULL;
`shipping` REAL default 0; `total_amount` REAL NOT NULL; `currency` default `'USD'`; `status`
default `'Approved'`; `created_at`.

**`po_items`**: `id` PK; `po_id` FK→purchase_orders ON DELETE CASCADE; `item_desc` NOT NULL;
`quantity` REAL NOT NULL; `unit_price` REAL NOT NULL; `total_price` REAL NOT NULL; `tax_rate`
REAL default 0.18.

**`invoices`**: `id` PK; `invoice_number` NOT NULL; `po_number`; `supplier` NOT NULL;
`invoice_date` NOT NULL; `due_date`; `subtotal` REAL NOT NULL; `tax_amount` REAL NOT NULL;
`shipping` REAL default 0; `total_amount` REAL NOT NULL; `currency` default `'USD'`; `status`
default `'Uploaded'`; `extracted_raw` (JSON text); `document_url`; `file_type`;
`review_status` default `'Pending Review'`; `reviewer_id`; `reviewer_notes`; `created_at`.
(Invoice `status` values used: `Uploaded`, `Reconciled`, `Review Required`, `Rejected`,
`Returned`, `Failed`. `review_status` values: `Pending Review`, `Reconciled & Cleared`,
`Auto-Approved Under Tolerance`, `Pending Manual Review`, `Pending Finance Sign-off`,
`Corrupt / QA Failure`, `Approved by Reviewer`, `Manual Override Approved: ...`, `Rejected: ...`,
`Returned to Vendor: ...`, `Reconciled & Cleared`, `Rejected - QA Corrupt Test`, etc.)

**`invoice_items`**: `id` PK; `invoice_id` FK→invoices ON DELETE CASCADE; `item_desc` NOT NULL;
`quantity` REAL NOT NULL; `unit_price` REAL NOT NULL; `total_price` REAL NOT NULL.

**`reconciliations`**: `id` PK; `invoice_id` FK→invoices ON DELETE CASCADE NOT NULL; `po_id`
FK→purchase_orders; `status` NOT NULL (`MATCHED`/`PARTIAL_MATCH`/`MISMATCH`/`REVIEW_REQUIRED`/
`CORRUPT`); `confidence_score` REAL default 100; `discrepancy_amount` REAL default 0;
`tolerance_rules_applied` text; `reconciliation_date` default now; `notes`. One row per invoice;
re-run **updates** + rewrites discrepancies.

**`discrepancies`**: `id` PK; `reconciliation_id` FK→reconciliations ON DELETE CASCADE NOT NULL;
`field_name` NOT NULL; `expected_value`; `actual_value`; `variance_amount` REAL default 0;
`severity` NOT NULL default `'MEDIUM'` (`CRITICAL`/`HIGH`/`MEDIUM`/`LOW`); `description` NOT NULL.

**`reviews`**: `id` PK; `invoice_id` FK→invoices NOT NULL; `reconciliation_id`;
`reviewer_name` NOT NULL; `action` NOT NULL (`APPROVE`/`REJECT`/`RETURN`/`RE_RUN`); `reason`
NOT NULL; `notes`; `created_at`. (Manual review audit; invoice `reviewer_notes` set from
`notes||reason`.)

**`activity_logs`**: `id` PK; `user_name` NOT NULL; `user_role` NOT NULL; `action` NOT NULL;
`entity_type` NOT NULL; `entity_id`; `details`; `ip_address` default `'127.0.0.1'`; `timestamp`
default now. Append-only. Actions incl. `SYSTEM_INIT`, `PO_IMPORT`, `INVOICE_UPLOAD`,
`RECONCILIATION_RUN`, `DISCREPANCY_FLAGGED`, `REVIEW_APPROVE`/`REVIEW_REJECT`/`REVIEW_RETURN`/
`REVIEW_RE_RUN`, `SETTINGS_UPDATE`, `USER_REGISTER`, `USER_LOGIN`, ... (note: `change-password`
does **not** write an activity log; auth events use `USER_LOGIN` / `USER_REGISTER`, not
`LOGIN`/`REGISTER`/`PASSWORD_CHANGE`)

**`notifications`**: `id` PK; `type` NOT NULL (`warning`/`danger`/`success`/`info`); `title`
NOT NULL; `message` NOT NULL; `link`; `is_read` INTEGER default 0; `created_at`.

**`settings`**: `key` PK; `value` NOT NULL; `description`; `updated_at` default now.

### Reconciliation `tolerance_rules_applied` examples
`Amount Tol: ±$10.00 / ±1.0%, Qty Tol: 0.0%, Date Tol: 15d` (note: in source it's a literal
`A±$.../A±...`; see §20), `QA Sanity assertions applied`, `PO Existence Validation`,
`Standard enterprise matching...`, etc.

---

## 8. Seeded / Demo Data

On a clean DB (`server/smart_recon.sqlite` absent), `seedData()` populates:

### Users (password `Password@123`, bcrypt salt 10)
- **Admin** `admin@smartrecon.io`, name **Swapnil**, org `Volt Enterprise Finance`
- **Finance Reviewer** `reviewer@smartrecon.io`, name **Sujal Keshri**, org `Volt Enterprise Finance`
- **Auditor** `auditor@smartrecon.io`, name **Arjun**, org `Volt Enterprise Audit`
(On every start, `UPDATE users SET name=...` fixes names; seeding skipped if any user exists.)

### Settings (7 keys)
- `amount_tolerance_percent` = `1.0`
- `amount_tolerance_absolute` = `10.00`
- `quantity_tolerance_percent` = `0.0`
- `date_tolerance_days` = `15`
- `strict_line_items` = `true`
- `auto_match_on_upload` = `true`
- `require_approval_mismatch` = `true` (seeded; **not** actually enforced by the engine)

### Purchase Orders (5) + line items
- `ORD-88412` Volt-Tech Electricals 2026-10-14 subtotal 2030.00 tax 365.40 ship 50.00 total
  **2445.40** `Approved & Verified`; items: Industrial Heavy Stabilizer 10kVA ×2 @450; Commercial
  Ceiling Fan 56" ×10 @65; Modular Circuit Breaker Panel 12-Way ×4 @120 (tax 0.18)
- `ORD-77291` CyberTech Logistics 2026-10-10 900/90/45 **1035.00** `Approved`; Rackmount Server
  Rail Kit 2U ×5 @180 (0.10)
- `ORD-65103` Apex Construction Tools 2026-10-05 2200/264/80 **2544.00** `Approved`; Heavy Duty
  Hydraulic Jack 20T ×10 @220 (0.12)
- `ORD-91204` Industrial Supplies Co 2026-09-28 2480/372/60 **2912.00** `Approved`; Pneumatic
  Impact Wrench Kit ×8 @310 (0.15)
- `ORD-55420` Nova Steel Solutions 2026-10-18 925/111/50 **1086.00** `Approved`; Galvanized
  Conduit Piping 2" ×50 @18.50 (0.12)

### Invoices (5) + items + reconciliations + discrepancies
1. `INV-2026-9910` / `ORD-88412` Volt-Tech 2026-10-14 due 2026-11-13 2030/365.40/50 **2445.40**
   `Reconciled`/`Reconciled & Cleared`; **MATCHED** 100 conf 0 disc; same 3 items.
2. `INV-2026-8812` / `ORD-77291` CyberTech 2026-10-11 due 2026-11-10 900/90/52 **1042.00**
   `Reconciled`/`Auto-Approved Under Tolerance`; **PARTIAL_MATCH** 94 conf 7.00 disc; shipping
   $45→$52 +$7 LOW; 1 item.
3. `INV-2026-7450` / `ORD-65103` Apex 2026-10-08 due 2026-11-07 2640/316.80/80 **3036.80**
   `Review Required`/`Pending Manual Review`; **MISMATCH** 68 conf 492.80 disc; qty 10→12 +2 HIGH;
   total $2544→$3036.80 +$492.80 HIGH; 1 item (qty 12).
4. `INV-2026-6301` / `ORD-91204` Industrial 2026-10-02 due 2026-11-01 2680/402/60 **3142.00**
   `Review Required`/`Pending Manual Review`; **MISMATCH** 62 conf 230.00 disc; unit price
   $310→$335 +$25 CRITICAL; qty... total +$230; 1 item (8 @335).
5. `INV-ERROR-999` / `ORPHAN-REF` Volt-Tech (Corrupt) `00/00/0000` 0s `Failed`/`Rejected - QA
   Corrupt Test`; **CORRUPT** 10 conf; discrepancies incl invalid date `00/00/0000`, `NaN`,
   orphan `ORPHAN REF`, missing PO; no items.

### Activity logs (6 seeded) + notifications (4 seeded)
- Notifications: warning "Overbilling Detected" `INV-2026-7450` +2; danger "Price Hike Flagged"
  `INV-2026-6301` $335 vs $310; success "Automated Match Success" `INV-2026-9910`; info
  "Tolerance Cleared" `INV-2026-8812` +$7. Links `/review-queue`, `/invoices`, `/reconciliation`.
- Sample activity incl `SYSTEM_INIT`, `PO_IMPORT`, `INVOICE_UPLOAD`, `RECONCILIATION_RUN`,
  `DISCREPANCY_FLAGGED`, with demo actors (Alex Morgan/Swapnil, Sarah Jenkins/Sujal Keshri) and
  IPs `127.0.0.1` / `192.168.1.104`. (Names in logs are seed data, independent of seeded user
  names.)

### Frontend
UI "1-Click Demo Login", role switch lists Admin→Swapnil, Finance Reviewer→Sujal Keshri,
Auditor→Arjun; org "Volt Enterprise Finance".

---

## 9. The 3-Way Reconciliation Engine

`server/src/services/reconciliation.js`. `runReconciliation(db, invoiceId, actorName, actorRole)`
→ `saveReconciliationResult(...)` → result object `{ reconciliationId, invoiceId, poId, status,
confidenceScore, discrepancyAmount, toleranceRulesApplied, notes, discrepancies[] }`.

### Inputs
- `invoices` row + `invoice_items`; `settings` (`amount_tolerance_percent`, `_absolute`,
  `quantity_tolerance_percent`, `date_tolerance_days`, `strict_line_items`, `auto_match_on_upload`,
  `require_approval_mismatch`); `extracted_raw` JSON (`isCorrupt`, `corruptFlags`); matching `PO` +
  `po_items`.
- Tolerance defaults if unset: amount% `1.0`, amount$ `10.00`, qty% `0.0`, date days `15`,
  strict `true`.

### The 6 stages (exactly as implemented; "documented 3-way" + sanity)

**Stage 0 / early-out — Corrupt detection.** If `extracted_raw.isCorrupt` **or**
`invoice.invoice_date==='0000-00-00'` **or** `total_amount<0` → **`CORRUPT`**, confidence `15`,
`po_id=null`, discrepancy_amount `0`, rules `QA Sanity assertions applied`; each `corruptFlags`
entry → `CRITICAL` discrepancy (`field_name='Integrity Check'`); **return early** (no PO matching).
(Note: engine checks invoice_date string `'0000-00-00'`, while extractor sets that on malformed
dates.)

**Stage 1 — PO Reference Lookup.** If `po_number` present and `!=='ORPHAN-REF'`, exact
`purchase_orders.po_number` match; **fallback** `supplier LIKE %...%` (first match). If **no PO**
→ **`MISMATCH`** conf `30`, discrepancy `CRITICAL` "orphan/unregistered PO", `po_id=null`,
discrepancy_amount = `invoice.total_amount`, rules `PO Existence Validation`, **return early**.

**Stage 2 — Supplier Verification.** Normalize both suppliers (lowercase, strip non-alphanumeric);
match if either `includes` the other; else `CRITICAL` discrepancy `Supplier Identity`.

**Stage 3 — Line-Item Matching.** For each `invoice_item`, find matching `po_item`:
- `strict_line_items===true`: exact lowercase description equality;
- else substring either way **or** first-12-chars equality.
- **Uncontracted item** (no match): `HIGH` discrepancy, variance = line total; `continue`.
- **Unit price check**: `|invUnit - poUnit| > 0.01` → discrepancy; severity **`CRITICAL` if
  invoiced > PO (price hike)** else `LOW` (discount); variance = `|diff| * qty`; adds to line
  variance. `field_name='<desc> - Unit Price'`.
- **Quantity check**: `|invQty - poQty| > 0.001` → discrepancy; severity **`HIGH` if overbilled
  (invQty > poQty)** else `MEDIUM` (partial shipment); variance = `|diff| * poUnit`; adds to line
  variance. `field_name='<desc> - Quantity'`. (Note `qtyTolPct` is read but **not** used in this
  check.)

**Stage 4 — Header totals / Tolerance.** `amountDiff = invoice.total_amount - po.total_amount`;
`absAmountDiff`; `pctAmountDiff = abs / po.total_amount *100`. (Line-item variances accumulated in
`totalLineVariance` are computed but **not** used in final amount check; final amount check uses
header `total_amount` vs PO `total_amount`.)

**Stage 5 — Date tolerance.** `invoice_date - po.order_date` in whole days:
- `diffDays < -1` (invoice pre-dates PO by >1 day): `MEDIUM` discrepancy `Invoice Date Timing`;
- `diffDays > dateTolDays` (default 15): `LOW` discrepancy `Date Expiration`. (Unparseable dates →
  `NaN`, comparisons false; but CORRUPT usually short-circuits earlier.)

**Stage 6 — Final status determination** (priority order):
1. any `CRITICAL` → **`MISMATCH`**, conf `max(20, 60 - n*10)`, notes critical;
2. else any `HIGH` → **`MISMATCH`**, conf `max(30, 70 - n*8)`, notes high-severity;
3. else `absAmountDiff > 0.01`:
   - **within tolerance** (`absAmountDiff <= amountTolAbs` **OR** `pctAmountDiff <= amountTolPct`)
     → **`PARTIAL_MATCH`**, conf `93`, notes `Within acceptable tolerance...`;
   - else → **`REVIEW_REQUIRED`**, conf `78`, notes human approval required;
4. else `discrepancies.length===0` → **`MATCHED`**, conf `100`, `100% matched against PO
   <po_number>...`;
5. else → **`PARTIAL_MATCH`**, conf `90`, `All major checks passed with minor non-critical
   warnings.`
`discrepancy_amount = absAmountDiff`. `tolerance_rules_applied` string records effective tolerances.
`CORRUPT` / orphan `MISMATCH` early-outs bypass this.

### `saveReconciliationResult` effects
- **Upsert** `reconciliations` (one per invoice; existing → `DELETE` old discrepancies + `UPDATE`
  + `CURRENT_TIMESTAMP`); `po_id`; `confidence_score`; `discrepancy_amount`; `notes`;
  `tolerance_rules_applied`.
- Insert `discrepancies` (values stringified; `variance_amount||0`).
- **Update invoice**: base `Reconciled`/`Reconciled & Cleared`; `CORRUPT`→`Failed`/`Corrupt / QA
  Failure`; `MISMATCH`→`Review Required`/`Pending Manual Review`; `REVIEW_REQUIRED`→`Review
  Required`/`Pending Finance Sign-off`; `PARTIAL_MATCH`→`Reconciled`/`Auto-Approved Under
  Tolerance`.
- **Activity** `RECONCILIATION_RUN`.
- **Notification** if `MISMATCH`/`CORRUPT`/`REVIEW_REQUIRED` (type `danger` for CORRUPT else
  `warning`, link `/review-queue`).

### Statuses & severities
Reconciliation: `MATCHED`, `PARTIAL_MATCH`, `MISMATCH`, `REVIEW_REQUIRED`, `CORRUPT`. Severity:
`CRITICAL`, `HIGH`, `MEDIUM`, `LOW`. Confidence: numeric 0–100 (100 MATCHED; 93; 90; 78; ~60–70;
30; 15; 10; seeded examples 94/68/62/10).

### Review Queue source
`GET /api/reviews` selects invoices joined to reconciliations `WHERE r.status IN ('MISMATCH',
'REVIEW_REQUIRED', 'CORRUPT')`, attaches discrepancies, `max_severity_level`, counts; optional
`supplier LIKE`, `severity` threshold; `ORDER BY max_severity_level DESC, created_at DESC`.

### Batch
`POST /api/reconciliation/run-all` re-runs for **all invoices**. `POST /api/reconciliation/run`
single. Invoice `correct` re-runs. Review `RE_RUN` re-runs. Upload auto-runs when
`auto_match_on_upload==='true'`.

---

## 10. Document Extraction (PDF → Data)

`server/src/services/extractor.js`. Only **text-based PDF** (`application/pdf`); **`pdf-parse`**
text; empty text → error; non-PDF → error. **No OCR / no image support**; scanned invoices
unsupported. **Invoice upload itself only accepts `application/pdf`, 15 MB.**

### Extracted fields
`invoice_number`, `po_number`, `supplier`, `invoice_date`, `due_date`, `subtotal`, `tax_amount`,
`shipping`, `total_amount`, `currency` (default `USD`; `Currency: XXX`), `items[]`
(`item_desc`, `quantity`, `unit_price`, `total_price`, `isCorrupt`), `isCorrupt`, `corruptFlags[]`,
`confidence` (10–100), `raw_text` (first 1500 chars). Stored: invoice columns + `invoice_items` +
`extracted_raw` (full JSON) + `document_url` + `file_type='application/pdf'`.

### Heuristics (regex/line scanning; order of lines)
- **Supplier**: scan first ~8 lines; known-vendor keyword match (`VOLT-TECH`→Volt-Tech
  Electricals, `CYBERTECH`, `APEX`, `INDUSTRIAL`, `NOVA STEEL`); else first non-`PAGE`/`TEST`/
  `COMMERCIAL` line len>3; default `Unknown Supplier`.
- **Invoice #**: `Invoice (Number|No|#)?:\s*<token>`; fallback generated `INV-<last6ofTS>` +
  `corruptFlags 'Missing explicit Invoice # header'`; token containing `ERROR`/`[`/`INVALID` →
  **CORRUPT**.
- **PO**: `Order Ref(erence)?` or `PO(Number|No|#)?:\s*<token>`; token containing `[`/`ORPHAN`/
  `MISSING` → **CORRUPT**; missing → confidence −20.
- **Invoice date**: `Date:\s*<...>`; `00/00/0000` / `31/13/2026` / `Invalid` → **CORRUPT**,
  `invoice_date='0000-00-00'`; else `Date` parse → **local-time** `YYYY-MM-DD` (recent change; not
  UTC); default today; unparseable → raw string.
- **Due date**: `Due Date:\s*<...>`, `YYYY-MM-DD` or `d/m/yyyy`, normalized local `YYYY-MM-DD`.
- **Line items**: numbered rows `<n> <desc> <qty> <unit$> <total$>` (spaced) **or** compact
  (no-space) form with disambiguation choosing `qty*unit≈total` (±0.1); dedupe identical rows;
  `qty<0` → **CORRUPT**; `|qty*unit - total| > 0.1` (qty>0) → **CORRUPT** arithmetic mismatch;
  `NaN`/`ABC`/`XYZ` + ITEM/DESCRIPTION/TOTAL/QTY → **CORRUPT**.
- **Totals**: `Subtotal:`, `Tax (x%):`, `Shipping:`, `(Grand) Total:`; negative tax → **CORRUPT**;
  `subtotal` fallback sum line totals; `total_amount` fallback `subtotal+tax+shipping`; if not
  corrupt & subtotal>0 & total>0 and `|subtotal+tax+shipping - total| > 1.0` → `corruptFlags` sum
  mismatch (note: pushes flag but **does not** set `isCorrupt=true` here!).
- **Corrupt markers**: text contains `CORRUPT`, `FATAL QA TEST FLAG`, `ERROR TESTING`, `QA Test
  Failed`; invoice `INV-ERROR-999`-style; `ORPHAN`/`MISSING`; `00/00/0000`; `NaN`.
- **Confidence**: start 100; `isCorrupt`→25; −15/flag; −20 no PO; −30 no items; clamp 10–100.
- `extractDocument` rejects non-PDF; `pdf-parse` errors propagate → `500`.

Recent fixes in working tree: `raw:true`... (that's XLSX; see §11) and **local-time date
formatting** instead of `toISOString()` UTC for invoice/due dates.

---

## 11. Purchase-Order Spreadsheet Import

`server/src/services/excelParser.js` + `POST /api/purchase-orders/parse-file` +
`POST /api/purchase-orders/import`. **Excel `.xlsx`/`.xls`, `.csv`**; 10 MB; memory storage; first
worksheet; **`XLSX.read(..., raw:true)`** + `sheet_to_json(raw:true)` (recent fix so ISO dates
aren't turned into serial numbers). Header row row 0; `headers` trimmed; `BOM` etc handled by
library.

### `parseSpreadsheet` output
`{ headers, rows, rawRows, detectedMapping, ... }`. **Auto-detected column mapping** (header
synonyms, case/space-insensitive), key fields: `po_number`, `supplier`, `order_date`,
`quantity`, `unit_price`, `total_amount`, `item_desc`. Frontend **Column Mapper** lets user
override `mapping`. (Recent change removes hard-coded `ORD-` prefix on `po_number` — values used
as-is.)

### `POST /api/purchase-orders/import` (`{ rows, mapping }`)
- Group rows by `po_number` (`row[mapping.po_number]`, trimmed; empty skipped).
- `supplier` (`mapping.supplier`, default `Imported Vendor`); `order_date`
  (`mapping.order_date`, default today); `currency='USD'`.
- Items: `item_desc` (default `Purchased Line Item`); `quantity` (`parseFloat`, default 1);
  `unit_price` (default 0); `total_price` (`mapping.total_amount` else `qty*unit`); `tax_rate
  0.18`.
- Per PO: `subtotal = Σ item.total_price`; **`tax = subtotal * 0.18` (18%, hard-coded)**; `total =
  subtotal + tax`. **Existing PO** (same `po_number`): update + `DELETE` old `po_items`
  (`updatedCount++`). **New**: `INSERT` `shipping=50.00`, `total_amount = total + 50.00`,
  `status='Approved'`, `currency='USD'` (`createdCount++`). (Note asymmetry: shipping 50 added to
  `total_amount` for created POs; not re-added on update; `total` excludes shipping.)
- **`PO_IMPORT`** activity log. Returns counts.

---

## 12. HTTP API Reference

Base `/api`. JSON. Auth header `Authorization: Bearer <JWT>`. Public: `/api/health`,
`/api/auth/login`, `/api/auth/register`, `/api/auth/forgot-password`. Everything else protected.
CSV/XLSX accept `?token=`. `401` missing/invalid JWT; `403` bad token; `400` validation; `404`
not found; `500` error `{error}`. Frontend `api.ts` mirrors these.

### Health
- `GET /api/health` — `{status:'ONLINE', service:'Smart Recon Enterprise API', version:'1.0.0',
  timestamp}`. Public.

### Auth (`/api/auth`)
- `POST /api/auth/login` `{email,password}` → `{token, user}` (bcrypt verify; **`USER_LOGIN`**
  activity; `401`; `400` missing). `user` = `{id,name,email,role,organization}`.
- `POST /api/auth/register` `{name,email,password,role?,organization?}` → `201` `{token, user}`;
  email lowercased/trimmed; unique email **`409`**; **password min length 6**; `role` default
  `Finance Reviewer`; `organization` default `Enterprise Finance Operations`; **`USER_REGISTER`**
  activity; `400`.
- `GET /api/auth/me` (JWT) → `{user}`; `404`.
- `POST /api/auth/change-password` (JWT) `{currentPassword,newPassword}` → verify + bcrypt update;
  `{message}`; `400`; **no activity log**.
- `POST /api/auth/forgot-password` `{email}` → **public**; generic anti-enumeration `message` +
  **`devResetToken`** `'RECON-RESET-XXXXXX'` random; **no email sent; no reset endpoint**; mock/
  development.
JWT payload **`{id,email,name,role,organization}`**; secret `JWT_SECRET ||
'smart-recon-enterprise-secret-key-2026'`; **expiry `24h`**. `authenticateToken` reads
`Authorization: Bearer`, else **`req.query.token`**, else **`req.body.token`**; `401` missing /
`403` invalid.

### Invoices (`/api/invoices`, JWT)
- `GET /api/invoices?status&search&limit=50&offset=0` → `{invoices, total}` (+recon fields).
- `GET /api/invoices/:id` → invoice + `items` + `discrepancies` + `reviews` (+po fields).
- `POST /api/invoices/upload` (`multipart/form-data`, field `file`, **PDF only**, 15MB) → `201`
  `{message, invoiceId, extracted, reconciliation}`; stores file; inserts invoice+items; auto
  reconcile if `auto_match_on_upload`; `INVOICE_UPLOAD`.
- `POST /api/invoices/:id/correct` `{invoice_number,po_number,supplier,invoice_date,subtotal,
  tax_amount,shipping,total_amount,items[]}` → update + replace items + re-run; `404`.
- `DELETE /api/invoices/:id` → cascade delete discrepancies/reconciliation/items/reviews/invoice.

### Purchase Orders (`/api/purchase-orders`, JWT)
- `GET /api/purchase-orders?search&status` → `{purchaseOrders}` (+`item_count`,
  `related_invoice_count`).
- `GET /api/purchase-orders/:id` → PO + `items` + `relatedInvoices`. `404`.
- `POST /api/purchase-orders/parse-file` (multipart `file`, XLSX/CSV, 10MB) → preview + mapping.
- `POST /api/purchase-orders/import` `{rows, mapping}` → create/update; `PO_IMPORT`. `400`.
  (See §11. Note: no manual single-PO create endpoint; creation is via import; frontend "manual
  add" uses import path.)

### Reconciliation (`/api/reconciliation`, JWT)
- `POST /api/reconciliation/run` `{invoiceId, actorName='Swapnil', actorRole='Reviewer'}` →
  result. `404`/`400`.
- `POST /api/reconciliation/run-all` → re-run all invoices → `{message, ...}`.
- `GET /api/reconciliation/results?status` → list reconciliations.
- `GET /api/reconciliation/:id` → one + discrepancies. `404`.

### Reviews (`/api/reviews`, JWT)
- `GET /api/reviews?severity&supplier` → `{queue}` (`MISMATCH`/`REVIEW_REQUIRED`/`CORRUPT`;
  severity threshold CRITICAL4/HIGH3/MEDIUM2/LOW1; attached `discrepancies`; ordered).
- `POST /api/reviews/decision` `{invoiceId, reconciliationId?, action, reviewerName='Swapnil',
  reason, notes?}` `action` ∈ **`APPROVE` | `REJECT` | `RETURN` | `RE_RUN`**:
  - `APPROVE` → invoice `Reconciled`, review `Manual Override Approved`, recon `MATCHED`;
  - `REJECT` → invoice `Rejected`, `Rejected:`, recon `MISMATCH`;
  - `RETURN` → invoice `Returned`, `Returned to Vendor`, recon `REVIEW_REQUIRED`;
  - `RE_RUN` → re-run engine, return `{message, reconciliation}` (no review row for `RE_RUN`);
  - insert `reviews`, update `reviewer_notes`, `REVIEW_<action>` activity + notification.
  `400` missing invoiceId/action; `404`. (`reason` required by API client; server defaults
  `'Manual review completed'`.)

### Dashboard (`/api/dashboard`, JWT)
- `GET /api/dashboard/stats` → KPIs: `kpi` (totals, pendingReviews, matched, mismatch, corrupt,
  totalDiscrepancyAmount, complianceRate, ...), `trend`, `statusBreakdown`, `discrepancyBreakdown`,
  `recentActivity`, etc. (counts from invoices/reconciliations/discrepancies/activity).

### Reports (`/api/reports`, JWT)
- `GET /api/reports/summary` → `{report:[...]}` reconciliation audit rows (invoice #, PO,
  supplier, totals, variance, status, timestamp).
- `GET /api/reports/export/:format` `format` ∈ `csv` | `xlsx` → file download
  (`smart_recon_report.csv` / `.xlsx`; `application/vnd.openxmlformats-officedocument...`);
  `?token=`. CSV quoting; XLSX sheet. (CSV link in UI also appends `?token=`; recent change adds
  it to XLSX too.)

### Activity (`/api/activity`, JWT)
- `GET /api/activity/logs?action` → `{logs}`. 
- `GET /api/activity/notifications` → `{notifications}`. 
- `POST /api/activity/notifications/mark-read` `{id?}` → mark one/all read.

### Settings (`/api/settings`, JWT)
- `GET /api/settings` → `{settings}`. 
- `PUT /api/settings` `{key:value,...}` → upsert; `SETTINGS_UPDATE`. Keys in §8/§9.

---

## 13. Authentication, Roles & Security

- **JWT** `jsonwebtoken`, HS256, `Bearer`, **`24h`**, payload `{id,email,name,role,organization}`.
  Secret `JWT_SECRET` env or **default `'smart-recon-enterprise-secret-key-2026'`** —
  **production must set a strong `JWT_SECRET`**. `authenticateToken` middleware; `401`/`403`.
  `GET /me`, `change-password` check token. Token via `Authorization`, `?token=`, or body `token`
  (exports use `?token=`). `dotenv` (`server/.env`).
- **Passwords**: `bcryptjs` salt 10; never returned; `password_hash`.
- **Roles**: `Admin`, `Finance Reviewer`, `Auditor` (+ seeded). Roles are stored/returned and used
  in audit, but **most endpoints are not role-restricted** server-side; frontend "Auditor read-only"
  / role-switch is **UI-only**. `require_approval_mismatch` seeded but not enforced.
- **CORS** open; JSON 20MB; **PDF-only** invoice upload + 15MB; spreadsheet 10MB; **no rate
  limiting**; uploaded files served at `/uploads`; `server/uploads` gitignored.
- **Audit**: append-only `activity_logs` (+IP); `reviews`; invoice `reviewer_*`. Activity feed.
- **No OCR**, no scanned-PDF support; no external calls; DB local; no secrets in repo; `.env`
  gitignored; default JWT secret is a known dev value.
- `forgot-password` is **mock/development**: generic message + random `devResetToken`; no email;
  no reset endpoint.
- Nested `Smart-recon/` repo has its own remote; separate.

---

## 14. Configuration & Environment Variables

`dotenv` (`server/.env` loaded via `require('dotenv').config({path:...})` in `server/src/index.js`);
`.env` / `.env.local` gitignored; **no `.env.example` committed**; everything has defaults so it
runs with zero config.

- **`PORT`** — backend port; default `5001`. (`server/src/index.js`)
- **`JWT_SECRET`** — JWT signing secret; default `smart-recon-enterprise-secret-key-2026`.
  (`server/src/routes/auth.js`)
- `NODE_ENV`, etc. — not specially used. `PATH`, etc standard.
No DB env vars (SQLite file path hard-coded `server/smart_recon.sqlite`; `mysql2` removed; not
MySQL). No `VITE_*` used; frontend uses `/api` + same-origin proxy; `localStorage.smart_recon_token`.
No OCR keys; no external service keys. `.vscode` task uses `npm start`. `start.bat` uses `node
src\index.js` in `server\`.

---

## 15. How to Install, Run, Build, Test

**Prerequisites:** Node.js **18+** (tested v24), npm **10+**, Git. (Windows `start.bat`.)

```bash
# 1. Install dependencies (root convenience or manually)
npm run install:all
# or:
cd server && npm install && cd ../client && npm install && cd ..

# 2. (Optional) Run automated integration tests
npm test
# or: node server/scripts/test-workflows.js   (README: "29 passing test assertions")

# 3a. Run UNIFIED full-stack app (serves built client + API on one port)
npm start
# or: cd server && node src/index.js
# or: start.bat                      (Windows)
# or VS Code task "Start Smart Recon" (.vscode/tasks.json -> npm start)
# Open http://localhost:5001   (API health: http://localhost:5001/api/health)
# Demo login: admin@smartrecon.io / Password@123

# 3b. Run DEV servers concurrently
npm run dev:server          # terminal 1: API on http://localhost:5001
npm run dev:client          # terminal 2: Vite on http://localhost:5173 (proxy /api -> 5001)
# or: cd server && npm run dev  +  cd client && npm run dev

# 4. Build frontend for production
npm run build:client
# or: cd client && npm run build     (tsc + vite build -> client/dist)
```

- On first run, `server/smart_recon.sqlite` is created + seeded; frontend `client/dist` must exist
  for unified mode (it's committed; rebuild after `client/src` changes with `npm run build:client`).
- Port 5001 API; 5173 Vite dev. `GET /api/health`. `Ctrl+C` to stop; `start.bat` `pause`.
- Sample data in `sample-data/` (also served at `/sample-data`).

---

## 16. Sample Data & QA Documents

`sample-data/` (also `GET /sample-data/...`):
1. **`VoltTech_Valid_PO_and_Invoice.pdf`** — approved PO `ORD-88412` + tax invoice `INV-2026-9910`
   Volt-Tech Electricals $2,445.40; **expect `MATCHED`, 0 discrepancies** (matches seeded PO).
2. **`VoltTech_Corrupt_QA_Test.pdf`** — deliberate QA failures: unparseable date `31/13/2026`
   (and/or `00/00/0000`), missing PO id/orphan, **negative quantity `-2`**, **`NaN`**, wrong sums,
   `CORRUPT`/`QA Test Failed` markers; **expect `CORRUPT`**.
3. **`Purchase_Orders_Standard.xlsx`** — standard Excel PO dataset for batch import.
4. **`Purchase_Orders_Custom_Headers.csv`** — custom headers (`Order_Ref`, `Vendor_Name`,
   `Ordered_Qty`, ...) to demonstrate **Column Mapper** auto-detection + manual mapping.

`server/scripts/generate-samples.js` regenerates sample assets (sample POs/invoices incl corrupt
QA). Local uploaded invoices: `server/uploads/invoice_*.pdf`.

---

## 17. Test Suite

`npm test` / `node server/scripts/test-workflows.js`. Node script (no framework); asserts
**database persistence, PDF extraction, reconciliation logic, audit logging** across realistic
workflows (upload valid PDF → match; corrupt QA; quantity/price mismatch; PO import; review
decision; settings; etc.). README states **29 passing assertions**. Exit non-zero on failure.
Uses temp DB / real server code paths. (No client tests; no coverage tool.)

---

## 18. Backend Scripts (`server/scripts/`)

- **`test-workflows.js`** — integration test suite (§17).
- **`generate-samples.js`** — generate `sample-data` test assets (valid PO+invoice PDF; corrupt
  QA PDF; standard XLSX; custom-header CSV; etc.).
- **`git-init.js`** — `isomorphic-git` init `main`, stage all files (ignoring `node_modules`,
  `.git`, `*.sqlite`, uploads, OS junk), initial commit `'Initial commit: Smart Recon — Automated
  Invoice Reconciliation System'` author `Smart Recon System <admin@smartrecon.io>`. Usage `node
  scripts/git-init.js`. (Parent repo already initialized; not needed.)
- **`git-push.js`** — `isomorphic-git` push `main`. Usage `node scripts/git-push.js
  <GITHUB_REPO_URL> [GITHUB_TOKEN]`. Sets/overrides `origin`, pushes `main`, `onAuth` uses token
  (or `'git'`). **Alternative to `git push`.** Current `origin` →
  `https://github.com/anjalitiwarcs27-coder/SmartRecon.git`. (Pushing also pushes any commits;
  nested `Smart-recon` repo is separate.)

---

## 19. Git & Deployment / Pushing

- **Repo:** `main`; `origin` → `https://github.com/anjalitiwarcs27-coder/SmartRecon.git`. Up to
  date with `origin/main` + local uncommitted changes (§2.3). Nested `Smart-recon/` separate repo
  (gitlink). `.gitignore` as §4.4. `client/dist` committed (rebuild + commit after client
  changes). `server/smart_recon.sqlite`, `node_modules`, `server/uploads/*`, `.env`, `.vscode/`
  ignored.
- **Standard push:** `git add -A && git commit -m "..." && git push origin main`. Or
  `node server/scripts/git-push.js <url> [token]`.
- **This task:** `documentFolder.md` created + everything committed + pushed to `origin main`.
- **Deployment:** unified server needs `client/dist`; `PORT`; `JWT_SECRET`; writable
  `server/uploads`; writable `server/smart_recon.sqlite`; Node 18+. No external services required.
  Restrict invoice upload to PDF; no OCR. `server/uploads` must exist (auto-created; `.gitkeep`
  tracked).

---

## 20. Known Limitations & Quirks

- **PDF-only invoices; no OCR; scanned invoices unsupported.** `pdf-parse` text required. Strict
  `application/pdf`. 15 MB.
- **Extraction is heuristic regex**, not real AI; layout-sensitive; supplier keyword list small;
  invoice/PO number patterns specific; line-item parsing handles spaced + compact forms with
  arithmetic check; can produce `corruptFlags`; `confidence` heuristic. Manual `correct` endpoint
  exists for fixing.
- **Sum-mismatch flag bug:** total sum check **pushes `corruptFlags` but does not set
  `isCorrupt=true`**; such invoices may not be `CORRUPT` from this check alone.
- **`qtyTolPct` read but not applied** in quantity check (effectively 0% strict). `strictItems`
  toggles exact vs substring match.
- **`totalLineVariance` accumulated but not used** in final amount check (header totals vs PO
  totals used).
- **`require_approval_mismatch` not enforced**; **roles not enforced** server-side; **Auditor
  read-only is UI-only**; **role-switch UI-only**; `reviewer_id` set on review but not used for
  permissions.
- **`forgot-password` mock** (`devResetToken`, no email/reset); no rate limiting; **default JWT
  secret**; CORS `*`; `/uploads` public.
- **`mysql2` removed in working tree; uses sql.js/SQLite**; commit `c68fc5b` message says
  "migrate server to mysql2" but tree shows sql.js (likely mid-change/revert). **`dotenv`
  loaded**; no DB env. `server/smart_recon.sqlite` gitignored; `saveDb` whole-file rewrite;
  `transaction()` not used everywhere; `PRAGMA foreign_keys = ON;` + nested transactions +
deferred `saveDb` (recent hardening). `deleted server/uploads/.gitkeep` in working
  tree; `.gitignore` `!server/uploads/.gitkeep`.
- **Purchase-order import**: hard-coded **18% tax**; **50 shipping** added only on create + total;
  asymmetry create vs update; no separate manual PO create endpoint; `raw:true` XLSX recent fix;
  no `ORD-` prefix forcing (recent fix).
- **Recent local-time date fixes** in extractor (not UTC) to avoid day shift.
- **Reconciliation message tweak**: no `ORD-` prefix added to `po_number` strings (recent fix).
- **Nested `Smart-recon/`** separate repo; **`.vscode/` gitignored** though `tasks.json` exists
  locally; **`.gitkeep` deleted** locally.
- **`client/dist` committed**; rebuilt bundle `index-rGt8ovZ_.js` vs `index-DS_LJ5Mp.js`.
- **Reports XLSX** now `?token=`; server `authenticateToken` must read `req.query.token` (it
  does); CSV already did.
- No `.env.example`; no migrations; no TypeScript on server; no lint; no client tests.
- Frontend `App` vs built `dist` bundle differences; standalone `landing` view vs built variant.
- `LandingPage` contact form shows success without sending; HelpView support form shows success
  without sending. `getDashboardStats` exact field names may vary; client reads defensively.
- `npm start` requires `client/dist` for unified serving; otherwise API-only + no SPA fallback.
- `GET /api/reconciliation/results` vs `/:id` ordering; `/api/invoices/:id` after `/upload` etc.
- Windows `start.bat`; paths with backslashes; PowerShell `grep` unavailable (use `Select-String`
  or built-in tools).

---

## 21. Glossary

- **Invoice**: supplier bill; uploaded PDF; extracted; reconciled. **PO / Purchase Order**:
  contracted order (`ORD-...`); registry; line items. **3-Way Matching**: invoice vs PO vs
  receipt/contracted qty + tolerances. **Reconciliation**: engine output; status; confidence;
  discrepancies; per-invoice upsert. **Discrepancy**: mismatch field w/ expected/actual/variance/
  severity. **Severity**: CRITICAL/HIGH/MEDIUM/LOW. **Status**: MATCHED / PARTIAL_MATCH /
  MISMATCH / REVIEW_REQUIRED / CORRUPT. **Tolerance**: amount% / amount$ / qty% / date days /
  strict. **Review Queue / Exception**: invoices needing human decision. **APPROVE/REJECT/RETURN/
  RE_RUN**: review actions. **Audit Log / Activity Log**: immutable events. **Notification**:
  in-app alert. **CORRUPT**: document integrity failure. **Confidence**: 0–100. **OCR**: not
  supported. **sql.js**: WASM SQLite. **JWT**. **Role**: Admin / Finance Reviewer / Auditor.
  **Smart Recon**: product. **documentFolder.md**: this document.

---

*Generated as a complete, source-verified reference. If code changes, re-verify §9 (engine),
§10 (extractor), §11 (import), §12 (API), §7 (schema), §13 (security), §2.3 (git state).*
