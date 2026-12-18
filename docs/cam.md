# CAM — machining code from a 3D model

A separate module (`cam`, menu **CAM**). Switch it on per company: super admin → Companies → Modules.
Permissions: `cam.view` (open models, make code), `cam.use` (upload, change the route).

## What it does
1. Upload one part as STEP (`.step` / `.stp`, AP214 or AP242) or Parasolid text (`.x_t`), up to 20 MB, optionally linked to an item.
   The **3D model** tab shows it at once: click a face for its size, click a second to measure, cut it open, and
   see every diameter and radius of the item's drawing checked against the model.
2. **Make code** reads the model's exact surfaces (no AI) and writes:
   - lathe programs for two clampings (end A, end B): G72 facing, G71 roughing, G70 finishing (Fanuc);
   - in the lathe programs: straight-walled grooves plunged with the grooving tool (width and reach set on screen; its
     offset is its chuck side corner), and G76 threads on the diameters marked under **Lathe threads** (two-line
     G76, Fanuc 0i and later);
   - VMC programs per side (Fanuc or Siemens): face milling (block parts, on request), closed pockets and slots
     (also through slots), steps and open slots on block parts, with the largest end mill that fits, holes too big to drill and counterbores milled round,
     then spot drilling, drilling and tapping.
3. Shows the tool path, hole positions and which diameters took their aim from the
   item's ballooned drawing (middle of the tolerance).
4. **Update route** adds the setups as route steps, or sets the time of a step. The route goes back to Draft.
5. A program can be saved to a route step as a draft NC program (needs Engineering); prove-out and release as usual.

Making code changes nothing.

## By hand (VMC)

The **By hand** tab: click holes and pockets on the model, add an operation (face milling, milling, spot drill, drill,
tap) with a tool number and, if wanted, speed and feed, put them in order, make the code. One program per side. It uses
the same cutting code as the automatic programs (`manual.ts` → `mill.ts`). A lower face counts as open only when
nothing uncut in the model lies over it. The list is kept in the browser. Lathe work by hand is not there yet.
On a turned part the same tab starts with **Lathe**: per end, choose which tool steps to make (rough face, rough and finish
outside, rough and finish bore, grooves, threads), their order, and each one's tool word and speed. The code refuses an
order that would crash (`lathe.ts`: finishing needs its roughing first; grooves and threads need their side finished).
What is left compared with NX: `docs/nx-parity.md`.

## Not done
Grooves with angled or rounded walls and undercuts (reported, not cut), grooves narrower or deeper than the tool,
steps on turned parts, pockets with angled or rounded floors, 3D surfaces, 4th / 5th axis, countersinks, angled holes
(listed only), collision check with chuck, jaws, clamps or fixtures. Which holes are tapped and which diameters are
threads is chosen by the person: the model does not carry it.

Safety rules in the code: every pocket path is checked point by point against the walls; a drill feeds in from above
the whole part unless its own face is certainly open.

**Every program must be checked on the control's graphics and dry run before cutting.**

## Code
`apps/api/src/modules/cam/`: `step.ts` (reader), `features.ts` (profile and holes), `pockets.ts` (pockets and the
cutter path in them), `lathe.ts`, `mill.ts`.
Web: `apps/web/src/pages/cam/`; the 3D view's triangles and measuring are in `apps/web/src/lib/camMesh.ts`. Tests build their own STEP files: `apps/api/tests/helpers/stepWriter.ts`, and Parasolid ones: `xtWriter.ts`.

`parasolid.ts` reads the text transmit format from Siemens' published XT layout. It was checked against one real NX
export (PI-1729). A file it cannot follow is refused with a message. A file with several bodies uses the largest one.
Swept lines and circles are read as planes and cylinders; other swept, offset and spline surfaces count as free-form.

## 4th axis (radial holes)

Radial holes on a turned part get their own program (`rotary.ts`): A turns the part so the hole points up, the drill
works from the outside. A hole that crosses the bore is made twice, 180° apart. X0 is the finished face of end A,
Z0 the part's axis. The settings hold the A zero and its direction; check them on the first part (the code cannot
know how the rotary is mounted). Checked on PI-1729: Ø6.35 at A0 / A180 and the tapped pair at A0 / A270 agree with
the shop's own program. Not proven on a machine.

## In the Routing planner

"Plan Process with AI" (Engineering → Drawing) now needs the item's 3D model. With one, `cam.plan.ts` makes the
machining steps from CAM with its default settings: one lathe step per clamping, one VMC step per side (and one for
radial holes), each with its program, its tools and the program's own time. The AI plans the rest (material, inspection,
outside work) and assigns the dimensions; its own machining steps are replaced. Confirming the plan saves each program
as a draft NC program of its step. "Generate NC code" on a machining step also takes the code from the model (the n-th
lathe step gets the n-th lathe setup). Without a model the planner asks for one; "Plan without a model" gives the old
AI estimate with no code. Threads and tapped holes appear only when chosen in CAM; setup times are a standard allowance.

## Simulating and editing code in the NC program page

NC programs → a version → **Simulate on 3D model** (`NcSimulator.tsx`, `lib/ncSim.ts`, `lib/ncSimWorld.ts`). The code
is on the left, the item's 3D model on the right with the tool path drawn on it and a tool that moves along it
(play, step by tool, click a code line). The code can be edited there and is read again as you type; **Save code** puts it in the
version. The reader follows Fanuc and Siemens: G0–G3, A axis, drilling and tapping cycles (G81–G89, CYCLE81–85, MCALL) and the lathe
cycles G71 / G72 / G70 / G76 / G75 (roughing passes are drawn the way the control makes them, approximately).

"Check against the model" tests the tool tip against the finished model: a cut deeper than 0.05 mm into the part, or a rapid
through it, is an error. The model is tested with three rays that must agree, because free-form faces are not meshed (gaps).
Threads are cut into the model on purpose and are skipped. A lathe's finishing pass is measured against the surface.
Not known to it: the machine, fixture, clamps, holders, stock before the setup, cutter and nose compensation. It finds mistakes
early; it does not replace proving out. The sign-off on the Simulation tab stays a person's.

## CAM tool library

Screen: **CAM tool library** (menu, under CAM; address `/cam/tool-library`). Seeing it needs `cam.view`, changing it
needs `cam.use`; the super admin can switch it off as the feature `cam.tool-library`.

- It sits **on the tool master** (Master, Tools). A library line is one tool of the master plus what CAM needs:
  type (end mill, drill, tap, reamer, chamfer mill, face mill, turning, grooving, thread), diameter, flutes, corner
  radius, tip diameter, length out of the holder, holder, tool number and offset number, and speed (m/min) with feed
  (per tooth or per revolution) for each ISO material group: P steel, M stainless, K cast iron, N aluminium and
  brass, S heat-resistant, H hardened. Cost, stock and life stay in the master; nothing is copied.
- **Holders** (`cam_holders`): name, type, gauge length, diameter, highest rpm.
- Tools and holders are switched off (untick "In use"), never deleted, so old programs keep their references.
- API under `/api/v1/cam/tool-library`: `GET /` (filters `kinds=DRILL,TAP`, `search`), `GET /master-tools`,
  `POST /`, `PUT /:id`, `GET|POST /holders`, `PUT /holders/:id`, `POST /:id/suggest`.
- `suggest` (pure code in `modules/cam/toolLibrary.ts`) returns rpm, feed and a check list: rpm against the
  holder's and machine's limit (the speed is lowered and the user told), stick-out against the deepest cut, tool
  size against the hole or pocket. Turning tools take the speed from the part diameter.
- **Picker for By-hand:** `pages/cam/ToolPicker.tsx`. To hook it in, render it next to the diameter box of an
  operation, e.g. `<ToolPicker kinds={['DRILL']} materialGroup={group} featureKind="HOLE" featureMm={hole.dia}
  depthMm={depth} onPick={(t) => t && set({ dia: Number(t.diameterMm) })} />`. ByHand.tsx was not changed here
  because other work is editing it; the work-material group still has to be asked for on that screen.
- Not done: the generators (mill.ts, manual.ts, lathe.ts) do not yet read the library; a work-material choice on
  the By-hand screen; tool shapes in the 3D view; collision checks with the holder.

Not known to that first check: the machine, fixture, clamps, holders, stock before the setup, cutter and nose compensation.
It finds mistakes early; it does not replace proving out. The sign-off on the Simulation tab stays a person's.

**Material and clearance** (button above the code; `lib/ncSimStock.ts`, `NcStockPanel.tsx`). The stock is a grid of cells
(60 000 / 150 000 / 400 000 cells; the cell size is the tolerance). The stock is the program's own
`(STOCK DIA .. - LENGTH ..)` header for a CAM lathe program, otherwise the part's box or bar plus a margin you set. Playing the
program cuts the stock as it goes (feed moves only; a flat cutter of the tool's diameter, read from its name like `D10`, else the
size in the panel; a lathe insert is a small sphere). "Show the stock being cut" draws what is left; "Compare with the finished
model" draws material left above the model in amber and over-cut below it in red, with the volumes. Only cells more than one
cell from the model's surface count, so a thin finishing allowance does not show. "Check now" runs the whole program at once.

Clearance: a chuck and jaws (lathe, 4th axis) or a vice (VMC) are cylinders / boxes sized from the stock by default. These are
**assumptions**: set them to your real ones. On a VMC the cutter, shank and holder are cylinders of the lengths and diameters you
set. These are errors, with the program line (marked with a dot in the code list and listed under Checks): a rapid (G0) that takes
any part of the tool into uncut stock; a feed that rubs the shank or holder on uncut stock; any move that puts the tool body
into the chuck, jaws or vice; and, after "Check now", a cutter body, shank or holder that goes into the finished part.

Not covered: the real machine and its travels; the real chuck, jaws, clamps and holders (only the boxes you set); a lathe's tool
holder and insert body (only the nose point); cutter and nose compensation; tool deflection; anything smaller than one cell;
the stock left by an earlier setup (each program starts from plain stock); tilted 5-axis tools. A clear result does not prove the
program: prove it out on the machine.
