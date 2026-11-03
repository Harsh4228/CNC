# Trial batch: the first N pieces need setting approval

The trial-approval migration is now `0034_spotty_mac_gargan`, following `0033_material_requests`.
It has **not been applied** to the shared database as part of the merge.

## The rule

For every operation of a work order that has setting approval switched on, the first **5** pieces (a *trial batch*) are
made first and sent for **setting approval**. The other pieces of that operation stay locked. When quality approves the
setting, the task opens for all pieces. If it is **rejected, the trial pieces are rejected**: they stop at this
operation and never move on. The operator corrects the setup and makes the next 5 pieces, which are sent as a new report.

Every operation is its own task with its own trial, so the next operation asks for its own first 5 pieces.

## The toggle on a routing step

Routing tab → each step has a **Setting approval** switch (on by default). When it is on, a box sets how many pieces are
approved first (blank = 5). Off means every piece on that step can be made straight away.

- Choosing an inspection, quality-check, deburring or assembly operation switches it off automatically.
- Outsourced steps never have it.
- The step list shows "Setting approval: Off" or "First 5 pcs".

## How it works

| Step | What happens | Where |
|---|---|---|
| Release | each task is created with `trial_qty`: 0 when the step's switch is off (or it has no machine setup), else the step's size, else the shop default, else 5 | `taskEngine.createLotTasks`, `trialBatch.trialQtyFor` |
| Making the trial | only the N lowest-numbered live pieces can be started, timed or recorded; the others show a padlock | `taskEngine.assertNotLocked`, `PiecePicker` |
| Send | when every trial piece is made, the operator presses **Send for approval**: a Setting Approval Report (F-QA-11) is created for the task, prefilled from the routing step, and the task's first-off becomes REQUESTED | `trialApproval.sendTrialForApproval` |
| Approve | inspector approves, then quality; quality's approval sets the task's first-off to APPROVED, which unlocks every piece | `settingApproval.controller` → `trialApproval.applySettingDecision` |
| Reject | the report is rejected with a reason. The trial pieces still in process become **REJECTED** (they stop here, are never sent on), a rejection record (NCR) is raised and booked on the operation, and the task is marked REJECTED. The next lowest-numbered pieces become the new trial; the operator makes them and sends a new report. Old reports stay as history | same → `trialApproval.rejectTrialPieces` |
| Override | a supervisor can still override the gate (audited), as before | existing `overrideFirstOff` |

`trial_qty = 0` means the task behaves exactly as before (the one-piece first-off, nothing locked). Every task created
before this change has `trial_qty = 0`, so running work is unaffected.

## Migration `0034_spotty_mac_gargan`

Schema: `routing_operations.setting_approval_required` (default true), `routing_operations.first_off_qty`,
`lot_tasks.trial_qty` (default 0), `lot_tasks.setting_approval_id`, `setting_approvals.task_id`,
`setting_approvals.trial_piece_ids`, and an index on `setting_approvals.task_id`.

Data: steps that are outsourced, or whose operation is inspection / quality check / deburring / assembly / external, are set
to `setting_approval_required = false` (the rule the first-off gate always used). Every other existing step keeps the
default (on). Existing tasks are not touched.

The subsequent `0035_tablet_login_and_cutting_inserts` migration registers the tablet PIN columns and cutting-insert
catalog from the UI updates. Both migrations have generated snapshots and journal entries. Run `bun run db:check`
before applying pending migrations with `bun run db:migrate`; do not run the superseded, unregistered tablet/insert
SQL files separately.

## Decisions taken (change any of them)

1. **Size**: 5 by default; per step in the Routing tab. A shop-wide default can be set in `system_configs` key
   `production.first_off_qty` (no screen yet).
2. **Approval**: the existing two steps, inspector then quality; quality's approval opens the task.
3. **Rejected trial piece** (rejected by the operator): replaced by the next piece, so the trial is always N live pieces.
4. **Rejected setting**: the trial pieces are rejected (not reworked) and never move to the next operation.
5. **Later tasks with the same setup**: unchanged. A task started on a machine whose last task had an approved setting for
   the same routing step is marked REUSED (no new approval). *Consequence*: a second task on the same machine and step
   skips the trial too. Check this one with the client.
6. **Split tasks**: a task split off another one is a new setup and gets its own trial of the same size.
7. **Pieces other than the trial can still be loaded on the machine** while waiting; the lock is on starting, timing and
   recording them.

## Not built yet

- A screen for the shop-wide default size (it is a `system_configs` row for now).
- Entering the measurements of each trial piece from the tablet (the inspector fills the report today).
- Trial results and approval turnaround on the shift reports.
- Legacy (job-card) work orders; only task-based work orders are covered.
- The migration has not been run against a database, and the flow has not been tested end to end on real data.

## Files

API: `modules/production/trialBatch.ts` (pure rules), `trialApproval.ts` (send / decide / reject), `taskEngine.ts`
(`createLotTasks`, `splitOff`, `assertNotLocked`), `task.controller.ts` (`sendTrial`), `tasks.queries.ts`,
`quality/controllers/settingApproval.controller.ts`, `master/controllers/routing.controller.ts`.
Web: `TrialBanner.tsx`, `PiecePicker.tsx`, `TaskExecution.tsx`, `RoutingProcessEditor.tsx`, `ItemRoutingPanel.tsx`,
`FirstOffRequests.tsx`, `SettingApprovalReport.tsx`.
Tests: `tests/trialBatch.test.ts`, `tests/trialEngine.test.ts`.
