# CAM — machining code from a 3D model

A separate module (`cam`, menu **CAM**). Switch it on per company: super admin → Companies → Modules.
Permissions: `cam.view` (open models, make code), `cam.use` (upload, change the route).

## What it does
1. Upload one part — STEP (`.step` / `.stp`, AP214 or AP242), IGES, Parasolid (`.x_t` / `.x_b`) or the CAD program's own
   part file from NX (`.prt`), SolidWorks (`.sldprt`) or Solid Edge (`.par` / `.psm`), see [3D model files](#3d-model-files) —
   up to 20 MB (NX / SolidWorks / Solid Edge part files up to the 50 MB upload limit), optionally linked to an item.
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

## The CAM job screen (guided workspace)

The screen follows how a programmer works. The **step bar** (Model, Setup, Operations, Code, Check) shows one step at a time;
nothing typed or picked is lost when you move between steps. **Make code** (top right) reads the model and writes the
automatic programs from the settings.

| Step | What is on it |
|---|---|
| **Model** | The 3D model, wide: click a face for its size, a second to measure, cut it open, see the drawing's diameters checked. |
| **Setup** | Where zero is (per side: part axis, corner, hole, typed or picked on the model), the work offset, climb or conventional milling; then grouped, folded cards for stock, cutting values, the lathe control and tools, the milling machine and control, pockets and end mills, program style. **Lathe extras** (part off, live tooling, centre drill, face grooves, zero per end) are folded. The 3D model stays beside it for picking the zero. |
| **Operations** | Left: the ordered operation cards (kind, tool, one-line summary, move, remove). Right: one editor that shows only the fields of the chosen kind, in groups Tool, Cutting values and Advanced (folded); the tool library picker is folded under Tool. Holes and pockets are clicked on the 3D model beside it (shown as chips). "More operations" in the kind list holds thread milling, deep-hole drilling, rest milling and engraving. **Saved lists** and **3D roughing and tilted planes (3+2)** are folded. On a turned part a switch chooses Lathe or Milling and drilling. |
| **Code** | Every program made, as tabs (automatic lathe ends, VMC sides, by hand, lathe by hand). Notes are folded under a count, the ones that need action first and open. Copy, download (file extension follows the control: Siemens `.mpf`, Heidenhain `.i`, others `.nc`) and save to a route step. |
| **Check** | Tool path pictures, the holes and which are tapped, lathe threads, tolerances, and saving the setups to the route. |

Which fields show for which operation kind, what blocks adding one, how a saved lathe plan is put back on the steps and how
notes are ordered are pure rules in `apps/web/src/lib/camWorkspace.ts` (tests in `camWorkspace.test.ts`). The shared state of
the by-hand milling work is `useHandState.ts`; the lathe options are shared between Setup and the lathe steps.

## By hand (VMC)

The **Operations** step (was the By hand tab): click holes and pockets on the model, add an operation (face milling, milling, spot drill, drill,
tap) with a tool number and, if wanted, speed and feed, put them in order, make the code. One program per side. It uses
the same cutting code as the automatic programs (`manual.ts` → `mill.ts`). A lower face counts as open only when
nothing uncut in the model lies over it. The working list is kept in the browser; **Saved lists** (below) keeps it on the server. On a turned part the same tab starts with **Lathe**: per end, choose which tool steps to make (rough face, rough and finish
outside, rough and finish bore, grooves, threads), their order, and each one's tool word and speed. The code refuses an
order that would crash (`lathe.ts`: finishing needs its roughing first; grooves and threads need their side finished).

### Saved lists, copy and templates

The **Saved lists** panel on the By hand tab keeps operation lists on the server, per model revision (`cam_operation_lists`,
API `/cam/operation-lists`, `cam.view` to read, `cam.use` to change). A list holds exactly what the code maker takes
(`manualSchema` for VMC, `latheHandSchema` for lathe, checked again on save and on every update) and a snapshot of the
model's holes and pockets (`listMapping.ts describeFeatures`). Names are unique per model and kind; a deleted list is
removed for good, with an audit entry. The browser copy stays as the fallback working list.

**Copy to a similar part** (`POST /cam/operation-lists/:id/copy`): features are matched on the other model, one to one, by what
they are, not by their id. Holes: same side, diameter within 0.02 mm, position within 0.5 mm. Pockets: same side, outline
size and depth within 0.5 mm. A work zero set on a hole follows the hole, or goes back to the part axis with a note.
Everything that finds no partner is listed with the reason (operation, feature, why); an operation left with no feature is not
in the copy; target features no operation covers are listed too. Without a name the call only previews; with a name it saves
the copy on the target. Nothing is guessed: check the preview before saving. Lathe lists are copied as they are, because
their steps are named by the turned shape; the report says to check each step.

**Templates per part family**: a list marked as a template (with a free-text part family and an optional item category, as in
Master → Items) is listed for every model (`GET /cam/operation-lists/templates`). Applying one is the same mapping as a copy.

Saved lists work for the lathe too: the lathe steps (in the Operations step) have their own Saved lists with the plan and the lathe options kept together; loading one puts the options back and the steps in the saved order. Not done: matching by pocket shape beyond the outline's size, and
matching pockets whose outline is not the same shape but has the same box.

### Work zero (VMC by hand)
The **Work zero** panel sets, per side, where X0 Y0 Z0 is. Default: part axis and the outer face. Choices: the part axis,
a corner of the block, the centre of a hole, typed X and Y, or **Pick on model** (a click sets X and Y; a flat face
across the axis also sets Z0 to its height). Z0 can be the outer face or any depth below it. `zero.ts` moves the *part
data* (holes, pocket outlines and arc centres, islands, open-side walls and metal lines, face extent, heights) before
any code is made; the code text is never edited, and the program header says where the zero is. Side B uses the same
arithmetic in its own coordinates. Set the work offset on the machine to the same point.
With Z0 below the outer face the metal above Z0 is still there: rapids go across at the outer face plus 2 mm
(`topZ` in `mill.ts`). Refused with a plain message: Z0 above the outer face or below the part; a safe height less
than 5 mm over the outer face; face milling on that side (it cuts down to Z0); a hole zero from the other side. Noted:
a zero off the part, or at a height where the model has no flat face. Not done: a zero on a lathe, a tilted work plane,
and remembering the zero between visits (the operation list is kept, the zero is not).
What is left compared with NX: `docs/nx-parity.md`.

### Thread milling, deep drilling, rest milling, engraving, climb / conventional (VMC, by hand)
Code: `extra.ts` (the four operations), `font.ts` (stroke font written for this module, no licensed font), options in `mill.ts`. UI: `ByHandExtra.tsx`.
Tests: `apps/api/tests/cam-extra.test.ts` (paths traced from the code and checked against the model), `lib/camExtra.test.ts`, `tests/camByHandExtra.test.tsx`.

- **THREAD_MILL.** Tool centre on a helix of radius (D - tool) / 2 inside; (D - 1.2269 P + tool) / 2 outside (ISO external minor diameter d3 = d - 1.2269 P; internal minor D1 = D - 1.0825 P, used to refuse holes too small). One pitch of rise per turn, written as quarter arcs G02/G03 with Z. Climb inside is G03, outside G02; a right-hand thread rises with G03 and falls with G02 (a left-hand one the reverse); conventional reverses the turn. Lead-in and lead-out are arcs, tangent to the helix. The feed given is on the cutting edge and is scaled by centre radius / edge radius. A thread through a hole starts one pitch under the far face. A multi-tooth cutter makes the length in one turn and is refused if its cutting length is less than the thread. Refused: hole smaller than the minor diameter, cutter not fitting (0.2 mm each side), thread longer than the hole, less than one pitch of room in a blind hole, mouth not open yet.
- **DEEP_DRILL.** Fanuc G83 (full retract to R each peck) or G73 (short retract, set by the control) with Q = peck. Siemens: pecks written out as plain moves (CYCLE83 parameters were not confirmed from a primary source, so it is not used). Refused when depth / diameter is above the setting (defaults 8 plain, 30 coolant-through: shop settings, not published limits). Notes ask for a guide hole above 5 diameters. No gun-drill pilot rules are made.
- **REST.** For a closed pocket milled earlier in the list by a bigger end mill: the bigger cutter's centre may be anywhere at least Rb from every wall; the smaller cutter walks its own wall loop and is kept only where its disc reaches metal farther than Rb from every such centre (about 0.2 mm resolution), widened by the big radius so runs start where metal is already clear. Every path point is checked inside the pocket and at least the cutter radius from every wall; otherwise nothing is made.
- **ENGRAVE.** Single-stroke text (A-Z, 0-9, space, - . / :) at a start point, height, angle and depth, on the outer face of a block side or a milled pocket floor. Refused if any stroke runs off the face, over a hole or pocket opening, or off the floor, if the tip is wider than height / 8.
- **Climb / conventional.** Global option `conventional` (off = what the module always wrote, byte for byte). Climb with a clockwise spindle goes counter clockwise round a pocket; conventional reverses pocket, contour and chamfer loops. Face milling, drilling and 3D roughing are not affected.

Sources: Beckhoff and Siemens helical interpolation pages (G02/G03 with a third axis gives a helix; TURN= exists on Siemens, not used); Machining Doctor thread milling example (approach arc, helix with Z = pitch, exit; page itself returned 403, taken from search summary); ISCAR thread milling catalogue pages (arc approach, radial passes); makeitfrommetal.com G73 vs G83 (G73 short retract, G83 full retract to R, Q about at most 1 x D, G83 for depth 4 x D and more); Autodesk Fusion cut-direction help (inner contours counter clockwise, outer clockwise for climb); PTC Creo thread milling (internal uses major, external minor diameter). Not confirmed and so not used: Siemens CYCLE83 parameter meanings, any published radial-compensation formula (the radii above are plain geometry), Siemens thread-mill syntax. Not proven on a machine; check on the control's graphics.

### Milling options: helical entry, lead-in / lead-out, G41 / G42, trochoidal slots (VMC, by hand, milling only)
Code: `millOptions.ts` (pure geometry), small hooks in `mill.ts` (`ByHandOp.opts`, `play`) and `manual.ts`, schema fields in `cam.validation.ts` (`entry`, `helixDia`, `helixAngle`, `lead`, `leadSize`, `comp`, `compNo`, `trochoidal`). UI: By hand, Milling, "Advanced milling" (`ByHandMillOptions.tsx`). Tests: `apps/api/tests/cam-mill-options.test.ts` (the program is read back like `cutCheck` in `cam.test.ts`: cutter edge against the walls, floor, low rapids, plus compensation as the control applies it), `lib/camWorkspace.test.ts`. All off by default: with every option off the program is byte for byte what it was (tested). Not proven on a machine.

- **Helical entry** (closed pockets, replaces the ramp along a roughing row). The row with the most room goes first, then outward; a row beside one already cut at that height is reached by a move at depth (no entry). The ring is a circle of cutter-centre radius `rho` (path � set, default 0.6 of the cutter; smallest 0.3 of the cutter) that keeps the cutter edge at least the finishing allowance from every wall and island, checked from the outline; descent angle 1 to 10 degrees (default 3), written as half circles G03 / G02 with Z, then one flat circle. If no row has a ring that fits, or the turns would be more than 40, that row is ramped as before and the note on the Code step says so. Steps and open slots are not changed (they already enter from the open side).
- **Lead-in / lead-out** (arc or line, finish walls of closed pockets). Arc: quarter circle tangent to the wall pass, centre on the cleared side. Line: 45 degrees to the wall. Size given (default half the cutter, at least 1 mm), tried again at half and a quarter; every point must keep the cutter edge on or off the wall (never inside it), and the point where the cutter comes down must keep the finishing allowance. A wall with no room is cut with the old short straight and a note. Not for steps and open slots.
- **Cutter compensation G41 / G42** (option, default off). The wall itself is programmed, G41 for climb (cutter left of the wall), G42 for conventional. The start-up is `G01 G41 D<n> X Y` on the lead-in line and the cancel is `G01 G40 X Y` on the lead-out line, both straight; an arc lead with compensation is refused ("must start on a straight move"), and so is a line too short for the cutter: its length times sin 45 must exceed the cutter radius plus 0.1 mm, so the cutter's centre at the start-up point is already clear of the wall. D defaults to the tool number. Fanuc: D is the radius offset register, Siemens: D is the cutting edge in the tool table; the same words are written for both (`G41`/`G42`/`G40` and `D`), not checked against a controller manual. The note asks for the cutter radius in that offset. Used on the finish walls of closed pockets only; roughing keeps the centre on the path. Inside corners of the wall are never smaller than the cutter radius (a pocket where they are gets no path at all, as before).
- **Trochoidal clearing** (option for slots). A closed pocket with one outline and no island, at least 2.5 times longer than wide, along X or Y, whose room for the cutter centre (slot width less twice the radius and allowance) gives loops of radius at most 0.9 of the cutter radius. Loops of that radius on the slot's middle line, advancing 0.15 of the cutter diameter per loop (counter clockwise for climb, clockwise for conventional), first loop reached by a helix, rest linked along the loop edge; each loop is checked point by point against the outline. Wider slots, narrower slots, short pockets, pockets with islands, contour-only operations: the normal passes are cut and a note says why. Not done: several lanes of loops for wide slots, curved or diagonal slots, a changing engagement angle.
- **T-slot and dovetail: not done.** The pocket data holds a prismatic closed outline with a flat floor; an undercut or angled wall is not in it, so there is nothing to program from and no way to prove the cutter clear of the part. They need a model with undercut faces read and a T-slot / dovetail cutter in the tool library.
### Planar milling: contour on free edges, boundary face milling, flat-floor cleanup (VMC, by hand)
Code: `planar.ts` (pure geometry and the program lines; `planarKinds.ts` holds the names so `extra.ts` can read them while the two files import each other), `extra.ts` (dispatch), `manual.ts` (edge ids in the picking list), `cam.validation.ts` (`planar` object). UI: `ByHandPlanar.tsx` (group "Planar milling" in the operation editor), `camPlanar.ts`. Tests: `tests/cam-planar.test.ts`, `camPlanar.test.ts`. Not proven on a machine; the paths are checked against the model, not against a controller.

- **Edges you can pick (`E0`, `E1` ...).** Listed with the holes and pockets, chosen from the list under the model (there are no faces to click for them yet). The block outline of side A and of side B come first (`E0`, `E1`), then every wall of a step or open slot and every boss that stands all round, in pocket order. The outline is the **bounding rectangle** of the model: it is right for a block, wrong for a part with a cut-away outer wall, so use it only for a block-shaped part. Every edge has exactly one open side (the left of its direction, where the cutter runs); the other side is the finished part.
- **PLAN_CONTOUR.** Profile milling along the chosen edges. `planar.edgeSide` INSIDE / OUTSIDE is checked against the model and refused if it names the finished side ("can only be cut on its outside ..."); left out, the open side is used. `wallStock` and `floorStock` are separate: rough passes at cutter radius + wall stock, then (`finishPass`) one on size; the passes stop `floorStock` above the floor of the step or boss. Depth passes by the step-down. Every point of every pass is checked against the metal that stays (`metalClearance`, the same test the open-slot path uses) and the operation is refused where the cutter would touch it, or a cutter cannot follow the corners. `lead` (ARC or LINE) and `leadSize` give a lead-in and lead-out kept in free space (tried at half and a quarter of the size, then a plunge on the path with a note); an open edge without a lead runs on a cutter radius + 1 mm past both ends where clear. Climb is the direction of the edge, conventional the other way (the per-side direction setting). **Part outline:** the blank is not in the model, so `margin` (how much bigger the blank is than the part) and `cutDepth` are typed; it is refused when the margin is not bigger than the wall stock, or bigger than one cutter width beyond it ("rough the rest first"). No G41 / G42 here: the centre of the cutter is on the path. The open side must already be clear or the cutter plunges into stock there at a third of the feed: use a centre-cutting end mill.
- **PLAN_FACE.** Faces inside a boundary: `planar.boundary` (3 to 60 typed corners, X Y from the work zero, with `side` and `stock` from the outer face) or one boss edge (its top is faced; refused when the stock reaches the plate beside it). Pattern `ZIG` (rows all one way, lift between), `ZIGZAG` (rows alternate, joined at the cut where the join is clear), `OFFSET` (loops from the outside in; one loop first at one radius inside). **The cutter disc is the test:** a centre point is allowed only if every point of the disc outside the boundary is air (outside the block, or open space over a pocket floor / step floor that is below the cut and not part of the standing metal). With metal beside the boundary the centre stays one radius inside; with air the rows reach the boundary. `overrun` runs the centre past both ends of a row; where that would put the disc into metal that stays the operation is **refused** with the place and the largest overrun that is safe there (it is never shortened silently). The offset pattern takes no overrun. The area of the boundary the round cutter cannot reach (sharp corners) is estimated on a grid and reported as left uncut. Zig-zag is climb on one row and conventional on the next, said in the note.
- **FLOOR_CLEAN.** Finishes only the flat floor of picked pockets (closed pockets and steps) after they were milled earlier in the list: the roughing is to have left `floorStock` on the floor, which the operation trusts (it cannot see stock). Rows across the floor and one pass round the floor edge, kept `wallStock` (default the setup's allowance) off the walls, cut from the layer's top down to the floor in steps no deeper than the step-down. Refused for a pocket that was not milled earlier, a through opening (no floor) and a cutter that does not fit. Out-of-reach floor of a step is reported.
- **Corner rounding (`cornerRound`).** On the contour and floor-clean outline passes, a sharp internal corner of the cutter-centre path (two straight pieces turning toward the open side) is replaced by a tangent arc of that radius. The path moves away from the walls at those corners, never toward them, so the cutter is never closer than before; a little metal stays in each corner. A corner whose pieces are shorter than twice the tangent length stays sharp and is counted in the notes. It is not applied to the older MILL operation.
- **Separate wall and floor allowance.** Only in these operations. The older milling operation still has one allowance (`mill.allowance`, left on walls and floor alike).
- **Non-cutting moves (`engage`, `retract`, `clearance`).** `engage`: feed starts this far above the surface it is about to cut (default 1 mm; for the second level on, above the previous level of the same hole, never above metal). `retract`: the plane, in mm over the outer face (default 2, at least 1), to which the cutter lifts and across which it moves between passes. `clearance`: a height above Z0 (default retract + 5 mm, at most the side's safe height) used between edges and at the end. A clearance below the retract plane or above the safe height is refused. Not set by operation for any other kind of operation.
- **Not done here.** Edges cannot be clicked on the 3D view; a part outline that is not the bounding rectangle; contour on a curved edge of a non-prismatic wall (only the prismatic open chains of the pocket finder are edges); tool-side compensation G41 / G42; leaving different wall stock on different edges; the `Mill` operation's own allowance; any check of a chuck, vice or clamp in the way of the outline contour.

### Back boring, gun drilling, pattern / mirror, order, per-side setup, tool life, cycle time (VMC, by hand)
Code: `holeExtra.ts` (back boring, gun drilling), `transform.ts` (pattern, mirror, order: pure functions on part data), `sideSetup.ts` (safe height and direction per side), `codeTime.ts` (reads a finished program for cutting minutes and cycle time), `handReport.ts` (puts them on the programs). UI: `ByHand.tsx`, `ByHandMore.tsx`, `lib/camHandMore.ts`. Tests: `apps/api/tests/cam-hand-more.test.ts`, `apps/web/src/lib/camHandMore.test.ts`. None of it is proven on a machine.

- **BACK_BORE (Fanuc only).** `G98 G87 X Y Z R Q P F`: the bar goes down through the hole already there (`preDia`), is shifted by Q, cuts upward from R (the clearance below the lowest face, default 5 mm) to Z (the hole's top). Checked from the geometry: the cutter turned away must pass the small hole (Q at least (D - preDia) / 2 + 0.2) and the bar with its shift must fit (bar / 2 + Q at most preDia / 2 - 0.2). Q is worked out when left empty. Refused in words: Siemens, Haas (its G87 is a different cycle, bore in and manual retract; its back bore is G77), Mitsubishi (shift word depends on a parameter), Heidenhain; blind holes; a bar or shift that does not fit; a hole whose face is not open yet. The direction of the shift comes from a control parameter (not checked), and the part must have room under it for the bar: both are in the notes. The G87 meaning (R is the low point, Z the high point, cut upward) is from general Fanuc knowledge, no primary manual was read for this.
- **GUN_DRILL.** A coolant-through single-flute drill, written as a peck cycle with long pecks (default 3 diameters, never less than 1 diameter): Fanuc G83, Siemens written-out pecks. Its own limits (settings `gunDrill`: smallest and biggest diameter, deepest hole in diameters; defaults 2 mm, 30 mm, 100 diameters are shop settings, not published figures). Refused: outside the diameter range, too deep, a flat-bottom blind hole (a gun drill leaves a point), a peck under one diameter, a face not yet open. Notes ask for coolant through the spindle and a pilot hole or guide bush.
- **Pattern / mirror.** On any operation with picked holes or pockets: `transform.pattern` (LINEAR: count, dx, dy; CIRCULAR: count, step in degrees, centre) and / or `transform.mirror` (X: Y becomes -Y, Y: X becomes -X, XY: four corners), all about the work zero as seen from the side. `transformFeatures` copies the features into the part data after the zero has been applied (same idea as `shiftPart`) and the operation cuts the originals and the copies. A mirror turns pocket loops round so they stay counter-clockwise and keeps every arc's direction. Copies that land on a feature of the model are not made twice. Refused: outside the block, on another hole, inside another pocket, open steps and slots, face milling, engraving, external threads, a bad pattern (fewer than 2 places, no step, more than a full circle). The copies are not in the 3D model: the notes say so.
- **Order.** `features` keeps the order given (the screen has up / down for the chosen features). `order: 'NEAREST'` goes to the nearest feature not yet cut, from X0 Y0 on each side (a short route, not the shortest). The same feature twice in one operation is refused.
- **Safe height and direction per side.** `mill.safeBy {A, B}` (5 to 500 mm above Z0) and `mill.directionBy {A, B}` (CLIMB or CONVENTIONAL, for pockets and contours). Which face is up is fixed by the model (side B is the part turned over about X), so only the height and the direction are chosen. The existing rule that the safe height must clear metal above a raised Z0 is checked per side. A setting for a side that has no operation is noted. Thread milling keeps its own climb / conventional choice.
- **Tool life.** The CAM tool library has a new field, `life_minutes` (cutting minutes; migration `0126`). The By hand screen sends the life of the library tool picked for each tool number (`toolLife`). The cutting minutes of each tool are counted from the generated program text (G01, G02 / G03 and the feed part of the drilling cycles at the feed written, rapids not counted) and added over both sides; the answer has `toolUse` (ok, near at 80 % of what is left, over when more than is left, unknown with no life) and over / near tools put a note in the programs that use them. `usedMin` (minutes already cut) can be sent, but no screen keeps it yet. The tool master's own life (hours or pieces, used for costing) is a different number and is not read.
- **Cycle time from machine limits.** `mill.machine {maxFeed, rapidRate, toolChangeSec}` (all three or none). With it, each program gets `time` (cutting, rapid, tool change, dwell, total) and `minutes` becomes the total; the old estimate stays in `time.estimateMin`. Feed is capped at the machine's maximum, rapids are 3D distance over one rapid rate (a real machine moves each axis at its own rate, so this is a little slow or fast), a tool change is the fixed time, dwell is read from P (milliseconds) of the cycles. Cycle retracts are modelled (G83 leaves and re-enters after each peck; G87 goes down to R and back). Lines not read (Siemens CYCLE calls, a G83 without Q) are counted and said in the notes, and the time is then a little short. Without machine limits nothing changes.

### Propose operations, operation navigator, switch an operation off (VMC, by hand)
Code: `apps/api/src/modules/cam/proposeOps.ts` (pure), `POST /cam/models/:revId/propose` (`cam.service.ts proposeByLibrary`, same `cam.view` permission as `/manual`, changes nothing), `apps/web/src/lib/camNavigator.ts`, `pages/cam/ByHandPropose.tsx`, `pages/cam/OperationNavigator.tsx`. Tests: `apps/api/tests/cam-propose.test.ts`, `apps/web/src/lib/camNavigator.test.ts`. None of it is proven on a machine or on a real company's tool library.

- **Propose operations** (fold on the Operations step). For the picked holes and pockets, or all of them when none is picked, and a work material, it builds an ordered list and shows it with the reason and the library tool for each; only **Add these operations** puts it at the end of the by-hand list. No code is made. Order: spot drill (all drilled holes), one drill per hole size (smallest first), counterbores and holes too big to drill (circled with an end mill, only from 8 mm up and at most 75 % of the hole), pocket clearing then a second wall pass, taps, countersink / chamfer from hole notes, then an edge break on the pocket edges.
- **Tool choice** is from the CAM tool library (`toolLibrary.ts`): a drill within 0.05 mm of the hole; the largest end mill up to 60 % of the pocket's narrower outline-box side; a tap within 0.1 mm of the thread size; the first of them that passes the library's own checks (reach, size). Speed and feed come from `suggest()` with the material group's cutting data. Without cutting data for the material the tool is still proposed, with the library's warning and no speed. Library tool numbers are kept when free, otherwise the next free number, never one already used in the list.
- **Hole notes.** The model has no thread or tolerance notes, so the person may type the drawing's note per hole: `M8x1.25`, `M10 LH`, `1/4-20`, `H7`, `C0.5`, `countersink`. The thread table is the one on the screen (M5 to M20, some UNC).
- **Refused or left out, in plain words** (listed under the proposal): no library drill of that size; drill sticks out too short; a pocket that no end mill within 60 % of its width fits, or no end mills at all; a thread not in the table or no tap of it in the library; radial and angled holes; no spot drill (a DRILL whose name or notes say "spot" or "centre"), no chamfer tool: noted, rest still proposed. **Tapping a hole the model shows at the full thread size is refused** (and so is reaming): the by-hand DRILL cuts the size shown on the model, so the tap or reamer would have nothing to cut. The person draws the hole at the tap drill size or programs it by hand. Reaming gets the spot drill only.
- **Known limits.** Pocket width is the narrower side of the outline's box (an L-shaped pocket is wider than its narrow arm); inside corner radii are not checked; stock left for finishing is not set; the edge break of 0.5 mm is an assumption, not read from a drawing (set 0 to leave it out); a chamfer or countersink tool is taken to be 90 degrees; holder length is not read (only the holder's top speed).
- **Navigator.** The operation list can be shown in program order (move, remove), by tool (one group per tool, smallest number first) or by feature (each hole or pocket with all work on it, an operation under every feature it cuts). The line under the tabs says how many tool changes the program has (one each time the tool differs from the one before, the first load counted, switched-off operations skipped) and how few it could have if each tool's work were done together. The list is never reordered for you: drilling must come before tapping.
- **Switch off.** The eye button on an operation keeps it in the list and in saved lists (`suppressed: true`) but leaves it out of the program. The server skips it before anything is checked or made (`cam.service.ts`, `manualPrograms`). Operation numbers in error messages count only the operations that are on. With every operation off the screen disables **Make code** and the server refuses in words.

### Parting off and live tooling (lathe, by hand)
Two optional blocks, both **off** until switched on in the options above the step list (kept in this browser). With them
off the programs are byte for byte what they were.

- **PART_OFF**: a parting tool of the width you set, its offset on the PART SIDE corner. It cuts at Z = finished length
  (+ the length you leave on), in at the feed you set, slower inside a radius near the centre, in pecks (backing out a
  set distance) when the cut is deeper than 3 × the blade width, then out to clear and Z10. Optional 45° chamfer of
  the back corner (only when the outside there is turned already and level over the chamfer) and optional part catcher
  M-codes (out before the cut, back after it). It is the last step: the code refuses any step placed after it, and
  refuses a cut deeper than the blade's reach (set it from the real blade). It is made at end B unless you choose A.
- **LIVE_AXIAL / LIVE_RADIAL**: holes of the model made with a driven tool and the C axis: axial holes off the axis at their
  C angle and radius (from the face of their end), radial holes at end A (C angle, Z from the face, fed in from the stock
  diameter). Plain G00 / G01 blocks in G98, chip-break pecks in deep holes: no canned-cycle unit (G83 / G87, G12.1
  polar interpolation) is guessed. The live drill is one diameter (yours, or the most common hole); the other holes are
  listed, not made. Holes on the axis, angled holes and radial holes that would pass the axis are listed, not made.
  **Every M-code is the machine builder's** (engage live tool / C axis, live tool on, stop, release; clamp optional):
  none has a default and the code is refused while a needed one is empty. They must come after the finished outside and
  before parting off.

Not proven on a machine. The simulator draws the live moves at their C angle (see "What the reader follows") but does not draw the live tool. Check the C direction, the
live tool's offsets and the clearance of the jaws on the control's graphics first.

### Face grooves, undercuts, drilling and work zero (lathe, by hand)
All four are **off** until chosen in the options above the step list; off, the programs are byte for byte what they were (test).

- **FACE_GROOVE**: axial grooves in an end face. The model does not carry them, so you list them (end, outer diameter, width,
  depth) and the face grooving blade (width, smallest and largest diameter its curve fits, reach, feed, peck). Plain G00 / G01
  pecks, offset on the blade's OUTER diameter corner. Refused: narrower than the blade, deeper than the reach, a diameter
  the blade's curve does not fit, through the back of the part, less than 0.5 mm of metal to the outside or the bore. Must come
  after the finishing of the end.
- **PROFILE_OD / PROFILE_BORE** (undercuts, angled or rounded walls): the recesses reported as "not cut" before. The tool is the
  grooving tool of the settings (width, your insert corner radius). For every position of the blade the lowest tip that keeps the
  model whole is found (it cannot go lower than the highest metal under its width, nor sharper than its corner radius); a rough
  plunge pass leaves 0.15 mm, then one finishing pass follows that surface. Refused (and said): metal the tool would leave above
  your allowance, a recess deeper than the reach, a recess running past what that clamping turns, a bore too small. In a half
  section a wall cannot overhang, so only footprint and corner radius limit the tool. A test reads the finishing pass back
  from the code and checks it never cuts the model and leaves under the allowance.
- **CENTRE_DRILL / DRILL**: on the turning centre line, after rough face and before the boring that starts from the hole. Drill
  diameter is yours, else the pre-hole of the settings; refused if smaller than that pre-hole, too big for the bore, or a centre
  drill bigger than the hole. Peck cycle: `G74 R<back off>` then `G74 Z.. Q<peck in 0.001 mm> F..` (two-line form with X and P
  left out, Z only), or plain pecks. **G83 is refused**: on a lathe it is the C axis front drilling cycle and its form was not
  confirmed. A hole drilled through at end A is not drilled again at B.
- **Work zero**: per end, Z0 on the finished face (as always), the stock face, or a plane N mm inside the part, plus a work
  offset word G54 to G59 written at the head. Done by shifting every Z word as it is made (the part data are not edited by text
  replacement; a test shows every Z of a program with everything on moves by exactly the shift, and times and deviation do not
  change). **G50 is refused**: it could not be confirmed (secondary sources conflict, and G50 also is the speed limit word here).
  X0 stays on the axis. Set the offset on the machine to the Z0 the program header says.

Sources read (web): ENCY CAM manual page "Peck grooving / drilling cycle" (docs.encycam.com/ENCY/2/en/10204.html): the grooving
cycle is Fanuc G74 / G75, and with X(U) and P left out the cycle works along Z only and is used for drilling. A Fanuc 0i-TC
manual excerpt (B-64114EN, via Scribd): G74 R(e); G74 X(U) Z(W) P(di) Q(dk) R(dd) F(f), P and Q unsigned, in 0.001 mm. Sandvik
Coromant "Face grooving" (sandvik.coromant.com/en-us/knowledge/parting-and-grooving/face-grooving): the groove's bending
radius sets the tool's curve (a tool for a larger diameter is straighter and stiffer), tools are chosen for a diameter range
(first cut diameter), choose the shortest cutting depth, the widest blade that fits; CoroCut QF listing: minimum first cut
diameter 30 mm, max depth 50 mm. Haas documents list G83 front drilling as live tooling (axial) with C positions: used only to
decide to refuse G83. Not obtained: the Fanuc 0i-T operator's manual itself (not reachable by search), Iscar and Kennametal
undercut tool pages, real clearance angles of undercut inserts (the code therefore uses the footprint and the corner radius
you enter, not a clearance angle), a confirmed Fanuc G50 work shift form.

### Lathe G83 and G50: researched again, still refused
Read this time (secondary only; the Fanuc manuals B-64304EN / B-64484EN on fanuc.com or Scribd could not be fetched: Scribd gave the
title page, pdfcoffee reset the connection, dokumen.tips and cnczone attachments refused):
- **G83 on a Fanuc lathe is the live-tool front drilling cycle** on the X and C axes with Z as the drilling axis: format
  `G83 X(U)_ C(H)_ Z(W)_ R_ Q_ P_ F_ K_ M_` with M the C-axis clamp code; example `G00 X50.0 C0.0 ;` then `G83 Z-40.0 R-5.0 P500 F5.0 M31 ;`; cancel with G80;
  whether it pecks fully or by high-speed peck is parameter 5101 bit 2 (search summary of the Fanuc 0i-TD / B-64304EN text on Scribd:
  https://www.scribd.com/document/717588462/FANUC-0i-TD-User-s-manual and https://www.scribd.com/doc/237892504/64304EN-1-01-Users-Manual,
  the second page text itself could not be read). The machine must have the C axis and the option.
- **G50 in Fanuc T-series G-code system A** is both `G50 S_` (maximum spindle speed) and `G50 X_ Z_` (coordinate system setting); in systems B and C the
  words are G92 (https://industrialmonitordirect.com/blogs/knowledgebase/fanuc-g-code-systems-a-vs-b-vs-c-configuration-guide, a knowledge-base article, not the manual;
  its claim that G50 S writes parameter 3741 is unverified). Haas uses G50 S only as the speed limit. Which system a control uses is parameter 3401 bit 0 (same article).
- G10 L2 (work offset data) and G54 to G59 on lathes: no lathe manual page was read; written as offered by the milling manuals only.

No primary manual page was read, and the live-tool form depends on the machine option and its M-codes, so **the generator still refuses G83 and G50**, as before.
What a change would need: for G83, an operator's manual page (or the shop's own working program) with the form of the machine; for G50 shift, which G-code system the
shop's control uses (parameter 3401). Then `lathe.ts` could write `G83 Z.. R.. Q.. F..` at each C position (the simulator already reads that form) and the work shift as
`G50 X.. Z..` or `G10`. `lathe.ts` was not changed.

## Not done
Undercuts the tool cannot reach (reported), grooves narrower or deeper than the tool, lathe G83 / G50, face grooves not listed by hand,
steps on turned parts, pockets with angled or rounded floors, 3D surfaces, 5-axis, G12.1 polar milling and canned live-tool cycles, countersinks of another angle
than 90° and chamfers at the far end of a hole (said; 90° ones at the drilled end are cut, `Hole.csink`), angled holes (listed only), collision check with chuck, jaws, clamps or fixtures. Which holes are tapped and which diameters are

steps on turned parts, pockets with angled or rounded floors, free-form (spline) surfaces, simultaneous 4th / 5th axis,
collision check with chuck, jaws, clamps or fixtures. Angled holes and tilted pockets: see 3+2 below. Which holes are tapped and which diameters are
threads is chosen by the person: the model does not carry it.

Safety rules in the code: every pocket path is checked point by point against the walls; a drill feeds in from above
the whole part unless its own face is certainly open.

**Every program must be checked on the control's graphics and dry run before cutting.**

## Machine library, machine check, machining cost and probing (VMC)

Machine tool definitions, a price of the program, and probing, built from what the shop types in. None of it has been run on a real machine
or looked at in a browser; the pure rules are unit-tested (`apps/api/tests/cam-machine.test.ts`, `apps/web/src/lib/camMachine.test.ts`).

**Machine library** (`cam_machines`, API `/cam/machines`, `cam.view` to read, `cam.use` to change, staff only; a machine is switched off, never deleted, with an audit entry).
A machine has a name, the control, X / Y / Z travel (mm), whether its position display runs from 0 to minus or to plus, highest spindle speed, highest cutting
feed, rapid rate, time of one tool change, tool pockets, rotary axes (none, A, B, A and B) and, optionally, a machine type. It is managed in the Code step, in the folded
panel **Machine check, time and cost** of every milling program (Add a machine, Change this machine). No machine is delivered ready made: every number is typed by the shop.

**Machine check** (`machineCheck.ts`, `POST /cam/machines/:id/review`). The program's moves are read from its text and measured from work zero. The travel can only be
checked when the person types the **machine position of the work offset**: move the tool to work zero and read X, Y, Z on the machine position screen. Without it
the check says plainly that the travel was not checked, and it does not pass. With it, every X, Y and Z (also the Z and R of drilling cycles) must lie inside the
travel; a refusal names the axis, the line and how many mm it is past the end. Also refused: a speed word above the machine's highest rpm, a feed above its highest
cutting feed, more different tools than tool pockets, an A or B move on a machine without that axis. Warned: several work offsets in one program (only one zero is
checked), G92 / G10, incremental moves (G91, not followed), a tool number above the pocket count. Not read, and told: Siemens CYCLE calls, macro lines, the swing of an
arc between its end points (only end points are tested), constant surface speed and feed per revolution (not compared). Lathe programs are not checked.

**Machining cost** (internal). The time is read back from the program with the machine's own feed limit, rapid rate and tool change time (the same reader as the
cycle time above): cutting + rapid + tool change (+ dwell) minutes. The price is that time times the hour rate of the machine's **machine type** as quotes use it
(`getMachineTypeRates`: a fixed rate of the type, else the average of its rated machines; the rate carries the machine costs and the Finance, Shop costs share). Nothing is invented:
a machine with no machine type, or a type with no rate, shows the minutes and says "No cost" with what to set. The cost leaves out material, tools and setup. It is
shown only on the Code step (and on the setup sheet when its box is ticked), which is for staff; the review route is behind `authenticate` and `requireInternal`.

**Probing** (`probing.ts`, `POST /cam/machines/probing`). We do not know any control's probe macros, so none is written. For each routine (find a corner, a bore centre, a boss
centre) the person types the macro call lines of their own machine with `{X} {Y} {Z} {D}` where our numbers go; the approximate position and diameter are typed too. The
lines are put, as typed (capitals), right after the first work offset line, between two marker comments. A template that is empty, uses another placeholder, needs a
number that was not given, or looks like a program start (% or an O number) is refused, and so is a program with no G54 to G59 line. The panel shows a red warning that these are the
shop's own words, that CAM has not checked them or the probe's moves, and that they must be proved with the tool and probe raised. The machine check skips the lines
between the markers. The templates are kept in this browser only. Not done: probing cycles of our own, tool setting, writing the measured value into the offset,
in-process probing, and any check that the probe path is clear of the part.

**Setup sheet.** On the NC program page the setup sheet's toolbar has a Machine choice with the machine position of the work offset: the sheet then prints a
**Machine check** paragraph (inside the limits or not, the reach from work zero, the time, the refusals and warnings) and, only when "Print the cost" is ticked, the machining cost.
The choice is not saved with the program version.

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

**What the mesh covers.** Planes, cylinders, cones, tori and spheres, and **B-spline / NURBS surfaces** (plain, rational and Bezier
`B_SPLINE_SURFACE_WITH_KNOTS`, read in `step.ts`, evaluated in `surface.nurbs.ts` by Cox-de Boor, ISO 10303-42 layout). A model with
any other free-form face (surface of revolution or extrusion, offset, swept) or any Parasolid free-form face is refused with a plain
message (it would have holes in it, and the clearance checks need the whole model). Give the STEP with these faces, or an STL of the
part (units: mm). Tests: the mesh of four synthetic solids closes (no open edges)
and its volume is within 0.1 to 1.5 % of the exact one (the difference is the flat triangles on round faces).

**Free-form (B-spline) faces.** The surface is cut along adaptive grid lines (a cell is split while its centre, edge midpoints and
diagonal are further than 1.4 times the tolerance from the flat chord; tolerance 0.02 mm for cutting, 0.1 mm for the 3D view). The face's
outline is projected onto the surface (nearest point, then Gauss-Newton) and the patch is trimmed in parameter space with the same
ear-clipper as the other faces, holes included. **Refused with a plain message, never guessed:** an outline point further than
`max(0.02, 1e-4 x size)` from the surface, a patch that wraps round (first and last pole rows coincide), a pole edge collapsed to a
point, an outline that crosses itself. Proven on a synthetic closed body with a B-spline top (my own STEP writer): the mesh stays within
0.02 mm of the true surface (worst measured vertical error 0.013 mm), the volume of the closed bodies agrees within 0.3 % (rational arc
and dome too), a trimmed patch with a hole keeps the hole, and roughing runs on the free-form dome. **Known limit:** the vertices put on
a shared edge by the slicing create hairline T-junctions with the neighbouring plane or cylinder (about 150 open edges on the test body);
the volume and the clearance checks are not affected, but the mesh is not watertight. Not proven: any real CAD file (only my own writer's).

**3D finishing (Z level and scallop).** `surface.finish.ts`, routes `POST /cam/models/:revId/finishing` and `/cam/finishing-stl`.
Ball-nose or bull-nose cutter (corner radius set; a flat end mill is refused). Parts steeper than the slope threshold you set are cut by Z
level (the true waterline of the cutter at each depth, found on the triangles), the rest by raster passes whose step-over comes from the
ridge (scallop) height you choose: `2 (a + sqrt(2 rc h - h^2)) cos(slope)`. A stock to leave can be set. **Gouge protection:** every vertex
of the path, and the stretches between vertices, are checked against the real triangles with an exact checker (distance of the ball to each
triangle); a program with a point inside the part (more than 1e-6 mm at a vertex, more than the path tolerance between vertices) is refused.
The holder (diameter and stick-out) is checked the same way. The exact fitting of the path has a time limit (15 s); past it, the rest of the
path comes from a conservative height field (it never cuts in but may stand up to about 0.3 mm high), and the notes say so. Proven on a
half ball (every point on or outside the true sphere to within the mesh's facet error, and most points resting on it), a stepped block (tops
and walls reached, leave respected), the steep/shallow split, the ridge height on a simulated cusp, the refusals, and the checker against
closed-form cases. Limits: 3-axis only (stock under overhangs stays); vertical entry only; speeds are not adjusted for the ball's effective
diameter; finishing is not applied to the roughing's stock, so air cutting is possible.

**Rest roughing.** `surface.rest.ts`, routes `POST /cam/models/:revId/rest-roughing` and `/cam/rest-roughing-stl`. The first (bigger)
cutter's passes lower a stock height map (0.4 mm cells); the second, smaller cutter keeps only the stretches of its roughing where stock
remains within its reach, entering from air. Proven on a stepped block, a ball and a cone: the second pass removes what the first left and
never leaves the model (a reference stock shrunk by 0.3 mm is used, because the edge of reach is only good to about 0.05 mm). Not proven:
real parts, a machine; the stock map is a height field, so it does not know overhangs.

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
- **True simultaneous 5-axis (moving the rotary axes while cutting) is NOT done.** It needs the machine's kinematics, RTCP / tool-centre-point commands in the control's own syntax, and a collision model of head, table and fixture; none of that can be proven without the machine. There is no 4th-axis wrapping and no blade or impeller work. Finishing of 3D surfaces is 3-axis (above).

## 4th axis (radial holes)

Radial holes on a turned part get their own program (`rotary.ts`): A turns the part so the hole points up, the drill
works from the outside. A hole that crosses the bore is made twice, 180° apart. X0 is the finished face of end A,
Z0 the part's axis. The settings hold the A zero and its direction; check them on the first part (the code cannot
know how the rotary is mounted). Checked on PI-1729: Ø6.35 at A0 / A180 and the tapped pair at A0 / A270 agree with
the shop's own program. Not proven on a machine.

## In the Routing planner

"Plan Process with AI" (Engineering → Drawing) needs the item's 3D model. With one, `cam.plan.ts` makes the machining
steps from CAM, with settings taken from the shop's own data (`routeShop.ts` rules, `routeShop.service.ts` loads them):

| Setting | Comes from | When it is missing |
|---|---|---|
| Which steps CAM programs | the machine type (lathe types, machining-centre types; saw, grinder, radial drill, EDM are not) and whether its machines are CNC | a custom type is read from its code and name |
| Machine type of each setup | the usual CNC lathe / VMC type, a bigger lathe type when the part is wider than the lathes' max turning Ø | — |
| Control (code dialect) | CAM → Machines, else the machine master's controller make (Fanuc, Siemens, Haas, Mitsubishi, Heidenhain ISO) | Fanuc lathe, Siemens VMC, said in the plan |
| Spindle limit, rapid, tool change | the lowest max rpm of that type's machines; CAM → Machines for motion limits | 2500 rpm lathe / 6000 rpm VMC, said |
| 4th axis | CAM → Machines rotary, else the machine master's axis count | unknown: the radial program is kept with a note |
| Cutting data | the work material's ISO group (`materialGroupOf`) → the CAM tool library's median for that group, else the low end of the tool makers' range (HSS-Co drills) | steel (P) assumed, said |
| Stock | the item's stock shape and size (hex and square over their corners), cut length → facing stock per end | the model + 3 mm, said |
| Threads and tapped holes | THREAD dimensions of the primary drawing (metric ISO and UN), matched to a turned diameter or the holes of tap-drill / thread size | not cut, said per thread |
| Setup time | the median of 5 or more recorded setups (job cards) on that machine type | an allowance: 15 / 20 / 30 min + 3 min per tool + 10 min first-off |
| Cycle time | the program's own time read from its code with the machine's limits, plus loading (0.5 min chuck, 1 min vice / rotary) | — |

The AI is told each setup by number, with its program, machine type, time and what it makes (diameters, bores, holes,
threads), and plans the rest around them. **The engineer's instructions come first** (the instruction box of "Re-plan
with AI" and "Plan again"). Joining the two (`engineering/flow/camMerge.ts`):

- Only lathe-type and machining-centre-type steps are replaced; sawing, grinding, radial drilling, outside work and
  inspection stay as planned, in the plan's order (a step after heat treatment stays after it).
- The AI names the CAM setup each step runs (`camSetup`); that step then keeps the plan's name and operation-master
  entry. A step without a number gets CAM's next unused setup of its kind in order, with CAM's name.
- A setup the instructions send elsewhere ("VMC drilling at VM Industries", "turn complete in one setup", "drill on the
  radial drill") stays out of the plan when the AI says why (`camSetupsLeftOut`, or that setup named on the step that
  does the work); the plan says which setup is out and what it would have made. A setup left out without a reason is
  put back, with a note on how to keep it out. A radial-hole clamping the plan left out goes next to its other radial
  clamping (one per hole direction).
- What the plan knew stays on a replaced step: fixture, coolant, finish, checks, the operator's instructions (CAM's
  program notes are added), and the tool-master tools it chose for the same tools (same type; drills, taps, reamers and
  end mills also the same size), so confirming does not add CAM's tools to the tool master again.
- Values the engineer gives are kept (`fromInstructions`): setup and cycle time over the program's estimate; cutting
  data goes into the program itself — CAM is run again with it (a lathe step's speed and feed; a VMC step's drill, tap
  and mill speeds), a value no program takes is said and not used. "4th axis" or "side clampings" for a turned part's
  radial holes (`radialHoles`) and another machine type of the same kind also make CAM run again; the AI's setup
  numbers move onto that run by each setup's key (T1, T2, VA, VB, VR, C1 …, the end of its program number).
- Each diameter, bore, hole and thread dimension moves to the setup whose program makes it, unless the plan gave it to a
  non-CAM step (a ground size stays with the grinder) or the instructions placed it (`fixedDimensionRefs`).
- "Plan again" sends the plan under review back with each step's CAM program and the values the engineer set; CAM is
  made the way that plan has it (its machine types, its radial holes, its cutting data), and times or lathe cutting
  data that differ from what CAM makes (edited in the review or on the saved routing) are kept as the engineer's.

The saved program keeps its control (Fanuc, Siemens, Haas, Mitsubishi, Heidenhain ISO; Heidenhain ISO is saved as `.i`).

On a 3-axis shop the sides of the part get their own clampings (`indexed.ts` → `reclampSetups`): a block's side holes
and closed side pockets, one clamping per side (zero at the left front top corner, setup A's top to the back, holder
Ø40 with the tool 50 mm out checked against the model), and a turned part's radial holes when its machining centres have
no 4th axis, one V-block clamping per angle (X0 end A, Y0 the axis, Z0 the top of the largest diameter). Holes at other
angles need an angle plate or a 5-axis machine: counted, not made.

"Generate NC code" and the setup plan of a machining step also take the setup from the model: the one whose program
number the step carries (so a routing that left setups out or makes the radial holes the other way gets the right one;
a step without one gets CAM's n-th setup of its kind), made for that step's machine type and with the step's own cutting
data (its speed and feed, its tools' speeds) — change them on the step and generate again. Without a
model the planner asks for one; "Plan without a model" gives the old AI estimate with no code. Not proven on a real
routing against a shop's own: check the first plans against a proven job.

## PMI in the model (STEP AP242)

`stepPmi.ts` reads the semantic PMI the designer put on a STEP AP242 model: sizes (diameter, radius, thickness …) tied
to their faces, their values, ± tolerances and ISO 286 fits (limits from `isoFit`), distances, geometric tolerances with
their datum letters. Used for: the lathe code aims at the middle of a PMI tolerance for a diameter the drawing gives none
for (`toleranceTargets.ts`; the drawing always wins and a difference is said); the routing planner reads the PMI as
text. Graphic-only PMI (lines and text) has no values: the planner is told to export semantic PMI. NX `.prt` and
Parasolid files carry no PMI that can be read: in NX export STEP AP242 with semantic PMI. Tested on hand-written AP242
entities following the CAx-IF practice, not yet on an NX / SolidWorks export.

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

### What the reader follows of the newer operations
`apps/web/src/lib/ncSimPrograms.test.ts` feeds it programs written by our own generators (copied as text into
`apps/web/src/lib/fixtures/*.nc`; the API code is not imported) and checks endpoints, notes and stock cut:
- **Thread milling**: G02 / G03 with Z are helices (the Z is spread over the arc); the test checks radius, rise per turn and, on a pre-drilled
  Ø8.5 hole, that the cut volume is about the Ø10 thread and nothing is over-cut.
- **Deep drilling**: G83 (full retract to R), G73 (short retract), Siemens written-out pecks; engraving is many short feed moves (checked at depth and inside the face).
- **Lathe**: G74 peck drilling (`G74 R..` then `G74 Z.. Q..`; Q with no decimal point is 0.001 mm, Haas K is mm), face grooves and profile
  grooves (plain plunge moves), parting off, Haas one-block G71 / G72 with D (the depth of cut on the radius, no retract word).
- **Live tooling (C axis)**: a C word is carried as the move's angle; the point is drawn turned round the axis by C (from the model's X towards
  Y seen from end A, the other way from end B; C zero and direction as in the generator's default, not the shop's live settings), so four holes
  at C 0 / 90 / 180 / 270 show at four places. The live tool is a point; the machine builder's M-codes are not read. Said in the notes.
- **Work zero**: the header `(Z0 = STOCK FACE ..)` or `(Z0 = PLANE n MM IN ..)` moves the program onto the model by the stock allowance
  (stock length minus part length, halved) or by n, so the finished face is still where the model has it. G54 to G59 words are not moves.
  `G10 ...` (offset data) is not a move and its offset is not applied (said). `G50 X Z` (lathe) and `G92 X Y Z` set where the tool is and do not move;
  `G50 S` / `G92 S` is only the speed limit.
- **Heidenhain ISO**: only `G200` / `G201` drilling called by `M99` is drawn (Q200 clearance, Q201 depth, Q202 peck, Q203 surface); an ISO arc, tapping, compensation
  or other cycle is said as not drawn and not guessed. Klartext is not read.
- A lathe G81-G89 with a C word (live tool cycles) is read as front (along Z) or side (along X) drilling and the note says so; our generators do not write it.
Limits shown by the tests: the lathe tool is its nose only, so a bore drilled by a real drill (G74) cuts a thin line; compare therefore
reports the core as material left, not as an error. The dwell P (seconds on Haas, milliseconds on Fanuc) does not change the path and is not read.

## CAM tool library

Screen: **CAM tool library** (menu, under CAM; address `/cam/tool-library`). Seeing it needs `cam.view`, changing it
needs `cam.use`; the super admin can switch it off as the feature `cam.tool-library`.

- It sits **on the tool master** (Master, Tools). A library line is one tool of the master plus what CAM needs:
  type (end mill, drill, tap, reamer, chamfer mill, face mill, turning, grooving, thread), diameter, flutes, corner
  radius, tip diameter, length out of the holder, holder, tool number and offset number, and speed (m/min) with feed
  (per tooth or per revolution) for each ISO material group: P steel, M stainless, K cast iron, N aluminium and
  brass, S heat-resistant, H hardened. Cost and stock stay in the master; nothing is copied. A library line also has a tool life in cutting minutes (the master's life in hours or pieces is a different number, kept for costing); a By hand program warns when it cuts longer than this.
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
holder and insert body (only the nose point, unless a typical holder outline is chosen: see "Lathe tool holder shapes"); cutter and nose compensation; tool deflection; anything smaller than one cell;
the stock left by an earlier setup (each program starts from plain stock); tilted 5-axis tools. A clear result does not prove the
program: prove it out on the machine.

## CAM fixtures and the reference collection

Screen: **CAM fixtures** (menu, under CAM; address `/cam/fixtures`). Seeing it needs `cam.view`, changing it needs `cam.use`;
the super admin can switch it off as the feature `cam.fixtures`. Table `cam_fixtures` (migration 0125).

- A fixture is a lathe chuck, soft jaws, a machine vice, a tool holder or a turret holder with its sizes in mm (outside diameter
  or jaw width, length or thickness, through-hole, jaw height, vice opening, body height, gauge length, flange diameter, highest
  rpm). **Add fixture** offers the reference list first ("Start from the reference list"), or you type your own measured sizes.
  A fixture made from the list keeps the reference id, its source and how far to trust it; if you then change a size the row says
  "Edited by you". Fixtures are switched off, never deleted. Every change is audited.
- API under `/api/v1/cam/fixtures`: `GET /` (`kind`, `search`, `includeInactive`), `GET /reference` (the whole reference collection),
  `POST /` (either `{ fromReference, name? }` or typed sizes), `PUT /:id`.
- `apps/web/src/lib/fixturePresets.ts` turns a fixture into the simulator's assumptions (`FixtureSettings` and `ToolDims` of
  `ncSimStock.ts`): `fixtureToSettings` (chuck, jaws, vice) and `holderToToolDims` (holder diameter and length). A size the fixture
  does not have keeps the simulator's own assumption, and the returned notes say which. Nothing is wired into the simulator panel
  yet because another change is editing the simulator; the functions are tested on their own.
- **Control presets** (`pages/cam/ControlPresets.tsx`, shown inside Live tooling of the lathe options): pick a lathe maker and press
  **Use these codes** to fill the live tool, C axis and part catcher M-code boxes. They are builder defaults: confirm on your machine.
  Only codes the published list gave are filled.

### The reference collection (`apps/api/src/modules/cam/reference/`)

Public, published facts, never copied text or drawings: lathe chucks, soft-jaw serration, vices, steep-taper / HSK / ER holders,
VDI and square-shank turret holders (`fixtures.ts`), standard M-codes per control and builder examples (`controls.ts`), and starting
cutting ranges by ISO group P M K N S H (`cutting.ts`). **Every row has a `source` id** (resolved in `sources.ts`, printed in
`reference/README.md`) and a confidence: high (read on the maker's or standard body's page), medium, low (garbled extract or a typical value).

What the research found and did not find (2026-12):

- Found with real figures: Kitagawa B-208 / B-210 / B-212 / B-215 (size, bore, rpm), Samchully MH-206 to MH-224 (size, bore; some rpm
  columns were scrambled and are marked low), Kurt D688 / D675 / D810 vices, DIN 69871 SK40 and SK50 taper and flange sizes (Haimer,
  cross-checked with Big Daishowa), the HSK-A100 row, ER16 to ER40 collet sizes (Iscar), VDI 30 and 40 collars (Hoffmann), Haas live tool
  M133 / M134 / M135 and parts catcher M35 / M36 / M37 (Haas manual), Okuma M-tool spindle, parts catcher, chuck, tailstock and door
  codes (Okuma list), Mazak INTEGREX III parts catcher M48 / M49 (the same numbers mean something else on Okuma: that is why presets are only examples).
- Not found: chuck thickness for any make; Roehm, SMW, Pratt Burnerd and Bison size tables; Glacern, Roehm, Schunk, Lang and Indian
  vices; soft-jaw heights; VDI 50 collar and BMT55 / BMT65 bolt patterns; Doosan, DMG, Tsugami, Citizen, Star, BFW, Jyoti, Ace and LMW
  M-code lists; the Fanuc, Siemens, Heidenhain and Mitsubishi manuals themselves (not freely linkable: their standard sets are marked
  medium); Haas C-axis engage code. Cutting ranges are conservative typical ranges, with one row read from an Iscar page: the tool
  maker's own catalogue for your grade and cutter is the real source.
- Gauge lengths, nose diameters and rpm of the ER / shrink-fit / end-mill holders are typical catalogue values (low): use the holder's engraving.

## Your shop's program style (post-processor)

CAM settings -> **Program style**: Default (what the module always wrote), **Shop style (PI-1729)** or **Fanuc standard (from public sources)** (Fanuc milling layout and safety lines with sourced rules and options where sources disagree; see `docs/cam-fanuc-style.md`). The style changes only how
the text is written, never a move: `post.ts` reads each program word by word and writes it again. A number keeps its digits
(only "10." / "10.0" / "0.5" / ".5" notation changes); cycle calls such as `CYCLE84(...)`, names and comments are passed through
whole. Tests: Default is byte-for-byte unchanged; restyling twice equals once; no coordinate, feed or tool word changes
(random programs and the real generated ones). Asked for per request with `style: 'SHOP'` (generate, lathe by hand, VMC by hand);
the Routing planner still writes the default style. The hook is `styledPrograms()` in `post.ts`, called in `cam.service.ts`.

What was read: the lathe programs O1729 / O1730 (Fanuc) and the Siemens VMC programs of the NX post for PI-1729.

| Part of the style | Found in the shop's files | Covered by "Shop style" |
|---|---|---|
| Lathe words | no spaces: `G21G40G99`, `G30U0.0W0.0`, `T0808`, `G92S800`, `G96S250M4`, `G0X230.0Z10.0` | yes |
| Lathe numbers | `.0` on every number (`10.0`, `0.0`), leading zero kept | yes |
| Lathe G words | `G0 G1` mostly | yes (G00 -> G0) |
| Lathe program line | `O1729(PI-1729 1ST F)`; second setup O1730 | O number from the drawing number (+1 per end), name glued to O; the name text itself is ours |
| Lathe tool block | `N1(TITLE)` then `G21G40G99`, home, `T`, `G92 S`, `G96 S` | yes, tool titles numbered N1, N2 (never a number a G70-G73 cycle uses) |
| Lathe cycles | `G71 U R`, `G71 P Q U W F` with `N10 / N20`, G72, G70 not used, G75 grooving, `G76 P020000 Q R` + `G76 X Z P Q F` | same words already; our P / Q block numbers (N100 ...) are kept |
| Lathe end | last tool `G30U0.0W0.0` + `M30` with no `M01` before it | yes |
| Coolant | `M7` (some `M07`) on, `M9` off | on-word `M07` (guess: M07 or M7 is a machine matter) |
| Spindle | `M03` or `M4` depending on the tool | NOT changed by the preset (setup-dependent); option `spindleWord` exists |
| Nose radius / corner words | `G41 / G42`, corner `R0.15`, angle `A135.0` inside the contour | NOT done (changes the contour words, not layout) |
| VMC (Siemens) words | `T02 M06`, `G00 G01 G03`, `M03 M08 M05`, `Z60.`, `Y0.0`, `.588` (no zero before the point) | yes |
| VMC numbering | `N1 N2 ...` on every block after the header | yes |
| VMC start-up | `G17 G90 G54 G642 G71 M08`, then `SOFT`, `COMPCAD`, `FFWON` | `G642 SOFT COMPCAD FFWON` lines after our safety line, only in programs that mill (guess: machine options) |
| VMC file header | `;%_N_name_MPF`, `;$ PATH=/_N_MPF_DIR` | yes (name made from the drawing number) |
| VMC end | `G0 Z200`, `M05 M30`, `;3XISLIN`, `M19`, `M30` | NOT in the preset (option `endLines` exists, empty) |
| Tapping on Siemens | `MCALL CYCLE84(...)` with 24 values incl. thread table and `"UNC"` | NOT done (our CYCLE84 has the short form) |
| Drilling | explicit pecks written as G00 / G01 moves, not CYCLE83 | NOT done |
| Next tool call | `Z1.T3` (next tool picked ahead while cutting) | NOT done |
| One file per tool, `ATC.MPF` with `EXTCALL` | yes | NOT done (we write one program per side) |
| Tool comments | `;Tool : MILL-4`, `;Tool Diameter : 4.0`, shop name lines | NOT done |
| Fanuc VMC (G84 or M29, G98, G43 H ...) | no Fanuc milling program in the folder | nothing known: Fanuc milling is left as it was |

Guessed or machine-dependent, check on the first program: M07 vs M7, spindle direction, the Siemens start-up words, the O number rule
(drawing number digits), and that block numbers every line on Siemens suit the control. The shop's program text files are not
in the repository; the tests use small programs written for them.

## Setup sheet with pictures

On the NC program page, tab **Sheets & Release**, the button **Setup sheet** opens the paper the setter works from, full page,
A4, one page per setup of the approved setup plan (one page when there is no plan). **Print / Save as PDF** uses the browser's
print dialog (the print style hides everything but the sheet and breaks the page per setup); nothing is made on the server.

Contents: item, drawing (item's, else the model's), program and version, machine, controller, material, stock size, work offset,
work zero position and how it is measured, clamping, locating surfaces and clamp points (all from the setup plan and setup sheet
data that already existed); two pictures; the tool list; notes and warnings; four sign-off boxes.

- **Pictures** are drawn in the browser by three.js into an off-screen canvas (1200 x 800, white background, PNG data), from the
  model's 3D data and the program's own code: the model from a chosen view (isometric, top, front, right, taken from the work
  frame) with the work zero marked (red dot, X red, Y green, Z blue) and the stock outline (orange box; round stock is shown as the
  box round the bar); and the tool path overview (rapids grey, cuts coloured by tool). The pictures are of the whole program,
  so on a plan with several setups they are the same on every page. No model for the program: the pictures are left out and say so.
- **Tool list**: tool number, description, diameter, stick-out, holder, cutting time and time with rapids per tool. The plan wins;
  the CAM tool library fills holder, stick-out and diameter by tool number; tools the program uses but the plan lacks (and the
  other way round) are marked. The total is the program's cycle time estimate (`lib/gcodeTime`), which includes tool changes.
- **Warnings** are what the program reader noted, the code checks, and the cycle-time warnings, errors first.
- Logic is in `apps/web/src/lib/setupSheet.ts` (unit-tested); pictures in `lib/setupSheetPictures.ts`; the page in
  `components/engineering/SetupSheetPictures.tsx`.

Not done: the drawing revision is not on the sheet (the setup sheet data does not carry it; the box is left to fill in by hand);
per-setup pictures from a different program side; fixtures and jaws are not drawn; nothing here has been looked at in a browser.


## Picking edges and points, and tool shapes in the view

**What it does.** In the exact-model 3D view, "Pick points and edges" makes the mouse snap to the nearest corner, circle centre,
edge midpoint or point on an edge (shown in orange, with the edge lit). A click takes the point; its X Y Z is shown in the part's
machining frame (the `frame` of the shape endpoint). Two points give the distance and its X, Y and Z parts. An edge shows its
length, a circle its radius and diameter. On the By hand screen "Use this point" sends the point to the work zero panel, whose
"Use the picked point" sets X0 Y0 and Z0 there. Maths is in `apps/web/src/lib/camSnap.ts` (tests in `camSnap.test.ts`).
In the NC simulator "Show tool and holder" draws the cutter, shank and holder (`lib/toolShape.ts`, `components/engineering/NcToolShape.ts`)
at the current program line, along the tool axis, red where the clearance check of "Material and clearance" reports a problem on
that line. The check itself is unchanged (`lib/ncSimStock.ts`); the drawing is never bigger than the sizes it checks.
"Material and clearance" can take the sizes from a library tool and its holder (the flute length is not in the library: guessed
as 2.5 diameters).

**How it works, and limits.** The model's face loops become edges: a closed loop that fits a circle (all points within 0.5 % of
one radius) is one circle; other loops are cut into straight runs at corners over 1 degree; an edge shared by two faces is kept once.
Curved edges that are not circles are sampled polylines, so their length is approximate. Snapping projects the candidates to
pixels and compares pixel distances (12 to 14 px), vertices and centres and midpoints before plain edge points, and drops a snap
hidden behind a face. A circle is only recognised as a whole loop (not an arc piece of a longer loop). Not tried in a browser here.

**Sources read for this.**
- Autodesk Platform Services viewer snapper (snap kinds vertex, midpoint, circle centre): https://aps.autodesk.com/node/1752
- Rhino object snaps (midpoint, centre, nearest, snap on proximity): https://docs.mcneel.com/rhino/7/help/en-us/user_interface/object_snaps.htm
- AutoCAD object snaps (nearest, centre, midpoint, endpoint): https://help.autodesk.com/cloudhelp/ENU/AutoCAD-Web-Help/files/Drafting-and-Creating/AutoCAD_Web_Help_Drafting_and_Creating_Osnap_html.html
- Fusion CAM gauge length of holder and tool assembly (gauge line, holder segments, tool projection): https://help.autodesk.com/cloudhelp/ENU/Fusion-CAM/files/MFG-TL-MILL-HOLDER-GAUGE-LINE.htm
- ISO/TS 13399 (simplified 3D tool models; the full text is paid and was not read): https://www.iso.org/standard/60427.html

The sources describe the snap kinds and the gauge-length convention; none gave the screen-distance maths, which is the standard
point-to-segment distance in pixels, written by us.

## Other controls: Haas, Mitsubishi, Heidenhain (ISO mode)

CAM settings -> Control (milling) and Lathe control. The generators still write Fanuc or Siemens text; `dialects.ts` (called from
`styledPrograms()` in `post.ts`) translates the finished Fanuc text, line by line, with a strict reader. A line it does not understand
is not passed on: the request fails with a plain message (HTTP 422). Motion words keep their digits. The only numbers that are computed
are the ones a different cycle form needs, as exact decimal sums (no floating point): the Heidenhain cycle depth (Z minus R), the dwell in
seconds (P milliseconds / 1000) and the Haas thread height K and first cut D (micrometres / 1000). Order: control translation first, then the
shop style (Heidenhain ISO keeps its own layout). Nothing here is proven on a real machine; prove every program out.
Not available for these controls: 3D roughing and 3+2 (Fanuc / Siemens only), the Routing planner (default Fanuc / Siemens).
The simulator (`ncSim.ts`) reads Fanuc / Siemens milling text: Haas and Mitsubishi milling text uses the same canned-cycle words and is read,
tested on a Haas drilling program; the Haas one-block G71 / G72 with D is read; Heidenhain ISO draws G200 / G201 drilling with M99 only (nothing else).

### Sources read (downloaded and read as text, 2026-12)
| Source | Used for |
|---|---|
| Haas "Mill Programming Workbook" (haascnc.com/content/dam/haascnc/en/service/reference/programming-workbooks/mill---programming-workbook.pdf) | G84: "You don't need to start the spindle with M03 ... G84 turns on the spindle", S before the cycle, example `G84 G99 Z-0.65 R0.1 J3 F35.7143` (no M29 anywhere in the workbook); G82 `P0.2` = ".2 of a second" (seconds, not milliseconds); G76 words X Y Z P Q I J R F; "On the HAAS, only one M code may be programmed per block"; programs begin and end with `%`, O number; `T1 M06`, `G43 H01 Z.. M08`, `G28 G91 Z0.`, G81/G83/G85 words as Fanuc; G98 / G99 |
| Haas "Lathe (ST/TL) Programming Workbook" (web.mae.ufl.edu/designlab/TA/Manuals/Haas SL-10 Programming Workbook.pdf) | G50 S = spindle speed limit (G92 is a threading cycle on Haas); one-block `G71 P Q U W D F` (D = depth of cut, no retract word; R1 is only for Yasnac type II), G72 same; G70 `P Q`; G76 `X Z K D A F` (+ P method), K = thread height, D = first pass, A = tool angle, finish allowance Setting 86, last cut Setting 99, chamfer M23 / Settings 95 96; `G28 U0. W0.` home; canned cycles "should not be executed after a tool nose compensation command (G41 or G42)" |
| Mitsubishi "700/70 Series Programming Manual (Lathe System)" IB-1500057F (dl.mitsubishielectric.com/dl/fa/document/manual/cnc/ib1500057/ib1500057f.pdf) | Normal format G70 `A P Q`, G71 `U R` + `P Q U W F`, G72 `W R` + `P Q U W F`, G76 `P(mra) Q(dmin) R(d)` + `X Z R(i) P(k) Q(d) F(l)`: the same words as Fanuc, so the lathe text is unchanged; G30 without P = 2nd reference position; spindle clamp is G50 or G92 depending on the G-code list |
| Mitsubishi "700/70 Series Programming Manual (Machining Center System)" IB-1500072F (dl.mitsubishielectric.com/dl/fa/document/manual/cnc/ib1500072/ib1500072f.pdf) | G81 G82 G83 G85 G98 G99 with Fanuc words; G84 `X Y Z R F P ,R(sync) S`: synchronous or asynchronous tapping depends on `,R` and a control parameter and F is feed or pitch by parameter; G76 / G87 shift is Q or I J K by parameter; dwell P unit by parameters #8112 / #1078; no M29 in the manual |
| Heidenhain "TNC 640 ISO Programming User's Manual" 892909-2C, 10/2023 (content.heidenhain.de/doku/tnc_guide/pdf_files/TNC640/34059x-18/diniso/892909-2C.pdf) | `%NAME G71 *` ... `N99999999 %NAME G71 *` (G71 = mm), `N30 T5 G17 S4500*` tool call, `M99` cycle call, cycle definition `N50 G200 DRILLING` followed by `Qnn=value ;TEXT` lines (no `*`), M0 M1 M3 M5 M8 M9 M30, ISO file type `.I`, comment blocks start with `;`; G54 / G53 is the DATUM SHIFT cycle, G80 resets the working plane, G28 is MIRRORING, G02 / G03 take the circle centre CC from I J |
| Heidenhain "TNC 640 Programming of Machining Cycles" 1303406-22, 10/2022 (content.heidenhain.de/doku/tnc_guide/pdf_files/TNC640/34059x-17/zyklen_bearbeitung/1303406-22.pdf) | G200 DRILLING (Q200 set-up clearance, Q201 depth, Q206 feed, Q202 plunging depth, Q210, Q203 surface coordinate, Q204 2nd clearance, Q211 dwell in seconds, Q395), G201 REAMING (Q208 retraction feed), G207 RIGID TAPPING (Q239 pitch); depth incremental from the surface, must be negative |

### What is written per control
| | Milling | Lathe |
|---|---|---|
| **Haas** | Same as Fanuc, and: no `M29` (the speed `S` stays; G84 / G74 start the spindle), dwell P of G82 / G76 in seconds, `%` ... `%` and O number kept, one M code per block (else refused). Extension `.nc` (a guess) | `G92 S` becomes `G50 S`, `G30` becomes `G28`, `G71 U R` + `G71 P Q U W F` becomes `G71 P Q U W D F` (same for G72; the retract R is dropped and a comment line says so), G76 two-line becomes `G76 X Z K D [A] F` with a comment about Settings 86 / 99 / 95 / 96. Refused: nose compensation (G41 / G42) written before G70 (turn "Nose compensation" off or write the finish pass by hand) |
| **Mitsubishi** | Fanuc text unchanged when it has no tapping, no G76 / G87, and no nonzero dwell. Refused with a message: tapping (G84 / G74 / M29), fine boring, nonzero dwell | Fanuc text unchanged (same words in the manual). G92 / G50 follows the "Spindle limit code" setting; check which one your G-code list uses |
| **Heidenhain ISO** | Drilling only: `%O2000 G71 *`, tool call `T1 G17 S1910`, positions, G81 / G82 / G83 as `G200 DRILLING` with Q parameters (Q203 = R plane, Q200 = 0, Q201 = Z - R, Q204 = start height - R, Q211 = P / 1000), G85 as `G201 REAMING`, `M99` at each hole, `N10` steps, `*` ends. G54 / G43 / G49 / G80 / G21 / G94 / `G91 G28 Z0.` are removed (they mean other things on a TNC; datum comes from the preset, tool length from the tool table with the tool number as H). Extension `.i` | not written |

### Refused on purpose (not confirmed, or different in meaning)
- Heidenhain: tapping (the pitch is not in the Fanuc text), G76 / G73, ISO arcs (I J are the circle centre CC, not incremental), radius compensation (G41 / G42 with D), milling, anything outside plain drilling. Klartext (`BEGIN PGM`, `CYCL DEF`, `TOOL CALL`) is not written at all: ISO mode only. Whether `M6` is needed with a tool call, the workpiece blank (BLK FORM) and the safe retract before a tool change are machine matters and are not written.
- Mitsubishi: tapping, fine boring, dwell (parameters decide the unit or the words).
- Haas: tool nose compensation before a G70 cycle; two M codes in a block; the Haas G71 Type II / pocket form and G73-G75 (not generated by the lathe code anyway).
- Not looked up at all: Haas TSC (`M88` / `M89`) and `G154 P` work offsets (the code uses G54-G59 only), Haas "Next Generation Control" differences newer than the workbooks above (the workbooks are older: check G71 / G76 on your control's G-code help), Mitsubishi M80 / M800, Heidenhain Klartext.
- The Haas pages on haascnc.com blocked automatic download (HTTP 403); only the two workbook PDFs were read. Mitsubishi's .in site gave 404; the dl.mitsubishielectric.com PDFs above were read.

## Manufacturability report (DFM)

`GET /cam/models/:revId/dfm` (cam.view) reviews a model the way a process engineer does before quoting. It is a pure function (`apps/api/src/modules/cam/dfm.ts`) over the features the feature finder reads (holes H0.., pockets P0.., the turned profile) and the item's primary drawing dimensions; it changes nothing. Each finding has a severity (info / warn / risk), a rule name, `where` (H0 / P1 for the viewer to highlight, or PART), a plain-language message, a suggestion, a "why it matters" text and a source. The summary has the number of set-ups (directions A, B and each angled / radial direction), a difficulty from 1 to 5 (risks, warnings, extra set-ups and special tools raise it) and the special tools list.

Web: `pages/cam/DfmReport.tsx` has `DfmReport` (grouped by severity, top 5 shown, reason on expand, `onSelect(featureId)` to select on the model) and `DfmChip` (one small chip for the item page). The UI owner mounts them.

| Rule | Limit used | Source |
|---|---|---|
| Wall thickness | under 0.8 mm: check; under 0.5 mm: risk (0.8 recommended, 0.5 feasible for metals). Tall thin wall (height / thickness over 15): check | Hubs; ratio is a shop rule of thumb |
| Inside corner radius | at least 1/3 of the pocket depth; sharp corners flagged; cutter (twice the radius) longer than 4 x its diameter: check, over 10 x: risk | Hubs |
| Pocket depth to width | over 4 : 1 check, over 10 : 1 risk | Hubs (recommended 4 x, special tools beyond) |
| Hole depth to diameter | over 4 x info (peck), over 10 x gun drill (check), 25 x and over risk | Hubs (4 x recommended, 10 x typical, up to 40 x with special bits) |
| Smallest hole | under 2.5 mm info, under 1 mm check | Hubs |
| Thread length | a hole that is a tap drill size is read as a thread: under 1 x D fits: check; over 3 x D: info (1.5 x D usual, 3 x D recommended in Hubs) | Hubs |
| Hole spacing / edge distance | wall between holes or to the edge under 0.8 mm | Hubs wall rule |
| Floor / hole bottom | under 1 mm left | shop rule |
| Turned L/D | over 4 tailstock, over 8 steady rest (sources vary: 2.5 to 3 : 1 is where support is considered, 3 to 5 : 1 for straight cuts) | shop rule, forum / trade articles |
| Bore L/D | over 4 check, over 8 risk (boring bar bends) | shop rule |
| Grooves | depth over 2 x width, or width under 1.5 mm; internal grooves need a special tool | shop rule |
| Bar stock | smallest standard bar at least 1 mm over the largest diameter (list in `BAR_SIZES`; a typical metric bright-bar list, check your supplier's); info when over 40 % of the outer area is chips | typical bar lists |
| Set-ups | 4 or more directions: check, 6 or more: risk | Hubs (3 to 4 rotations reasonable) |
| Tolerance | the IT grade of each toleranced dimension is computed from its band (upper - lower) and the nominal with the ISO 286-1 table (the one in `drawingNormalize/tolerances.ts`), or read from a fit class (h6, H7). IT7 info; IT6 check (finish allowance or grinding); IT5 and tighter risk | ISO 286-1 |
| Surface finish | Ra 0.8 check, Ra 0.4 and finer risk | Hubs / usual process capability |

Sources read: hubs.com/knowledge-base/how-design-parts-cnc-machining (numeric rules above); a web search for turning L/D guidance (lathe tutorial, DMG MORI and Kennametal rules of thumb quoted in trade articles). The Protolabs guideline page and Sandvik's formula page could not be read (404 / no content), so no Protolabs or Sandvik number is claimed. Machinery's Handbook was not available to read: rules marked "shop rule" are common practice, not a quotation.

Not done: undercuts and T-slots in milled parts are not detected (the feature finder does not read them); thread depth is inferred from the hole size only (the model has no thread data); thin-wall checks for non-turned parts cover pocket-to-pocket and pocket-to-edge only, not wall height between arbitrary faces; free-form faces are not reviewed; the 1 to 5 difficulty is a simple weighted score, not a time estimate.

### Lathe live tooling, part two: flats, slots and tapping (by hand)
Code: `latheLive.ts` (checks and templates), blocks in `lathe.ts` (`LIVE_MILL`, `LIVE_TAP_AXIAL`, `LIVE_TAP_RADIAL`, all kind LIVE, so they must come
after finish outside and before parting off). UI: `LiveMillTap.tsx` (Setup, Lathe extras). Tests: `apps/api/tests/lathe-live2.test.ts`,
`apps/web/tests/camLiveMillTap.test.tsx`. Both are **off** until switched on; off, the programs are byte for byte what they were (test).
Not proven on a machine.

- **Flats and slots (C axis).** You list them (end, C value, from and to in mm from the finished face, floor distance from the axis, slot width);
  the model does not carry them. A radial end mill's end face makes the floor, plain G00 / G01 in G98, stepped in by the pass depth, at the C you
  typed (machine C as typed: no offset or reverse is applied). The M-codes are the live tooling words (engage, release, live tool on, stop; clamp
  optional): none has a default and the code is refused while one is empty. Refused with the numbers: a flat wider than the tool (chord across the
  part must be at least 0.5 mm narrower than the tool: a true wide flat needs a Y axis or polar interpolation, not made); a slot whose width is not the
  tool diameter (within 0.05 mm); shorter than the tool; past the part length; an outside diameter that changes along it; less than 0.3 mm deep, deeper
  than the tool's cutting reach, past the axis; a floor within 0.5 mm of a bore.
- **Live tool tapping (axial and radial face).** You list the holes (face, end, C, distance from axis or from the face, thread diameter and pitch, depth).
  We do **not** know the form of a lathe live-tool tapping cycle on every control, so the cycle line is a template you type from your machine's manual,
  with `{X} {C} {Z} {R} {F} {S}` where our numbers go (for example `G84 X{X} C{C} Z{Z} R{R} F{F}`), plus the cancel word, the M-code that starts the live
  tool for tapping, and optionally rigid tapping on / off M-codes. Only a G-word line with those names is accepted. Refused while any needed word is
  empty. Feed `{F}` is the pitch (G99) or rpm times pitch (G98), your choice; R is written as an absolute position; for an outside hole `{X}` is the floor
  diameter, `{Z}` the position along the part and `{R}` the retract diameter; for an end face hole `{X}` is the hole's position diameter and `{Z}` the depth.
  Confirm each against your manual: that is why they are yours. Refused: the thread not in solid metal (less than 0.5 mm of wall to the outside or the bore),
  a hole too near the axis or an end, a hole where the outside is not one plain diameter, thread shallower than one diameter or past the axis. The holes
  must be drilled first (the tap drill about D - 1.0825 P is in the program comment).
- Saved lists keep these options with the plan; an old list without them loads with both off.

### Lathe bar feed and sub-spindle (by hand)
Code: `latheSub.ts` (checks and blocks), steps `SUB_GRIP`, `SUB_RETRACT`, `BAR_FEED` in `lathe.ts`. UI: `BarSub.tsx` (Setup, Lathe extras). Tests:
`apps/api/tests/lathe-sub.test.ts`, `apps/web/tests/camBarSub.test.tsx`; the simulator reads the generated programs (`lathe_sub_A/B.nc` fixtures).
Both are **off** until switched on; off, programs are byte for byte what they were (test). **Not proven on any machine; every word is the shop's.**

- **Bar feed.** Needs Part off. After the cut: main chuck open, feeder advance M-code (optionally a stock stop tool moved to the stock face), chuck close; or a
  turret bar puller (tool, grip, pull at your feed, release). Advance = face stock + part + length left on + blade width, written in a comment and the notes;
  refused when it is more than your stroke limit, when the bar is shorter than one advance, when any needed M-code is empty, when parting off is off or left out,
  or when bar feed is not the last step. Parts per bar = (bar length - unusable end) / advance, rounded down: an estimate.
- **Sub-spindle.** Order made: sub grips the finished front (orientation, chuck open, sync on, move to the grip position, chuck close), part off at end A,
  sync off and the sub carries the part to your end-B axis value, bar feed last. End B is the normal end-B program with your sub start / stop M-codes instead of
  M03 / M05 and an optional sub speed limit line; its zero is the finished end B face under its own work offset. Axis letter B or V (W refused: it is the
  incremental Z word here). Positions come from the axis value at Z0 and direction you measured.
  Refused with the numbers: part off not on or not at end A; length left on not equal to the stock per side; end B facing needs it; no separate work offsets for A and B;
  jaws reaching within 2 mm of the cut, past the length turned at end A, over a changing diameter or outside your jaw range; positions outside the axis travel;
  any needed word empty; steps out of order (grip after part off, retract before it, one of the three left out, a step after the grip); live tooling at end B.
- **Not done.** The planner (`cam.plan.ts`) still makes one routing step per clamping: main and sub programs are not merged into one step (it makes none of this by default).
  No collision check of the parting tool or holder against the sub jaws; no C axis or live tool in the sub-spindle; no check of the sync speed against the sub chuck's limit;
  the speed limit word of the sub-spindle is yours or the main one is kept. The simulator reads the new lines without notes but does not draw the sub-spindle, the chuck or the bar advance.

### Polar milling G12.1: not done
Not made. The Fanuc programming manuals list G12.1 / G13.1 (polar coordinate interpolation) but no text of their format, plane rules or tool offset
conditions could be read here (a search returned only tables of contents; Scribd and similar copies were not readable). It is not written from memory.
Flats wider than the tool and slots wider than the tool are therefore refused, not made by G12.1.

### Lathe tool holder shapes in the collision check
`apps/web/src/lib/latheHolders.ts`, used by `ncSimStock.ts` (`ToolDims.lathe`) and chosen in the simulator's Material and clearance panel ("Tool holder").
A library of **typical** sizes, marked so in code and on screen, to be confirmed against your own holders: PCLNR 2020 K12 and 2525 M12, MCLNN 2525 M12,
SDJCR 2020 K11 and 2525 M11 (external), S16Q-SCLCR, S20R-PCLNR, S25T-SDQCR (boring bars). The sizes follow the ISO-style codes (shank section, length letter K = 125,
M = 150, Q = 180, R = 200, T = 250 mm) from general knowledge, not from a maker's catalogue. The outline is flat, in the half section, behind the nose away from
the chuck (flipped at end B): an external holder is its shank section wide outward from the nose, its front face leaning back by the approach angle beyond 90 degrees;
a boring bar is its diameter towards the axis. The check reports the holder against uncut stock, the chuck and jaws and the finished part, like a milling
holder. With no holder chosen the nose alone is checked, as before. Not modelled: the turret and other tools, the insert's own length and the leading edge of
tools below 90 degrees approach, the width of the shank across the half section (the half section is the worst case for a round part), and the holder is not drawn in the 3D view.

## 3D model files

One reader set serves CAM, routing planning (the setups, code and times come from the model), drawing reading and chat
quotations (stock, weight). Code: `apps/api/src/modules/cam/` (`step.ts`, `iges.ts`, `parasolid.ts`, `nativeCad.ts`) and
`apps/api/src/services/model3d.ts` (size, round faces, volume); the web lists are in `apps/web/src/lib/modelFiles.ts`.

| File | Read | How |
|---|---|---|
| STEP `.step` `.stp` | yes | exact faces (AP203 / AP214 / AP242), assemblies |
| IGES `.igs` `.iges` | yes | trimmed surfaces into the same faces |
| Parasolid text `.x_t` | yes | node by node, Siemens' XT format reference |
| Parasolid binary `.x_b` | yes | the same nodes in neutral binary (big-endian; types, pointers, indexes 2 bytes; whole numbers 4; short integers 2; doubles 8, `-3.14158e13` = no value) |
| NX `.prt` | yes | NX keeps the part as a Parasolid transmit file inside (text header, then zlib-compressed binary): found and read as `.x_b` |
| SolidWorks `.sldprt`, Solid Edge `.par` `.psm` | yes, unproven | Parasolid inside a compressed stream: every stream is opened until one holds a transmit file. Only synthetic files tried |
| STL `.stl`, OBJ `.obj` | size and volume | meshes: no round faces, so round or block is a guess |
| Creo `.prt`, Inventor `.ipt`, CATIA `.catpart` | no | closed kernels: kept as files; the upload says which program it is and what to export (STEP) |

Blend (rolling-ball fillet) surfaces of Parasolid files are read when their ball centre runs on a circle (a torus) or a
line (a cylinder), only after every edge point is checked to lie on that surface; which way the face looks is taken
from the face it runs into without a crease. Other blends (variable radius, a spine that is a spline) are listed as
free-form faces to check; the overall size still includes their edges. Tested on a written file, not yet on an NX part with fillets. A file whose schema adds a node type defines it inside the file
(name, fields, whether the last is a list): it is read from that definition. The 3D model upload on a drawing revision
answers at once whether the file was read, with its size, or why not.
