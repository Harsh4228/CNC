# Production: Work Order → Operations → Lots → Tasks → Pieces

Design spec for work orders and job cards (production only). QR codes are **not** used and must not appear in
new UI. This document is the contract between the backend and the screens.

## 1. Concepts

| Concept | Table | Meaning |
|---|---|---|
| Work Order (WO) | `work_orders` | What and how many: item, qty, due date, optional Sales Order line |
| Operation | `job_cards` (one per routing step) | How: routing step of this WO (machine **type**, standards). Holds the **totals** of its tasks. Machine / operator on the job card are no longer used for task-based WOs |
| Lot | `production_lots` | A batch of the WO qty that travels together (one bin, one heat no.). **Default: 1 lot = whole WO**, created on release |
| Task | `lot_tasks` (new) | **The real work:** a set of pieces of one lot at one operation, on **one machine**, by **one operator** (operator may change; time logs show who). What the operator works on |
| Piece | `production_pieces` | One serial (e.g. `PL-26-00007-009`) inside a lot |
| Piece at an operation | `piece_operations` (+ `task_id`) | The piece's state at one operation; belongs to exactly one task of that operation |

Example: WO 100 pcs → Lot A (100 pcs). Op 10 has Task 10-1 (100 pcs). The planner splits it: Task 10-1 = 40 pcs on
L-01 (Ramesh), Task 10-2 = 60 pcs on L-03 (Suresh). Op 20 Task 20-1 holds all 100 pcs; a piece becomes **ready**
there as soon as it is OK at op 10, whichever task made it.

## 2. Data model changes (migration via `bun run db:generate`)

New enum `lot_task_status`: `OPEN` (no machine yet), `ASSIGNED`, `IN_PROGRESS`, `PAUSED`, `DONE`, `CANCELLED`.
New enum `first_off_status`: `NOT_REQUIRED`, `PENDING` (not requested), `REQUESTED`, `APPROVED`, `REJECTED`, `OVERRIDDEN`, `REUSED`.
Extend `piece_op_status` with `QUEUED` (in a task, not started) and `AT_VENDOR` (outsourced, sent).

`lot_tasks`
- `id`, `task_no` (unique, `T-YY-NNNNN` via generateNumber('LOT_TASK')), `wo_id`, `job_card_id` (operation, cascade),
  `lot_id` (cascade), `sequence` (copied from the operation), `machine_id` (null), `operator_id` (null),
  `queue_rank` (integer, order in the machine queue; lower first), `status`, `planned_qty` (pieces in the task),
  `qty_ok`, `qty_rejected`, `qty_rework` (maintained counters), `assigned_by`, `assigned_at`,
  `first_off_status`, `first_off_piece_id`, `first_off_requested_at`, `first_off_by` (user), `first_off_at`,
  `first_off_note`, `first_off_reused_from` (task id),
  `started_at`, `completed_at`,
  external: `is_external`, `vendor_id`, `challan_no`, `sent_at`, `sent_qty`, `expected_return`, `received_at`,
  `notes`, `created_at`, `updated_at`.
- `piece_operations.task_id` (FK `lot_tasks`, set null) — the piece's task at that operation.
- `job_time_logs.task_id` (FK, set null) — time is booked to a task.
- `work_orders.so_item_id` (FK `so_items`, set null) — WO created from a Sales Order line.

## 3. Lifecycle and rules

**Release WO** (`POST /production/work-orders/:id/release`, one transaction, row lock on the WO)
1. Checks: status PLANNED, item RELEASED, active approved routing with ≥ 1 step.
2. Creates the operations (job cards) as today, `plannedQty = wo.qty`.
3. Creates **1 lot** (qty = WO qty) with its pieces, and for **each operation 1 task** containing all pieces
   (`piece_operations` rows with status `QUEUED`, `task_id` set). External steps → task with `is_external`, vendor from routing.
4. First-off: `PENDING` for in-house machining steps; `NOT_REQUIRED` for external steps and steps whose operation
   type is INSPECTION / QUALITY_CHECK / DEBURRING / ASSEMBLY (no machine setup).
5. WO status → RELEASED.

**Piece readiness at a task** — a piece is:
- `READY` if it is `QUEUED`/`REWORK` here and (this is the first operation, or it is `OK` at the previous operation)
  and the piece itself is not REJECTED/SCRAPPED;
- `WAITING` if it is `QUEUED` here but not yet OK at the previous operation;
- `IN_PROCESS`, `OK`, `REJECTED`, `REWORK`, `AT_VENDOR` = its state here.
Previous operation = the operation with the next lower `sequence` (in-house **or** external).

**Task actions** (all in a transaction with `SELECT … FOR UPDATE` on the task; reject when the WO is ON_HOLD/CANCELLED/CLOSED):
- `assign` (planner): machine (must have the operation's machine type when the routing step has one), operator
  (optional), `queue_rank`. Status OPEN → ASSIGNED.
- `take` (operator): an OPEN or unassigned task of a matching machine type → assigned to the operator and the
  chosen machine.
- `start`: needs a machine; ASSIGNED/PAUSED → IN_PROGRESS; sets `started_at`; machine RUNNING.
- `pause` (reason, as today's downtime reasons; BREAKDOWN raises a maintenance ticket), `resume`.
- `split`: move selected **not started** pieces (`QUEUED`/`READY`/`WAITING`) to a **new task** of the same
  operation (optionally with machine/operator). Used for "40 on L-01, 60 on L-03".
- `move-pieces`: move not-started pieces to another existing task of the same operation.
- `merge`: move all not-started pieces of task B into task A, cancel B if empty.
- `pieces/start`: pieces (ids) → `IN_PROCESS` at this operation (only READY pieces). Optional — `complete` also accepts READY pieces directly.
- `pieces/complete`: `{ pieceIds, result: OK | REJECTED | REWORK, reason? }` — bulk. Only READY / IN_PROCESS /
  REWORK pieces of this task.
  - Needs first-off `APPROVED`, `OVERRIDDEN`, `REUSED` or `NOT_REQUIRED` for result OK (REJECTED/REWORK always allowed).
  - OK → piece op OK; if this is the **last** operation → piece status OK.
  - REJECTED → piece REJECTED everywhere (its later QUEUED piece ops become CANCELLED/ignored); NCR created (reuse
    the existing reject → NCR logic); tool life as today.
  - REWORK → stays at this operation as REWORK (can be completed again).
  - Updates counters on the task, the operation (`good_qty` = OK here, `reject_qty` = rejected here) and the WO.
- `complete` (finish task): allowed when no piece of the task is IN_PROCESS; pieces still QUEUED can be moved to
  another task first; if any remain, the response says how many (UI asks to split or keep open). DONE sets `completed_at`.
- Time: `activity` start/stop as today (SETUP, FIRST_PIECE, LOADING, CYCLE, UNLOADING, INSPECTION, DEBURRING,
  TOOL_CHANGE, WAITING, OTHER) but with `taskId`; per-piece activities may carry `pieceId`.

**First-off** (per setup)
- Operator: `first-off/request` with the piece id (status REQUESTED; the piece is IN_PROCESS).
- QC (quality.edit or production.edit): `first-off/decide` `{ approved, note }` → APPROVED / REJECTED
  (REJECTED: operator corrects and requests again). Writes a `first_piece_approvals` row.
- Supervisor/admin (production.edit): `first-off/override` `{ reason }` → OVERRIDDEN (reason kept in notes + audit log).
- **Reuse:** when a task starts on a machine whose last task (no other task in between) was of the **same routing
  step** with first-off APPROVED/OVERRIDDEN/REUSED, the new task gets `REUSED` (`first_off_reused_from`).

**Outsourced task**
- `send` `{ pieceIds (default all READY), vendorId?, challanNo, expectedReturn }` → those piece ops `AT_VENDOR`,
  task IN_PROGRESS, `sent_qty`.
- `receive` `{ okPieceIds, rejectedPieceIds, reason? }` (only AT_VENDOR pieces) → OK / REJECTED like `complete`.

**Work order status / quantities (recomputed after every piece / task change)**
- `qty_completed` = pieces OK at the last operation; `qty_rejected` = pieces REJECTED anywhere.
- RELEASED → IN_PROGRESS when the first task starts; → COMPLETED when no piece is still open (every piece OK at
  the last operation or rejected / scrapped). CLOSED stays manual.
- Hold (`hold`), **un-hold** (`resume` → back to RELEASED / IN_PROGRESS), cancel (cancels open tasks). Task actions
  are refused while ON_HOLD / CANCELLED / CLOSED.
- Operation (job card) status: PENDING (no task started) → IN_PROGRESS → COMPLETED (all tasks DONE / CANCELLED).

**Finished goods**
- `POST /production/work-orders/:id/finished-goods` `{ qty? }` → creates a `finished_goods` row (lot no, WO, item)
  for up to (pieces OK at the last operation − qty already moved to FG). Default = all available.

**Work order from a Sales Order line**
- `POST /production/work-orders` accepts `soItemId`: item, SO and qty (= line qty − qty already on WOs of that line)
  and due date (SO line/SO delivery date) are taken from the line unless given.

**Legacy WOs** (released before tasks existed, with job cards but no tasks): `GET` endpoints return `mode: 'legacy'`
and the old screens are used; new actions are refused with a clear message.

## 4. API (all under `/api/v1`)

Production (planner) — permission `production.edit` for writes, `production.view` for reads:
- `GET /production/work-orders/:id/board` → `{ wo, mode, lots[], operations[{ id, sequence, name, machineType,
  isExternal, status, totals{planned,ok,rejected,rework,ready,waiting,inProcess,atVendor}, tasks[TaskSummary] }],
  pieces: { total, ok, rejected, open } }`
- `GET /production/work-orders/:id/pieces` → matrix `{ operations[{id,sequence,name}], pieces[{ id, serialNo, pieceNo,
  status, ops: { [operationId]: { state, taskId, taskNo } } }] }`
- `POST /production/tasks/:id/assign` `{ machineId?, operatorId?, queueRank? }`
- `POST /production/tasks/:id/split` `{ pieceIds | count, machineId?, operatorId? }` → new task
- `POST /production/tasks/:id/move-pieces` `{ pieceIds, toTaskId }`
- `POST /production/tasks/:id/merge` `{ fromTaskId }`
- `GET /production/machine-queues?machineType=` → `[{ machine, tasks[TaskSummary] (ordered) }]` + `unassigned[]`
- `POST /production/machine-queues/reorder` `{ machineId, taskIds[] }`
- `POST /production/work-orders/:id/hold` · `/resume` · `/cancel` · `/finished-goods`
- `POST /production/tasks/:id/first-off/decide` `{ approved, note? }` (also quality.edit) · `/first-off/override` `{ reason }`
- `GET /production/first-off-requests` → tasks with `first_off_status = REQUESTED` (for QC)
- Outsourcing: `POST /production/tasks/:id/send` · `/receive`

Shop floor (operator) — `shopfloor.operate` (operators act as themselves; supervisors may pass `operatorId`):
- `GET /shopfloor/my-queue` → `{ machines[{ machine, tasks[TaskSummary] }], canTake[TaskSummary] }` (tasks assigned
  to me first, then tasks on my machines; `canTake` = OPEN tasks of machine types I have run / am certified for, or
  all OPEN tasks when unknown — max 50)
- `GET /shopfloor/tasks/:id` → `{ task, wo, item, operation (instructions, tools, drawing no, NC program refs),
  firstOff, pieces[{ id, serialNo, pieceNo, state }], counts, timeline summary }`
- `POST /shopfloor/tasks/:id/take` `{ machineId }` · `/start` `{ machineId? }` · `/pause` `{ reason, notes? }` · `/resume` · `/complete`
- `POST /shopfloor/tasks/:id/pieces/start` `{ pieceIds }` · `/pieces/complete` `{ pieceIds, result, reason? }`
- `POST /shopfloor/tasks/:id/first-off/request` `{ pieceId }`
- `POST /shopfloor/tasks/:id/activity` `{ activity, pieceId? }` · `/activity/stop`

`TaskSummary` = `{ id, taskNo, woId, woNo, itemCode, itemName, lotNo, operationId, sequence, operationName,
machineType, machine{id,code,name}|null, operator{id,name}|null, status, queueRank, plannedQty, qtyOk, qtyRejected,
qtyRework, readyQty, waitingQty, inProcessQty, atVendorQty, firstOffStatus, isExternal, vendor, dueDate, priority }`

## 5. Screens

- **Sales Order detail:** per line "Create work order" (prefilled from the line; shows existing WOs of the line).
- **Work order list:** status filter chips; progress from real quantities; row → board.
- **Work order board** (WO detail): header (qty, OK, rejected, progress, due, status, Hold/Resume/Cancel, "Move to
  finished goods"); one row per operation (stepper order) with its tasks as cards: machine, operator, pieces
  ready / done / total, first-off badge, status; actions on a task: Assign, Split, Move pieces, Merge, Send / Receive
  (external). Tab "Pieces": matrix serial × operation with ✓ / ✗ / ↻ / ● / ⧗ and filters (open, rejected, at vendor,
  at operation N); click a piece → its history (existing piece page). Tab "Time & cost" (existing time analysis).
- **Machine queues** (Production → Machine queues): one column per machine (filter by machine type) with ordered
  task cards; move up/down, move to another machine, assign operator; "Unassigned" column.
- **Operator app:** Home = "My work" (my tasks / my machine queue in order) + "Can take". Task screen: header (WO,
  item, operation, machine, first-off badge); **piece picker** with groups Ready / In process / Rework / Waiting /
  Done / Rejected, tap to select, "Select all ready", range input (e.g. `1-20`), and bulk buttons **OK**,
  **Reject** (reason), **Rework**; timers (Setup, First-off, Cycle …); first-off: "Request first-off" with the chosen
  piece, status banner (blocked until approved); Pause / Resume / Finish task.
- **QC first-off queue** (Quality → First-off requests): list of REQUESTED tasks with item, operation, machine,
  operator, piece serial, link to the drawing/dimensions and to setting approval prefill; Approve / Reject (note).
- No QR codes anywhere in these screens.
