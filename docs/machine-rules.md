# Machine connection rules

Machines report what they are doing — running, stopped, in alarm, switched off — and their part counter, through the
**SpindleIQ Connector** on a shop PC (`apps/connector`, see its README: Fanuc FOCAS, MTConnect, simulator). Every
report is stored as a reading (`machine_signals`) and as running / idle / alarm / off periods (`machine_state_logs`).
With the module switched on, CNC MES uses the periods to:

1. put the machine's **real running time** (spindle-on minutes) into OEE instead of "planned − logged downtime";
2. record **downtime "Reason not given"** when a machine stands still and nobody said why, and **ask the operator**
   on the tablet at that machine;
3. **compare the part counter** of the machine with the pieces recorded on the tablet;
4. raise a **breakdown ticket** when an alarm lasts too long.

It is a module (**Machine connection**, key `machine_connect`) that the super admin switches on per company; it is off
for new companies. Without it the connector still reports (live state on the machine page) but none of the rules
below run, their screens do not appear and their `/machine-connect` routes answer 403.

## Setting up a machine

1. Super admin → Company → Modules: switch on **Machine connection**.
2. Admin → Settings → **Machine connection**: the limits (defaults in brackets):
   - *Ask for a reason after* (5 min) — a stop longer than this with no reason gets downtime "Reason not given";
   - *Raise a breakdown ticket after* (10 min) — an alarm longer than this raises a ticket;
   - *Show "Not reporting" after* (5 min) — no report for this long and the machine shows "Not reporting".
3. Master data → Machines → the machine → **Machine connection** → **Make connector key** (shown once; only its
   hash is stored), and set up the SpindleIQ Connector with it (`apps/connector/README.md`).

## What the connector sends

The SpindleIQ Connector sends `POST /api/v1/connector/report` with `Authorization: Bearer mc_…` (the machine's key) and
readings `{ at, state: RUNNING | IDLE | STOPPED | ALARM | OFFLINE, program, partCount, spindleRpm, alarm, … }`, oldest
first (`apps/api/src/modules/machineConnect`). For the rules a reading becomes a state report (`fromReading` in
`modules/machineState/rules.ts`): STOPPED counts as idle, OFFLINE as off, the spindle is on while it turns, and a
leading alarm number ("EX1001 Spindle overload") is split off as the alarm code.

To try it without a machine, run the connector with `source: "simulator"` (see its README).

## How it works

- `machine_state_logs` holds one row per change of state; the open row (`ended_at` null) is the state now. A heartbeat
  only updates the counter ("last heard" is `machine_connections.last_seen_at`). The machine row is locked while a report is stored, so two
  reports never open two rows.
- Every minute `modules/machineState/sweep.ts` goes through every company (`activeTenants()` + `runInTenant()`):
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

The pure rules are in `modules/machineState/rules.ts` and `reports/oeeFactors.ts`, tested in
`tests/machineState.test.ts`.
