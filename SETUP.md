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

### 4. Run database migrations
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

## Default Login Credentials
| Role | Email | Password |
|------|-------|----------|
| Admin | admin@cnc.local | Admin@123 |
| Manager | manager@cnc.local | Manager@123 |
| Operator | operator1@cnc.local | Op@123 |
| Quality | quality@cnc.local | Quality@123 |
| Store Keeper | store@cnc.local | Store@123 |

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
