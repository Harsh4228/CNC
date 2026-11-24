# Machine connection

Machines report what they are doing — running, stopped, in alarm, switched off — and their part counter, through a
small program next to them (the **connector**). CNC MES uses that to:

1. put the machine's **real running time** (spindle-on minutes) into OEE instead of "planned − logged downtime";
2. record **downtime "Reason not given"** when a machine stands still and nobody said why, and **ask the operator**
   on the tablet at that machine;
3. **compare the part counter** of the machine with the pieces recorded on the tablet;
4. raise a **breakdown ticket** when an alarm lasts too long.

It is a module (**Machine connection**, key `machine_connect`) that the super admin switches on per company; it is off
for new companies. Without it none of the screens below appear and `/machine-connect` answers 403.

## Setting up a machine

1. Super admin → Company → Modules: switch on **Machine connection**.
2. Admin → Settings → **Machine connection**: the limits (defaults in brackets):
   - *Ask for a reason after* (5 min) — a stop longer than this with no reason gets downtime "Reason not given";
   - *Raise a breakdown ticket after* (10 min) — an alarm longer than this raises a ticket;
   - *Show "Not reporting" after* (5 min) — no report for this long and the machine shows "Not reporting".
3. Master data → Machines → the machine → **Machine connection** tab → **Create key**. The key is shown once; only
   its SHA-256 is stored. **New key** replaces it (the old one stops at once), **Remove key** disconnects the machine.
4. Put the company code, the machine code and the key in the connector next to the machine.

## What the connector sends

```
POST /api/v1/machine-connect/signals
X-Tenant: <company code>
X-Machine-Code: <machine code, e.g. VMC-001>
X-Connector-Key: <the key>
Content-Type: application/json

{ "state": "RUNNING" | "IDLE" | "ALARM" | "OFF",
  "spindleOn": true,              // optional, default false
  "partCount": 1042,              // optional: the controller's part counter
  "alarmCode": "EX1001",          // optional, ALARM only
  "alarmText": "Spindle overload",
  "at": "2026-11-24T10:42:05Z" }  // optional: when it changed (buffered reports); default now
```

- Send on **every change** and as a **heartbeat** every 30–60 s while nothing changes (the heartbeat keeps "last heard"
  fresh and updates the part counter).
- After a network drop, send what was buffered, oldest first, with `at` set — or in one go to
  `POST /machine-connect/signals/batch` with `{ "signals": [ … ] }` (up to 500).
- A report older than the state already recorded is ignored; one more than 2 minutes in the future is refused
  (fix the connector's clock).
- Wrong code or key: `401` with the same message for both. Wrong keys are limited (20 per 15 minutes per address and
  company), reports to 600 per minute per address and company.

How a connector reads the controller depends on the control: Fanuc FOCAS, MTConnect, OPC UA (Siemens, Heidenhain),
Haas Ethernet Q-codes, or a sensor box on the stack light / spindle load for older machines. Anything that can make an
HTTP request can be a connector.

### Trying it without a machine

`apps/api/scripts/machine-simulator.ts` plays a connector:

```bash
cd apps/api
bun run scripts/machine-simulator.ts --tenant opi --machine VMC-001 --key mc_… --scenario cycle   # makes pieces
bun run scripts/machine-simulator.ts --tenant opi --machine VMC-001 --key mc_… --scenario stop    # stands still
bun run scripts/machine-simulator.ts --tenant opi --machine VMC-001 --key mc_… --scenario alarm   # alarm → ticket
bun run scripts/machine-simulator.ts --tenant opi --machine VMC-001 --key mc_… --scenario once --state IDLE
```

Ctrl+C reports OFF and stops.

## How it works

- `machine_state_logs` holds one row per change of state; the open row (`ended_at` null) is the state now. A heartbeat
  only updates the counter and `machines.last_signal_at`. The machine row is locked while a report is stored, so two
  reports never open two rows.
- Every minute `signalSweep.ts` goes through every company (`activeTenants()` + `runInTenant()`):
  - a machine **stopped** (IDLE / ALARM) longer than the limit, with **no open downtime** (an operator who paused the
    task already gave a reason), gets a downtime row with reason `NOT_GIVEN` on the job and operator running there; the
    tablet signed in at that machine shows **"The machine stopped — why?"** with the company's stop reasons. When the
    machine runs again the downtime ends at that moment; the reason can still be given afterwards.
  - a machine in **ALARM** longer than its limit gets a **breakdown ticket** (HIGH) with the alarm code and text, the
    machine is marked BREAKDOWN and maintenance is notified. One open breakdown ticket per machine: a second alarm
    while one is open adds nothing.
- The operator's answer (`POST /machine-connect/stops/:id/reason`) replaces `NOT_GIVEN`; an operator can only answer a
  stop on a machine they work on. *Breakdown* raises a ticket unless the alarm already raised one.
- **OEE** (`reports/oee.ts`, `reports/oeeFactors.ts`): on a machine-day the machine reported, run time = spindle-on
  minutes (running minutes if the controller sends no spindle flag), never more than the planned time; those rows show
  "measured". Other days are unchanged.
- **Part count check** (machine page): the counter's increase in the window (a reset to 0 starts counting again) against
  the pieces finished OK or rejected on that machine in the tablet. One piece difference is a match.

The pure rules are in `modules/machineConnect/machineSignals.ts` and `reports/oeeFactors.ts`, tested in
`tests/machineConnection.test.ts`.
