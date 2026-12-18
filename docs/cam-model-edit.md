# CAM model editor

A small editing layer for the CAM screen. It is **not a CAD system**: it lets a programmer say what the blank is,
add a few simple features the customer's model does not have, and place the fixtures. The customer's STEP / Parasolid
file is never changed. Everything is saved as an overlay per drawing revision.

## What it does

| Part | Where on screen | What is saved | Who reads it |
|---|---|---|---|
| **Stock** (box, round bar, tube, model plus margin, typed outline) | Setup → Stock | one shape with typed sizes, centre, extra on top | 3D roughing and rest roughing (the stock box), the NC simulator (its stock), the clearance check, the 3D view |
| **Added features**: hole, pocket (rectangle with corner radius, or round), boss, chamfer mark, fillet mark | Model → Add to the model | each with side, X, Y, sizes; typed, or placed by clicking the model | holes and pockets: the by-hand lists, proposals, automatic drilling, saved-list snapshots, the 3D view. Boss and marks: the 3D view and the list only |
| **Fixtures**: vice, chuck, jaws, clamp, block, plate (box or round) | Setup → Fixtures | name, kind, shape, centre X / Y, top Z, sizes | the clearance check, the NC simulator (replaces its automatic vice or chuck), the 3D view |
| **Change an operation** already in the by-hand list | Operations → pencil on the card | the list stays in the browser as before | the same code maker |

The edit sizes are all typed in mm. Positions are the part's machining frame as seen from end A (X across, Y across,
Z along the axis from the frame origin), the same numbers the by-hand list shows for holes. For a side B feature, Y is
as seen from end B (turned over), as for the model's own holes.

## How the overlay reaches the rest of CAM

- `modelEdits.ts` (pure): `applyEdits` puts added holes and pockets **after** the model's own in `PartFeatures.holes` /
  `.pockets`, so the ids are `H<n>` / `P<n>` like any other and every maker (`manual.ts`, `mill.ts`, `proposeOps.ts`,
  `features` of the 3D view) sees them without a change. `resolveStock`, `resolveFixtures`, `clearance` and `editsView`
  make the shapes for roughing, the simulator and the 3D view.
- `cam.service.ts` `partWithEdits(revId, solid, explain)` is the one place that reads the model file and applies the
  overlay. Used by: `modelShape`, `generateByHand`, `proposeByLibrary`, `generate`, the saved-list snapshot
  (`camLists.service.ts`), tilted planes and 3D roughing (`surface.service.ts`).
- 3D roughing: `RoughSettings.stockBox` (set by the server only, never by the client) replaces "part box plus margin".
  The roughing note says which stock was used.
- The model shape (`GET /cam/models/:revId/shape`) carries `edits` (resolved stock, fixtures, marks, findings). The
  engineering NC simulator reads the same shape, so it uses the stock and fixtures drawn here (`ncSimStock.ts`
  `stockFromEdits` / `fixturesFromEdits`); with no edits it keeps its automatic stock and vice / chuck.
- The DFM report still reads the **customer's model only** (it judges their design, not our additions).

## Server

- Table `cam_model_edits` (migration `0128`): one row per drawing revision, `stock` / `features` / `fixtures` as validated
  documents (Zod in `camModelEdits.validation.ts`; limits: 200 features, 40 fixtures, 60 outline corners; sizes bounded).
- `GET /cam/models/:revId/edits` (cam.view), `PUT` (cam.use, replaces the whole document, audit-logged), `DELETE` (cam.use).
- A saved document that no longer passes the rules is read as "no edits" rather than breaking the screen.
- Company isolation: only through `db`; nothing in memory, no files.

## Rules a user should know (also said on screen)

- Deleting an added hole or pocket **renumbers** the ones after it. Check operations that use them.
- A boss, chamfer or fillet is **kept, listed and drawn, not cut** by this version: a boss needs stock removed all round
  it, a chamfer or fillet needs an edge picked on the model. They are marks for the programmer.
- A pocket deeper than the part is cut through (with a note). A hole or pocket outside the outline is flagged.
- Stock shapes the simulator cannot model exactly: a tube is simulated as a solid bar, a drawn outline by its box, a bar
  off the axis by its box (the note on the simulator says so).
- Fixture sizes shown first for a new fixture are **typical starting values**, not the user's real fixture. "Sizes from the
  fixture library" copies the company's own library sizes instead.

## The clearance check (static)

It compares shapes; it does **not** replay the tool path:

1. The stock must cover the finished part seen from above and along the axis.
2. A fixture that takes space of the finished part is warned (fine only if it holds the part there).
3. A fixture that holds the stock is noted; two fixtures sharing space are noted.

Real collision of the cutter and holder with the fixtures is still the NC simulator's job, now with these fixtures.

## Operation editing

The pencil on an operation card opens a window to change its tool number, cutter, speeds, depth and thread, and to drop
or add the holes and pockets picked on the model. The kind stays. Pattern / mirror and the advanced milling options are
kept as they are and are not editable there: remove the operation and add it again to change them. (The window is modal:
pick the holes on the model first, then open it.)

## Not built

- Free sketching, extrusions of arbitrary profiles, booleans, moving or deleting the customer's faces.
- Cutting bosses, chamfer and fillet marks (need stock-around-boss and edge picking).
- Rotation of fixtures (axis-aligned only); fixtures in a tombstone or pallet arrangement.
- Collision of the tool path against fixtures outside the NC simulator.
- Not checked in a browser in this build (see the commit message): the 3D overlay, click placement and dialogs have been
  type-checked, linted and unit-tested for their rules only.
