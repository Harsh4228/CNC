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

The item is the home of manufacturing preparation. Its **Manufacturing** tab shows the order a part is really
prepared in, as a strip of eight steps: 3D model, drawing and dimensions, process plan (routing), setups and tools,
NC programs, simulation, prove-out, release. Each step is *done*, *in progress*, *missing* or *blocked* (waiting for
an earlier step), worked out from the real data, and the step still to do has the one highlighted button that opens
the screen where that work is done (CAM page, routing, NC program page on its Simulate / Setup plan / Sheets tab).

Below the strip: the machining steps (machine, setups, program state and version, setup / cycle time, links to
CAM, simulate and the setup sheet) and a card with the 3D model (or the upload box), material, weights and warnings.

- API: `GET /master/items/:id/manufacturing` (read only, staff logins; under the Items feature).
- Rules: `apps/api/src/modules/master/itemManufacturingStatus.ts` (pure, tests in
  `apps/api/tests/itemManufacturing.test.ts`); data: `itemManufacturing.ts`.
- Web: `apps/web/src/pages/master/itemDetail/ItemManufacturing.tsx`.
- A step's status: setups are *done* when the version's setup plan is approved; programs when any version exists;
  simulation when the version's simulation sign-off is PASS; prove-out when a version is PROVEN or RELEASED. A
  released work instruction covers a step that runs without a program. Outside and hand-work steps are not counted.
