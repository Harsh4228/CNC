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
steps on turned parts, pockets with angled or rounded floors, free-form (spline) surfaces, simultaneous 4th / 5th axis,
collision check with chuck, jaws, clamps or fixtures. Angled holes and tilted pockets: see 3+2 below. Which holes are tapped and which diameters are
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

## Beyond 2.5D: 3D roughing and 3+2 axis

Two extra functions, in `apps/api/src/modules/cam/`: `mesh.ts` (the model's faces as a closed triangle mesh, or an STL),
`surface.ts` (roughing), `indexed.ts` (3+2). Routes: `POST /cam/models/:revId/roughing`, `POST /cam/models/:revId/tilted`,
`POST /cam/roughing-stl` (an STL, read and deleted). Web: `pages/cam/Surface3D.tsx`, to be mounted under the By hand tab.
Both only read and make code; nothing is stored. Tests: `apps/api/tests/surface3d.test.ts`.

**What the mesh covers.** Planes, cylinders, cones, tori and spheres: the faces the STEP and Parasolid readers read. A model with
free-form faces is refused with a plain message (it would have holes in it, and the clearance checks need the whole model). Give
the STEP with analytic faces, or an STL of the part (units: mm). Tests: the mesh of four synthetic solids closes (no open edges)
and its volume is within 0.1 to 1.5 % of the exact one (the difference is the flat triangles on round faces).

**3D roughing by Z-level.** Flat or bull-nose end mill (a bull-nose is treated as a flat cutter of the same diameter: its rounded
corner reaches less far, so only ever further away than needed). From the top of the part (Z0) down by the step-down, with a level
of its own just over every upward-facing flat floor. Each level goes round the part at tool radius + wall allowance, outermost
ring first (every pass takes about one step-over, climb milling), entering from outside the stock or by a helix. The cutter may only go where
nothing of the part lies over it (an end mill cannot cut under an overhang in 3 axes: that stock stays, and the notes say
so). The stock is the part's outline box plus a margin, its top at the part's top: face the top first.
Safety, all measured, not assumed: every point of every cutting move is checked against the real triangles of the mesh (the cutter
cylinder, from its tip up, must be at least its radius away), the holder is checked from the tool's stick-out upwards, rapids
between passes are above the part. A program that fails any check is refused, not written. Proven on a stepped block, a half ball and a
cone (cutting points against the true shapes, the ball and the cone against the exact surface; the stock round the part is cleared
on a 1 mm grid; the floor allowance holds; a checker that must find a path that is too close does). Not proven: real
parts, cutting loads, any machine. A ring too small for the helical entry is left uncut and reported. The program does not
finish anything. Heavy models are limited (300 000 triangles, 400 levels).

**3+2 axis (indexed 5-axis).** For holes and closed pockets that do not point along the part's main axis (angled holes, holes in the
sides of a block, pockets on a sloping face). For each direction the tool must come from, the code works out the two rotary
angles, lays the features in that tilted work plane (the plane's origin is at the highest point of the part in that direction, above
the model's origin) and makes the drilling and pocket code with the same functions as the other VMC programs.
- The machine is chosen by the person: table-table or tilting head with a rotary table, A (about X) or B (about Y) as the tilting
  axis, C as the turn, signs, offsets and travel. **The defaults are a stand-in, labelled as such, not a real machine.**
- Table-table: the program tilts with plain positioning moves (`G91 G28 Z0.`, `G90`, `G00 A.. C..`) after Z goes home, then runs the
  3-axis cycles with a work offset of its own per plane (G55 ...), which the setter must set at the plane origin with the table at those
  angles. At the end the rotary axes go back to zero. **No G68.2, CYCLE800 or tool-centre-point command is ever written by this
  code**: their syntax is the control's own.
- Head-table: the angles are given, but code is made only if the control's own tilted-plane lines are typed in the settings; they
  go into the program word for word ({A} {B} {C} become the angles). They are not checked.
- Refused in plain words: a direction that needs a tilt outside the travel set; a hole whose mouth is not clear to the tool (the part is
  in the way); a tool holder (diameter and tool length set by the person) that would touch the part at that tilt; stepped holes, open steps and
  slots; free-form models; Siemens (written for Fanuc only).
- Proven by tests: the angle maths for both layouts and both tilt axes (the tool direction comes out exactly); every point going to the plane and
  back to the model unchanged; on a wedge with a Ø8 hole square to a sloping face, the drill position in the code goes back to the hole's flat bottom in the
  model; on a block turned 35° with a pocket, every cut of the pocket's path goes back to the model inside the pocket outline at the right
  depth; the refusals above.
- Not known and not checked: the machine's real axes, signs and zero positions (check them on the first part, slowly), its envelope, the table, the
  fixture, the spindle head, the other axes' positions when tilted, whether the part clears the spindle when it turns. The control's graphics and dry run
  with the part and fixture in place are the check.
- **True simultaneous 5-axis (moving the rotary axes while cutting) is not done.** There is no 4th-axis wrapping, no blade or impeller work, and no finishing of 3D surfaces.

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
