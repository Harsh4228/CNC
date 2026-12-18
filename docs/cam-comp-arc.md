# Cutter compensation with a safe arc approach

Code: `compArcApproach` in `apps/api/src/modules/cam/millOptions.ts`. Form: By hand, Milling, Advanced (tick compensation, lead "Tangent arc", then "Arc approach"). Tests: `apps/api/tests/cam-mill-options.test.ts` (block "safe arc approach"), `apps/web/src/lib/ncSim.test.ts`, `camWorkspace.test.ts`. Not proven on a machine.

## Why
Fanuc alarm lists say a G41 / G42 start-up or G40 cancel inside a G02 / G03 block is an alarm (034). So no compensation word is ever written in an arc block.

## What is written (finish wall of a closed pocket)
1. Arc, compensation OFF (G02 / G03). It ends tangent to the wall at a point one cutter radius from the wall, `Q`.
2. `G01 G41|G42 D<n> X Y`: a straight move along the wall (parallel to it) from `Q` onto the programmed wall point. Length = cutter radius + clearance.
3. The wall, compensation on.
4. `G01 G40 X Y`: straight, along the wall, same length, to a point one radius off the wall.
5. Arc out, compensation off.

The straight moves are parallel to the wall, so the compensation vector builds up and drops with no gouge. Same words for Fanuc and Siemens as the existing straight start-up (G41 climb / G42 conventional, D = radius register on Fanuc, cutting edge on Siemens). Haas, Mitsubishi, Heidenhain: nothing new is written for them; they go through the same dialect code as the existing G41 lines.

## Inputs
- Arc radius: "Lead size" (default: cutter diameter, at least 1.5 mm; tried again at half and a quarter).
- Arc angle: 10 to 180 degrees, default 90.
- Clearance: 0 to 20 mm, default 1 mm. Straight move length = cutter radius + clearance.
- D number: as before (default the tool number).
- Off by default. Compensation with "Tangent arc" and no arc approach is still refused. With the option off the program is unchanged (tested byte for byte).

## Refusals (the wall is then cut plain, with a note that names the numbers)
- Straight move does not fit (pocket too small, a corner or island in the way): "it must be X mm long (cutter radius R + clearance C) along the wall, only about Y mm is free".
- No tangent arc of the typed radius (or half, quarter) keeps the cutter off the walls and inside the opening.
- First wall piece is not straight.
Bad typed values (angle outside 10 to 180, arc approach without compensation or without Tangent arc) are refused by the server.

## Source for the length rule (confidence MEDIUM-LOW)
| Rule | Source | Checked |
|---|---|---|
| The linear lead-in and lead-out must be longer than the cutter radius | MASSO docs, G41 page (docs.masso.com.au/supported-g-codes/g41-cutter-compensation-left) | Seen in a search extract |
| The vector length of the move that turns compensation on must be at least the tool radius | Acurite CNC 3500i manual (marine.manualsonline.com), search extract | Seen in a search extract |
| Tormach PathPilot reports a too-short lead-in as an error | Tormach help article | Seen in a search extract |
No Fanuc or Siemens primary manual was read. The clearance on top of the radius is our own safety margin. Check on the control's graphics before cutting.

## Simulator
The NC reader already draws G02 / G03 and G01; the new program is drawn as programmed (arcs with G40, straight G41 / G40 moves). It still says that compensation is not simulated (the drawn line is the programmed wall, not the cutter centre).

## Not verified
Real Fanuc or Siemens controls, the start-up type (A / B) of a given control, and the exact offset vector at the cancel block.
