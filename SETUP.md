# CNC MES System — Setup Guide

## Prerequisites
- Bun >= 1.0.0 (https://bun.sh)
- PostgreSQL 14+ running locally
- Node.js 18+ (optional, Bun handles most things)

## Quick Start

### 1. Install dependencies
```
bun install
```

### 2. Configure environment
```
cp .env.example apps/api/.env
# Edit apps/api/.env with your database credentials
```
Also create apps/web/.env:
```
VITE_API_URL=http://localhost:4000/api/v1
```

### 3. Create database
```sql
CREATE DATABASE cnc_mes;
```

### 4. One-command setup (recommended)
```
bun run setup
```
Checks the DB login, creates the database if missing, applies all migrations (works for DBs created with
`db:push` too), seeds demo data on an empty DB and verifies the Claude key. Safe to re-run.
Steps 4b–5 below are the manual equivalent.

### 4b. Run database migrations
```
bun db:push
```

### 5. Seed sample data
```
bun run --filter @cnc-mes/api db:seed
```

### 6. Start development servers
```
bun run dev     # API (4000) + Web (3000) together, logs prefixed [api] / [web]
# or on Windows: ./start.ps1   (also frees ports 3000/4000 from stale bun/node processes)

bun run dev:api # API only
bun run dev:web # Web only
```
Ctrl+C stops both.

## Default Login
The seed creates **one Admin**. Its username is `ADI` + 6 random digits (printed at the end of `bun run db:seed` /
`bun run setup`), and the password is `Admin@123`. The Admin must choose a new password at first login.

Everyone else is added in **HR → Employees**:
- HR picks the role and types an initial password.
- The employee ID is generated from the role (e.g. `OPI323232` for an operator) and is also the login username.
- The employee must change the password at first login.
- Forgot password: HR → Employee → **Set New Password** (again an initial password).

## User Roles & Access
- **Admin**: Full access to all modules
- **Manager**: Everything except user management
- **Operator**: Shopfloor tablet UI only (scan → start → log pieces → complete)
- **Quality**: Quality module + inspection approvals
- **Store Keeper**: Stores + Procurement
- **Finance**: Finance + Dispatch invoices
- **HR**: HR module
- **Safety**: Safety module
- **Customer**: Read-only portal (order tracking)

## Module URLs
- Dashboard: http://localhost:3000/dashboard
- Owner Dashboard: http://localhost:3000/dashboard/owner
- Shopfloor (Operator Tablet): http://localhost:3000/shopfloor
- Customer Portal: http://localhost:3000/portal

## Architecture
```
cnc-mes/
├── apps/
│   ├── api/          # Express backend (Bun runtime) — port 4000
│   └── web/          # React frontend (Vite) — port 3000
└── package.json      # Bun workspace root
```

## Notes
- After first `bun db:push`, the `lot_pieces` table is created automatically.
  Material lots auto-generate individual piece IDs (e.g. `LOT-26-00001-001`) when
  material is first issued to a job card. Operators see per-piece OK/REJECTED status
  live in the Job Execution screen.

## Key Features
- QR code scanning on operator tablets for zero-typing data capture
- Real-time machine status via Socket.io
- Auto-creates maintenance tickets when operators report breakdowns
- Tracks tool life and alerts before tool failure
- Costing: quote → actual cost comparison per order
- Traceability: finished part → material lot → vendor GRN
- Offline queuing on operator tablets (jobs queue locally, sync on reconnect)
- Customer portal: read-only order tracking

## AI engineering flow (Claude)
Add your Anthropic API key to `apps/api/.env` (never commit it or paste it in chat):
```
ANTHROPIC_API_KEY=sk-ant-...
```
Restart the API. Then, per item:
1. **Items → New Item → Start from the drawing**: upload the PDF/image; AI reads the title block and
   every dimension and prefills the item. Saving creates the item, the drawing revision and the dimension sheet.
2. **Item → Drawing & Dimensions**: review / correct dimensions (click a cell to edit, ★ marks critical).
3. **Plan Process with AI**: review the proposed operations, machines, times, cutting data and work
   instructions; confirm to create the routing with every dimension linked to its operation.
4. **Routing → NC Program** on each operation: choose machine + controller, generate, review, save as a
   versioned NC program (or download). Always prove out AI programs before production.

Database: run `bun run setup` (or `bun db:migrate`) after pulling. Migration `0002_drawings_items_ai_flow` is one idempotent
step that brings any earlier database (dev-karan or harshbutani migrations, or `db:push`) to the current schema:
drawings per item (Unassigned / primary), numeric routing revisions linked to the drawing revision, and the
drawing extraction tables / columns.
