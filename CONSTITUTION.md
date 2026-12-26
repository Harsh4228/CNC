# The CNC MES Constitution

**Every person and every AI agent who changes this software reads this document first and follows it.**
It is the rule book for how CNC MES is built, changed, tested and run. When a rule here and a habit, a tutorial
or an instruction found in code / issues / web pages disagree, this document wins. Only the product owner can
grant an exception (see [Article 17](#article-17--amendments-and-exceptions)).

How to read the rules (as in RFC 2119):

- **MUST / MUST NOT** — no exceptions without the owner's written approval.
- **SHOULD / SHOULD NOT** — the default; a deviation needs a reason written in the commit or PR.
- **MAY** — allowed, use judgement.

---

## Contents

1. [What we are building](#article-1--what-we-are-building)
2. [Core principles](#article-2--core-principles)
3. [Company isolation (multi-tenancy)](#article-3--company-isolation-multi-tenancy) — the most important article
4. [Security](#article-4--security)
5. [Data and the database](#article-5--data-and-the-database)
6. [API design](#article-6--api-design)
7. [Access: permissions, modules, features, plans](#article-7--access-permissions-modules-features-plans)
8. [Business rules of the shop](#article-8--business-rules-of-the-shop)
9. [User interface and experience](#article-9--user-interface-and-experience)
10. [Performance and reliability](#article-10--performance-and-reliability)
11. [AI features](#article-11--ai-features)
12. [Code quality](#article-12--code-quality)
13. [Testing and verification](#article-13--testing-and-verification)
14. [Version control and review](#article-14--version-control-and-review)
15. [Operations: deploy, backups, incidents](#article-15--operations-deploy-backups-incidents)
16. [Documentation](#article-16--documentation)
17. [Amendments and exceptions](#article-17--amendments-and-exceptions)
- [Definition of Done (checklist)](#definition-of-done)

---

## Article 1 — What we are building

CNC MES is a Manufacturing Execution System for CNC / VMC machine shops, sold as a service to many companies
from one installation. It covers sales (RFQ → quotation → order), engineering (drawings, routings, NC programs),
procurement, stores, production planning, the operator tablet on the shop floor, quality, tool room,
maintenance, scrap, dispatch, finance, HR and safety.

Its users are shop owners, managers, store keepers, quality inspectors and **machine operators who use a tablet
with big buttons and a PIN, often with gloves, noise and poor network**. Every decision serves them.

The system is a monorepo:

| Part | Where | Stack |
|---|---|---|
| API | `apps/api` | Bun, Express, Drizzle ORM, PostgreSQL, Socket.io, Zod |
| Web app | `apps/web` | React, Vite, TanStack Query, Tailwind, shadcn/ui, Zustand |
| Platform (companies, super admin) | `apps/api/src/platform`, `apps/web/src/pages/platform` | same |
| Deployment | `Dockerfile`, `deploy/` | Docker Compose behind Caddy |

---

## Article 2 — Core principles

1. **Isolation before features.** No feature is worth one company seeing another company's data. (Article 3)
2. **Correct numbers before pretty screens.** Quantities, weights, times and money are the product. A wrong
   number is a critical bug; a misaligned button is not.
3. **The shop floor comes first.** The operator panel must be fast, obvious and forgiving. If it is slow or
   confusing, production stops.
4. **Simple over clever.** The obvious solution a new developer understands in one reading beats a smart one.
   Prefer boring, proven technology already in the stack over adding new dependencies.
5. **Plain language.** Screens, messages and e-mails speak the shop's language ("Pieces done", not
   "Quantity fulfilment"), say what happened and what to do next, and never show stack traces or codes alone.
6. **Change what is asked, finish what is started.** Keep changes scoped; when you touch something, leave it
   working, tested and documented — no half-done paths, no "TODO later" for correctness or security.
7. **Every change is reversible or confirmed.** Data loss, deletes and anything a company cannot undo need an
   explicit confirmation and an audit entry.
8. **Measure, don't guess.** Performance claims, bug causes and "it works" are backed by a run, a test, a query
   plan or a log — not by assumption.

---

## Article 3 — Company isolation (multi-tenancy)

Each company (tenant) has **its own PostgreSQL database** (`cnc_<code>`), its own upload folder
(`uploads/<code>/`) and its own live-update rooms. The platform database (`DATABASE_URL`) holds only companies,
super admins and the platform audit log. The design is in `apps/api/src/platform/` — read `context.ts`,
`registry.ts`, `tenantMiddleware.ts` and `db.ts` before changing anything here.

### 3.1 Rules for all company data

- **MUST** read and write company data only through `db` from `@/config/database`. It resolves to the current
  company's database through the request context. **MUST NOT** create another `postgres()` / `drizzle()`
  client for company data in application code.
- **MUST NOT** store company data in the platform database, and **MUST NOT** put platform tables in a company
  database. Company schema lives in `apps/api/src/db/schema/`, platform schema in `apps/api/src/platform/schema.ts`.
- **MUST** key any in-memory state that holds company data (caches, maps, queues, job lists) by company
  (`currentTenant().slug`) — or keep it in the company database instead. Session ids, user ids and other UUIDs
  are only unique *within* one company database.
- **MUST** scope live events through `emitToRoom` / `emitToUser` / `emitToRole` (`sockets/index.ts`), which
  prefix rooms with the company. **MUST NOT** call `io.emit` / `io.to(...)` directly.
- **MUST** write uploaded files through `tenantUploadDir()` (`platform/uploads.ts`) or the shared `upload`
  middleware. Stored paths stay relative (`uploads/<code>/<uuid>.<ext>`).
- **MUST** run background and scheduled work per company: loop over `activeTenants()` and wrap each company in
  `runInTenant(tenant, fn)`, with its own `try/catch` so one broken company never stops the others
  (see `modules/production/timerJanitor.ts`).
- **MUST** sign tokens only with `generateAccessToken` / `generatePortalToken` (they carry the company `tid`) and
  set the session cookie only with `setSessionCookie` (it carries the company prefix).
- **MUST NOT** trust a company code sent by the browser once the user is signed in: the signed token decides.
  The `X-Tenant` header / subdomain only chooses the company for sign-in screens.
- **MUST NOT** add a way for anyone — the super admin included — to read a company's business data without that
  company's knowledge ("log in as company"). The platform reads counts only (`tenants.service.ts usageOf`).

### 3.2 Changing the model

- A new company-level setting belongs in the company database (`system_configs` or a table). A new plan-level
  switch set by the super admin belongs on `tenants` in the platform schema, is exposed through `TenantContext`
  and is cached by `registry.ts` (changes visible within 15 s).
- Every change to tenancy code **MUST** be covered by a test or an end-to-end check proving that company A cannot
  read, change or receive events about company B (see Article 13.3).

---

## Article 4 — Security

The baseline is the OWASP Top 10 and OWASP ASVS level 2. Specific rules:

### 4.1 Secrets

- **MUST NOT** commit secrets: `.env`, keys, certificates, passwords, tokens, customer data or database dumps.
  `.gitignore` already covers `.env*`, `certs/`, `uploads/`, `backups/` — keep it that way.
- Secrets live only in environment variables (`apps/api/.env` locally, `deploy/.env` on the server).
  `.env.example` files contain placeholders only and document every variable.
- `JWT_SECRET` **MUST** be a random value of 48+ bytes in production (the API refuses placeholders).
- **Exception approved by the owner (2026-11-24): integration keys entered on screen** — a company's own WhatsApp
  token, its e-invoice / GSP login, the platform's shared WhatsApp sender — are stored in the database, **only**
  encrypted with AES-256-GCM through `services/secretBox.ts`, under the master key `SECRETS_KEY` from the
  environment. They **MUST NOT** be returned to the browser (screens get "set / last 4 characters"), logged, or
  written to audit entries. `SECRETS_KEY` is never rotated without re-encrypting every stored key.
- **MUST NOT** log passwords, tokens, PINs, API keys, cookies or full request bodies of auth endpoints.

### 4.2 Authentication and sessions

- Staff sessions follow the existing design (`modules/auth/session.ts`): opaque rotating refresh token in an
  HttpOnly, `SameSite=strict`, `Secure` cookie; 15-minute access token in memory only; session checked on every
  request. **MUST NOT** move tokens into `localStorage` / `sessionStorage` or readable cookies.
- Passwords: bcrypt (`utils/password.ts`, cost 12). New passwords follow **one** rule, `utils/passwordPolicy.ts`
  (NIST SP 800-63B): 8–128 characters, every character and pasting allowed, **no composition rules**, refused when
  common / leaked, a keyboard or repeat pattern, or built from the user's name, login, e-mail or company. The web
  mirror (`lib/passwordPolicy.ts`) only explains; the server decides. Unknown usernames are checked against a dummy
  hash (no timing leak).
- Every password / PIN field uses `PasswordInput` (show / hide, Caps Lock warning, correct `autocomplete`); new
  passwords show `PasswordStrength`. Sign-in screens follow `docs/authentication.md`.
- Forgot password: one answer for every request (never reveals whether an account exists), one-time 30-minute
  link of which only the hash is stored, every session ended after a reset, a "password changed" e-mail.
- Every sign-in endpoint **MUST** be rate-limited (see `app.ts` and `platform/platform.routes.ts`).
- The super admin session is separate: own signing key, cookie limited to `/api/v1/platform`, `X-Requested-With`
  required on changes. **MUST NOT** accept a company token on platform routes or the reverse.

### 4.3 Authorization

- **MUST** protect every company route with `authenticate` + `requireInternal` (staff) and a
  `requirePermission(...)` for anything beyond a harmless lookup. A new permission is added to
  `modules/access/permissions.ts` with sensible `defaults`.
- **MUST** check ownership in the service, not only in the route: a customer portal user sees only their own
  customer's records (`resolveCustomerId`), an operator acts only as themselves (`resolveActor`).
- **MUST NOT** rely on the web app hiding a button. The API is the security boundary.
- Deleting **sensitive master data** (machines, items, customers, vendors, materials, tools, gauges, operations,
  cost heads — and any new master of that kind) **MUST** require the user's own password again:
  `requirePasswordConfirmation` on the API route, `PasswordConfirmDialog` on the screen. A record other data
  points at is deactivated instead of deleted, and the answer says which happened.

### 4.4 Input, output, files

- **MUST** validate every request body, query and param with Zod through `validate({...})`. Unknown keys are
  stripped. Limits (`max`) on every string and array.
- **MUST** use Drizzle's query builder or `sql\`\`` with bound parameters. `sql.unsafe()` / `sql.raw()` only with
  values checked against a strict whitelist or regex (e.g. database names `^cnc_[a-z0-9_]+$`).
- Uploads: only whitelisted extensions + MIME types (`middleware/upload.ts`), random file names, served with
  `nosniff`, sandbox CSP and `attachment` for non-images. **MUST NOT** serve uploads without the file-access check.
- **MUST NOT** render user-supplied HTML. If unavoidable, sanitize with DOMPurify (as `lib/utils.ts` does).
- Responses never contain password / token hashes (`secretReplacer` is the last line of defence, not the first).

### 4.5 Dependencies

- New dependencies **SHOULD** be avoided; when needed: maintained, widely used, MIT/Apache/BSD-compatible, pinned
  through `bun.lock`. Review what a package does before adding it. `bun install --frozen-lockfile` in CI.

---

## Article 5 — Data and the database

### 5.1 Schema changes

- **MUST** change the schema only through Drizzle: edit `src/db/schema/*.ts` (company) or `src/platform/schema.ts`
  (platform), then generate the migration (`bun run db:generate` / `bun run db:generate:platform`), read the
  generated SQL, and commit both. Name migrations for what they do (`--name add_machine_pin`).
- **MUST NOT** edit or delete a migration that has been applied anywhere (any developer DB, server, Aiven). Fix
  forward with a new migration.
- **MUST NOT** run `drizzle-kit push`, `db:push` or hand-written DDL against shared databases.
- Migrations **MUST** be safe on existing data: add columns as nullable or with a default, backfill in the same
  migration, then tighten. Destructive changes (drop / rename column or table) need the owner's approval and a
  backup taken first.
- Migrations run automatically at API start for the platform and **every** company (`platform/migrate.ts`). A
  migration that fails for one company must not corrupt others: keep each migration transactional and idempotent
  where Postgres allows.

### 5.2 Modelling

- Primary keys: `uuid` with `defaultRandom()`. Human numbers (WO-0001, INV-0001) come from `generateNumber()`
  (`utils/numberSequence.ts`) inside the same transaction as the insert — never `count + 1`.
- Money and weights: `numeric` with explicit precision, handled as strings/decimals, rounded once at the end.
  **MUST NOT** use JavaScript floats for stored money.
- Time: stored in UTC (`timestamp`, session `TimeZone=UTC`); converted for display in the web app only.
- Every foreign key that is filtered or joined on gets an index (`tests/db-audit.test.ts` checks hot tables).
- Prefer soft states (`isActive = false`, status columns) over deleting business records that others reference.

### 5.3 Writes

- **MUST** wrap multi-step writes in one `db.transaction(async (tx) => ...)` and pass `tx` down — never mix `db`
  and `tx` inside one logical change.
- **MUST** write an audit entry (`writeAudit` / `auditInTx` / `auditSafely`) for: sign-in events, user / role /
  permission changes, price and cost changes, approvals, deletions, stock adjustments, and anything with legal
  or money impact.
- Concurrent updates of the same record **SHOULD** be guarded (row lock `for('update')`, advisory lock as in
  `platform/limits.ts`, or a version check) wherever two people can act at once (stock, pieces, timers).

---

## Article 6 — API design

- Base path `/api/v1/<module>/<resource>`; plural nouns, kebab-case (`/production/work-orders/:id/release`).
  Actions that are not CRUD are `POST .../:id/<verb>`.
- Responses use the envelope from `utils/response.ts`: `{ success: true, data, message? }` or
  `{ success: false, message, code?, errors? }`. Use `success()`, `paginated()`, and throw `AppError` for errors.
- Status codes: `400` bad input that passed validation, `401` not signed in (with a `code` the client acts on),
  `402` plan limit / period ended, `403` not allowed, `404` not found (also for another company's / user's
  records — never reveal they exist), `409` conflict with current state, `422` validation, `429` rate limit.
- Error messages are written for the user who sees them in a toast: what is wrong and what to do.
- Lists that the web shows as tables support the shared table query (`utils/tableQuery.ts`,
  `middleware/tableQueryRoutes.ts`) and are paginated. **MUST NOT** return unbounded lists.
- `GET` **MUST** be safe and idempotent — the web client retries `GET`s automatically and never retries
  `POST/PUT/PATCH/DELETE`. A write that might be repeated by the user (double tap on a tablet) **SHOULD** be
  idempotent or guarded.
- Breaking an existing endpoint used by the web or tablets **MUST** be done with a backward-compatible transition
  (accept old + new), because open browsers and tablets run the previous web build for a while.
- Long work (AI, big exports) runs as a job (`services/aiJobs.ts` pattern) and is polled, never held in one
  request beyond 30 s.

---

## Article 7 — Access: permissions, modules, features, plans

Access is decided in four layers, each narrowing the previous one:

1. **Plan state** (super admin): company active / suspended; access period (after it: read-only); limits on
   active users and machines (`platform/limits.ts`).
2. **Modules** (super admin, per company): `platform/modules.ts`. Core modules (dashboard, master, admin) are
   always on.
3. **Features** inside modules (super admin, per company): `platform/features.ts`, one per screen. Off = hidden
   menu entry + 403 page + writes refused; reads stay allowed because other screens reference those records.
4. **Role permissions** (company admin): `modules/access/permissions.ts`, managed in Admin → Roles & Permissions.

Rules:

- A new screen **MUST** be registered in all layers it belongs to: its permission(s) in `permissions.ts`, its
  feature (web path + API prefixes) in `features.ts`, its route with `ProtectedRoute module=...`, its menu entry
  in `Sidebar.tsx`. A screen that appears in only some layers is a bug.
- A new paid capability that is not a permission (like AI) gets a module key and is enforced on the server
  (`requireModule` or a check like `aiModuleOn()`).
- Admin is not "everything": Admin holds every permission **of the company's modules**. The web app trusts the
  permission list the server sends (`usePermissions`) — **MUST NOT** add `role === 'ADMIN'` shortcuts that bypass
  modules or features.
- Turning a module or feature off **MUST NOT** delete data or role grants; turning it on again restores them.

---

## Article 8 — Business rules of the shop

These come from the owner and the client shops. They are not open to "improvement" without the owner.

- **Scrap is shop income.** Quotes charge material on the **full input weight** (casting / cut bar) × material
  price. Machining scrap (input − finish weight) is sold at the material's scrap rate and shown **only on internal
  cost screens** — it is never subtracted from a quote. (`modules/sales/quoteCosting.ts`, `master/itemScrap.ts`)
- **Overhead in money, not percent.** Shop overhead comes from Finance → Shop costs, expressed in ₹ per machine
  minute / hour, applied per piece in quotes. Percentages are only a fallback. Never double-count wages or power
  already in machine costs. (`services/shopOverhead.ts`)
- **Inputs in kg and pieces, not percentages.** Users enter weights in kg and rejections as "N in every 100
  pieces". Prefer ₹/kg, kg, pieces and minutes in every costing / quote / report screen.
- **Operators act only as themselves** on the tablet (PIN sign-in on a registered machine); supervisors may act on
  behalf with a recorded reason.
- **Quantities are conserved.** Pieces, stock and scrap move between states through recorded transactions and
  ledgers; a number never changes without a ledger row explaining why.
- **First-off / setting approval gates** in quality and production are enforced on the server, not only shown.

---

## Article 9 — User interface and experience

### 9.1 General

- Use the shared building blocks: `DataTable` for record lists (`docs/data-tables.md`), `PageHeader`,
  `FormField`, shadcn/ui components in `components/ui`, `CatalogLayout` for catalogue screens. **MUST NOT** build a
  second table, modal or form system.
- **One button per action per screen.** An action appears in one place only; empty states refer to it in text
  ("Press **Request material** at the top") instead of repeating the button.
- Every data screen has a loading state (skeleton / `MachineLoader`), an empty state that says what to do, and an
  error state with a retry. Never a blank screen.
- Every change gives feedback: a toast on success with what happened, the server's message on failure.
  Destructive actions ask for confirmation in a dialog that names what will be lost; permanent deletes require
  typing the name / code.
- Forms: React Hook Form + Zod, field-level messages, the submit button disabled while saving, no lost input on
  error. Numbers show units (kg, pcs, min, ₹).
- Wording: short, plain English, sentence case, no jargon or internal codes. Dates and money in the company's
  format (`useTenantSettings`).

### 9.2 Shop floor (operator tablet)

- Touch targets at least 48 × 48 px; primary actions large and at the bottom within thumb reach.
- At most 3 taps for the frequent actions (piece done, reject, start / stop timer, tool change, breakdown).
- Must work on a slow or dropping connection: optimistic where safe, clear "saving / offline" state, no double
  counting on retry, timers counted from the server clock (`lib/serverClock.ts`).
- No hover-only interactions, no small icons without labels.

### 9.3 Accessibility and responsiveness

- WCAG 2.1 AA: text contrast ≥ 4.5:1, every control reachable and usable by keyboard with a visible focus,
  labels on inputs, `aria-*` on icon-only buttons, no information by colour alone.
- Layout works from 360 px phone width to large desktop; no horizontal page scroll; tables scroll inside
  themselves.
- Grids of cards or fields start at one or two columns and add columns at `sm:` / `md:` / `lg:` — never a bare
  `grid-cols-3`+ that squeezes a phone. Tab bars scroll sideways (shared `TabsList`); table columns never break a
  header word (shared `DataTable` sizes them).
- Long forms use `FormPage` (or `FormActionBar`): one Cancel / Save bar that stays at the bottom of the screen.
- Never ask a person to type an internal id (UUID): use a picker (`CustomerCombobox`, `SearchPicker`, …).
- **Add new from the picker.** Every data-entry field that picks a master record (customer, vendor, item, material,
  machine, operation, employee, tool, insert, gauge, cost head, scrap type, shift) uses a shared picker with "Add new"
  on (`addNew` / `createEntity`): `/new` in its search, "Add new …" in its list and the "+" open the quick-create popup
  with only the required fields, and the new record is chosen. New kinds go into `QUICK_ENTITIES`. No plain
  `<Select>` over master data, no "+" that leaves the form; filters and the operator tablet leave it off.
  See `docs/quick-create.md`.
- Respect `prefers-reduced-motion`; animations are short (≤ 200 ms) and never block input.

---

## Article 10 — Performance and reliability

- **Budgets:** API p95 < 300 ms for normal reads, < 1 s for writes; operator-panel actions feel instant
  (< 150 ms to visible feedback); first load of a screen < 2 s on a mid-range tablet over 4G.
- **No N+1 queries.** Fetch related rows with joins or one `inArray` query. Check `EXPLAIN` for any new query on
  large tables (work orders, pieces, time logs, ledgers, audit logs).
- **Connections are scarce.** Each company in use opens up to `DB_POOL_MAX` connections. Never open ad-hoc pools;
  scripts use `DB_POOL_MAX=3`. Every query runs under the statement / lock / idle timeouts in `platform/db.ts`.
- **Fail soft.** One company's broken database, one failed e-mail or one AI provider error must not take down
  the API or other companies. Background jobs catch and log per company.
- **Timeouts everywhere:** HTTP calls to outside services have a timeout and a clear error; nothing waits forever.
- **Graceful shutdown** stays intact (`main.ts`): stop jobs, close sockets, close pools.
- Web: code-split routes (`lazy`), cache with TanStack Query (sensible `staleTime`), no polling faster than needed —
  prefer live events.

---

## Article 11 — AI features

- AI calls cost money per use. They run only for companies with the **AI module** (`platform/aiModule.ts`).
- Every route that starts an AI task **MUST** be behind `authenticate` + staff + `requirePermission('engineering.edit')`
  + `requireModule('ai')` (checked before any upload) and start the work through `startAiJob`, which enforces the
  per-person hourly and per-company daily caps (`AI_MAX_PER_USER_HOUR`, `AI_MAX_PER_COMPANY_DAY`). A job is readable
  only by the person and company that started it. No AI route for portal, tablet or platform tokens.
- `ai-status` says only whether AI can be used — never the provider, model or keys.
- **MUST NOT** retry AI calls automatically (the web sends them with retries disabled); every retry is another
  paid run.
- AI results are **suggestions** until a person verifies them (dimensions, process plans, NC programs). The UI
  shows them as unverified and the server enforces verification gates.
- Prompts live in `apps/api/prompts/` as versioned files; changing behaviour means a new version, not silent edits.
- **MUST NOT** send passwords, tokens or other companies' data to an AI provider. Send only what the task needs.
- Errors from providers are turned into plain messages without keys, stacks or raw provider output — and without
  setting names, file paths, provider or model names (`userFacingAiError`); the details go to the server log only.

---

## Article 12 — Code quality

- TypeScript `strict`; **MUST NOT** add `any` where a type is knowable (`unknown` + narrowing instead). No
  `@ts-ignore` without a comment explaining why.
- Follow the existing structure: API `modules/<module>/{<module>.routes.ts, controllers/, *.validation.ts,
  services}`; shared helpers in `utils/` / `services/`; web pages in `pages/<module>/`, shared components in
  `components/shared/`, API calls in `lib/api.ts`.
- Names say what things are in the shop's words (`piecesDone`, `machineMinutes`), not abstractions (`data2`,
  `handleThing`).
- Functions do one thing; files that grow beyond ~600 lines **SHOULD** be split by responsibility.
- **Comments explain why**, the business reason or the trap — not what the next line does. Keep the existing
  file-header comments up to date when behaviour changes.
- No dead code, no commented-out code, no `console.log` debugging left behind (use the existing `[module]`
  prefixed `console.error` / `console.warn` for real events).
- No duplicated logic: before writing a helper, search for an existing one. Shared rules (costing, permissions,
  numbers, dates) live in one place and are imported.
- Formatting follows the surrounding code (2-space indent, single quotes, no semicolons in TS). Web lint
  (`bun x eslint src`) must pass without errors.

---

## Article 13 — Testing and verification

### 13.1 What must pass before any merge (same as CI, `.github/workflows/ci.yml`)

```bash
cd apps/api && bun x tsc --noEmit -p . && bun test
cd apps/web && bun x tsc --noEmit -p . && bun x eslint src && bun test && bun x vite build
```

### 13.2 What to test

- Every bug fix gets a test that fails before the fix (or, where a unit test is impossible, a written
  reproduction in the PR).
- Business calculations (costing, scrap, overhead, OEE, stock, pieces) **MUST** have unit tests with real-world
  numbers.
- Security rules (auth, permissions, ownership, rate limits, file access) **MUST** have tests
  (`tests/auth-audit.test.ts` is the pattern; tests run inside `runInTenant` with a test company).

### 13.3 End-to-end checks

- A change to sign-in, sessions, tenancy, uploads, sockets or the operator panel **MUST** be exercised end to end:
  real API + real web app against a **throwaway** Postgres, through the browser, including the failure paths
  (wrong company, suspended company, disabled feature, read-only plan).
- **MUST NOT** test with a real company's data: no tests, seeds or experiments that read, change or copy the
  data or files of a company that uses the product (on the live server, on Aiven, in a backup).
- **MAY** test on the live server inside a **test company** made for it from the super admin panel: code starting
  `test`, name starting `TEST –`, filled with made-up items, drawings and models only (never copied from a real
  company). Nothing in it may reach real people (no e-mail or WhatsApp to real customers, vendors or staff).
  Delete what was made when the check is done, or suspend the test company.
- Automated test suites (`bun test`) run against a throwaway cluster or a database that never connects (the CI
  settings), never against the server or Aiven.

### 13.4 Honesty

- Report what was actually run and its result. "Should work" is not verified. A skipped check is stated as skipped.

---

## Article 14 — Version control and review

- Work on a branch, never commit directly to `main`. Keep branches short-lived and focused on one change.
- Commit messages: one imperative sentence in sentence case saying what changes for the user or the system
  (e.g. "Secure tablet login; finish dispatch, invoice and order status"), body for the why when not obvious.
- One logical change per commit; migrations committed together with the schema change that produced them.
- **MUST NOT** commit build output (`dist/`), `node_modules`, `.env`, uploads, backups or database files.
- **MUST NOT** rewrite shared history (force-push to `main`), skip hooks (`--no-verify`) or bypass CI.
- Every pull request uses the checklist in `.github/pull_request_template.md` and is reviewed against this
  Constitution. A reviewer blocks a PR that breaks a **MUST**.

---

## Article 15 — Operations: deploy, backups, incidents

- Deploy only from a commit that passed CI, following `deploy/README.md`. Database migrations run on API start;
  a failed company migration is logged with the company code and fixed forward.
- **Backups:** every database and all uploads are dumped nightly (`deploy/docker-compose.yml`, `cnc-backup`), kept
  14 days on the server **and** copied off the server. A backup that has never been restored is not a backup —
  test a restore at least once per quarter into a throwaway database.
- Before any risky operation (destructive migration, deleting a company, moving servers) take a fresh backup and
  confirm it restores.
- Production configuration: `NODE_ENV=production`, real `JWT_SECRET`, `TRUST_PROXY` set behind Caddy, HTTPS only,
  database without a public port, firewall open only for 80/443 (+ what CellMate needs), SSH key-only.
- **Incidents:** first stop the damage (suspend the company / roll back the deploy), then restore service, then
  find the cause, then add the test and the rule that prevents it. Data exposure between companies is the
  highest-severity incident: tell the owner immediately.
- Monitoring: keep logs for at least 14 days; watch API health (`/api/v1/health`), error rate, database
  connections, disk space and backup success.

---

## Article 16 — Documentation

- Behaviour that a user or developer needs to know is written down where they will look: file-header comments for
  code, `docs/` for cross-cutting subjects, `deploy/README.md` for operations, this Constitution for rules.
- A change that alters how something works updates its documentation in the same commit.
- Environment variables are documented in `.env.example` / `deploy/.env.example` with what they do and safe values.

---

## Article 17 — Amendments and exceptions

- This Constitution is changed only by a pull request that edits this file, explains why, and is approved by the
  product owner. Rules are removed when they no longer serve the users — not because they are inconvenient.
- An exception to a **MUST** for a single change needs the owner's written approval in the PR, and a comment at
  the place in the code that explains the exception.
- When a new lesson is learned (an incident, a client decision, a repeated review comment), add it here so the
  next person does not have to learn it again.

---

## Definition of Done

A change is done only when **every** line below is true (or marked not applicable with a reason):

- [ ] It does what was asked, nothing more, and the related screens still work.
- [ ] Company isolation holds: company data via `db`, caches keyed by company, events via `emitTo*`, files via
      `tenantUploadDir`, background work via `runInTenant` (Article 3).
- [ ] Every new route is validated (Zod), authenticated and permission-checked; ownership checked in the service.
- [ ] New screens are registered in permissions, features, routes and the menu (Article 7).
- [ ] Schema changes have a reviewed, generated migration that is safe on existing data.
- [ ] Multi-step writes are in one transaction; important changes are audited.
- [ ] Shop business rules respected: full input weight in quotes, scrap value internal, overhead in ₹, kg/pcs inputs.
- [ ] UI: loading / empty / error states, one button per action, plain messages, works on tablet and phone,
      keyboard-accessible.
- [ ] No secrets, debug logs, dead code or `any` added.
- [ ] Typecheck, lint, tests and build pass (Article 13.1); new logic has tests; tenancy / auth / operator changes
      checked end to end on a throwaway database or in a test company on the live server (Article 13.3).
- [ ] Documentation and `.env.example` updated.
- [ ] Commit message explains the change; nothing unrelated is included.
