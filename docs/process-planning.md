# Process planning: controlling documents and customer queries

How a part goes from the customer's drawing to a work order the shop can run. This page covers the rules added on
top of the drawing → routing → NC program flow: **customer queries**, **work instructions** and the **release gate**.

## Customer queries (drawing revision)

Item → Drawings → open the part drawing → *Customer queries · Rev X*.

- Raise a question to the customer about something unclear on the drawing: a missing tolerance, a 2D / 3D
  mismatch, a note that can be read two ways. Give the balloon number when there is one.
- Record the customer's answer when it comes; the query is closed. *Reopen* when the answer is not enough.
- **While any query on the revision is open, the routing built for it cannot be approved.** The item's
  "Make this part ready" stepper says so.
- Raising, answering and reopening are in the audit log.

API: `GET|POST /engineering/drawings/revisions/:revId/queries`, `POST /engineering/drawing-queries/:id/answer`,
`POST /engineering/drawing-queries/:id/reopen` (`engineering.edit`). Code: `apps/api/src/modules/engineering/drawingQueries.ts`.

## Work instructions (steps without an NC program)

Item → Routing → a step → *Work instruction* tab. For conventional lathes, mills, radial drills, grinders, gear and
special machines and manual benches.

- *Start work instruction* makes `WI-<item code>-<op>` with version 1, drafted from the step's instruction text
  (one line = one step), tools, cutting data and gauges.
- A version holds: setup (orientation, clamping, where to set zero), the part coming in, numbered steps (tool,
  speed, feed, depth of cut, coolant, size to hit and gauge), machine settings, safety notes.
- Status: **Draft → Reviewed → Released**. Editing is allowed on a draft only. *Mark reviewed* and *Release* need
  `engineering.approve`. Releasing a version supersedes the previous released one.
- A released version is never changed: *Edit as new version* copies it into a new draft (one open draft at a time).
- Releasing a work order puts the step's released version on its job card (`job_cards.work_instruction_version_id`).

API: `GET|POST /engineering/routing-operations/:opId/work-instruction`, `PUT /engineering/work-instructions/:id/versions/:vId`,
`POST …/versions/:vId/review | back-to-draft | release`, `POST /engineering/work-instructions/:id/new-version`.
Code: `apps/api/src/modules/engineering/workInstructions.ts`.

## Release gate: every machining step needs its document

Admin → Settings → *NC programs and work instructions* → **Every machining step needs a released program or work
instruction** (off by default; setting `RELEASE_NEEDS_CONTROL_DOC`).

When on, releasing a work order is refused while a machining step has none of:

- a released NC program (current version), or a draft sent for prove-out;
- a released work instruction.

The message names the ops that are missing. Manual and outside steps are not checked. With the setting on, the
"Programs & work instructions" step of *Make this part ready* counts towards release.
Code: `apps/api/src/modules/engineering/controlDocuments.ts`, used in
`apps/api/src/modules/production/controllers/workOrder/lifecycle.ts`.

## Item page: the Manufacturing tab

The item is the home of manufacturing preparation, and the tab is a **workspace**: a one-row step navigator (3D model,
Drawing, Process, Setups, Programs, Simulate, Prove-out, Release; one small status icon each: done, to do, missing,
blocked) and the chosen step's work right below it, on the item. Nothing redirects. The open step is kept in the URL
(`?tab=make&step=model`) and, for the machining steps, the operation (`&op=`), so a link or a refresh lands in the same place.

| Step | Work shown inline (existing component reused) |
|---|---|
| 3D model | `ModelViewer` + upload (`NeedsModelBox`) + manufacturability report (`DfmReport`), material, warnings |
| Drawing | `ItemDrawingFiles` and `ItemDimensionsPanel` (switch inside the panel) |
| Process | `ItemRoutingPanel` (the routing editor, with approve) |
| Setups, Simulate, Prove-out | the operation list on the left; `StepNcPanel` -> `NcVersionWorkflow` showing only that stage (Setup plan; 3D simulation + sign-off; Sheets and release/prove-out) |
| Programs | program versions of the operation (create / save) or the guided CAM workspace (`CamWorkspace`) of the model |
| Release | what blocks release, the checklist; the one Release button stays in the bar at the top of the item |

Each panel has a small secondary "Open full page" link. Heavy panels load only when their step opens. The CAM page
(`CamJob`) and the NC version page now share the same components as the workspace (`CamWorkspace`, `NcVersionWorkflow`
with `only=`). Permissions are as before: CAM parts need `cam.view`, NC parts `engineering.view`. While the workspace
holds the routing or dimensions editor, the item page leaves out its own hidden copy of that tab (one editor at a time).
Pure rules (steps, URL state, panel per step): `apps/web/src/lib/itemWorkspace.ts`.

- API: `GET /master/items/:id/manufacturing` (read only, staff logins; under the Items feature).
- Rules: `apps/api/src/modules/master/itemManufacturingStatus.ts` (pure, tests in
  `apps/api/tests/itemManufacturing.test.ts`); data: `itemManufacturing.ts`.
- Web: `apps/web/src/pages/master/itemDetail/ItemManufacturing.tsx`.
- A step's status: setups are *done* when the version's setup plan is approved; programs when any version exists;
  simulation when the version's simulation sign-off is PASS; prove-out when a version is PROVEN or RELEASED. A
  released work instruction covers a step that runs without a program. Outside and hand-work steps are not counted.
