# Trial batch: the first N pieces need setting approval

Built on branch `feat/trial-batch-approval` for review. Nothing here is applied to the shared database yet
(migration `0033`).

## The rule

For every operation of a work order, the first **5** pieces (a *trial batch*) are made first and sent for **setting
approval**. The other pieces of that operation stay locked. When quality approves the setting, the task opens for all
pieces. If it is rejected, the operator corrects the setup and makes the trial pieces again.

Every operation is its own task with its own trial, so the next operation asks for its own first 5 pieces.

## How it works

| Step | What happens | Where |
|---|---|---|
| Release | each task is created with `trial_qty` (step setting, else shop default, else 5; 0 = none; steps with no machine setup and outsourced steps get 0) | `taskEngine.createLotTasks` |
| Making the trial | only the N lowest-numbered live pieces can be started, timed or recorded; the others show a padlock | `taskEngine.assertNotLocked`, `PiecePicker` |
| Send | when every trial piece is made, the operator presses **Send for approval**: a Setting Approval Report (F-QA-11) is created for the task, prefilled from the routing step (tooling, linked drawing dimensions), and the task's first-off becomes REQUESTED | `trialApproval.sendTrialForApproval` |
| Approve | the inspector approves, then quality approves the report; quality's approval sets the task's first-off to APPROVED, which unlocks every piece | `settingApproval.controller` → `trialApproval.applySettingDecision` |
| Reject | the report is rejected with a reason; the task goes to REJECTED, the trial pieces go back to REWORK, and the operator makes them again and sends again (each send is a new report; old ones stay as history) | same |
| Override | a supervisor can still override the gate (audited), as before | existing `overrideFirstOff` |

`trial_qty = 0` means the task behaves exactly as before (the one-piece first-off, nothing locked). Every task created
before this change has `trial_qty = 0`, so running work is unaffected.

## Decisions taken (change any of them)

1. **Size**: 5 by default; settable per routing step (Routing tab, "First pieces for setting approval"), and 0 turns it
   off for that step. A shop-wide default can be set in `system_configs` key `production.first_off_qty` (no screen yet).
2. **Approval**: the existing two steps, inspector then quality; quality's approval opens the task.
3. **Rejected piece in the trial**: it is replaced by the next piece (the trial is always N live pieces).
4. **Rejected setting**: the trial pieces go to rework and must be made again.
5. **Later tasks with the same setup**: unchanged. A task started on a machine whose last task had an approved setting for
   the same routing step is marked REUSED (no new approval). *Consequence*: a second task on the same machine and step
   skips the trial too.
6. **Split tasks**: a task split off another one is a new setup and gets its own trial of the same size.
7. **Pieces other than the trial can still be loaded on the machine** while waiting; the lock is on starting, timing and
   recording them, not on the machine.

## Not built yet (decide in review)

- A screen for the shop-wide default size (it is a `system_configs` row for now).
- Entering the measurements of each trial piece on the report from the tablet (the inspector fills the report today).
- Reporting: trial pieces and approval turnaround time on the shift reports.
- Legacy (job-card) work orders are not covered; only task-based work orders are.

## Files

API: `modules/production/trialBatch.ts` (pure rules), `trialApproval.ts` (send / decide), `taskEngine.ts`
(`createLotTasks`, `splitOff`, `assertNotLocked`), `task.controller.ts` (`sendTrial`), `tasks.queries.ts`,
`quality/controllers/settingApproval.controller.ts`. Migration `0033_trial_batch_approval`.
Web: `TrialBanner.tsx`, `PiecePicker.tsx`, `TaskExecution.tsx`, `RoutingProcessEditor.tsx`, `FirstOffRequests.tsx`,
`SettingApprovalReport.tsx`.
Tests: `tests/trialBatch.test.ts`, `tests/trialEngine.test.ts`.
