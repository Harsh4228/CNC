# T-slot, dovetail and 4th-axis wrapping (CAM, VMC by hand)

Notes for the code in `apps/api/src/modules/cam/undercut.ts`, `undercutKinds.ts` and `wrap.ts`, the form in
`apps/web/src/pages/cam/ByHandUndercut.tsx` (`lib/camUndercut.ts`) and the simulator reader (`lib/ncSim.ts`, `lib/ncSimWorld.ts`).
Tests: `apps/api/tests/cam-undercut-wrap.test.ts`, `apps/web/src/lib/ncSimWrap.test.ts`, `camUndercut.test.ts`.
**Nothing here is proven on a machine.** `docs/nx-parity.md` is not changed by this work; the two items there stay as they are until a person proves the programs.

## T-slot and dovetail (by hand)

The model has no undercut faces, so the slot is **typed**, as an operation of its own (By hand, group "T-slot and dovetail"):
side, direction (X or Y), centre line, where the cutter centre starts and stops, throat width, total depth and, for a T-slot, head width and
throat depth; for a dovetail the wall angle (floor width = opening + 2 x depth x tan angle). No hole or pocket is picked.

**Tool library.** Two new kinds, `T_SLOT_CUTTER` and `DOVETAIL_CUTTER`, and four new columns on `cam_tool_specs` (migration `0128_cam_undercut_tools`):
neck diameter, head thickness (cutting height of a dovetail flank), neck length above the head, flank angle (dovetail). The head diameter is the tool's diameter.
The By-hand form fills them from a library cutter.

**What is proven (and refused in words, with the operation number):**
- the neck is thinner than the head; the neck passes the throat with 0.1 mm each side; the head is not wider than the slot head;
  the widest head the cutter can reach sideways is `head + (throat - neck - 0.2)` (a wider slot head is refused and the reachable width is named);
- the head is not thicker than the slot head; the neck is long enough to cut the bottom (`neck >= depth - head thickness + 0.5`);
- dovetail: flank angle equals the wall angle within 0.5 degrees, cutter tip not wider than the floor, cutting height at least the wall depth, both walls reachable through the opening;
- the head stays 1 mm inside the sides and the far end of the part, and the slot is not deeper than the part;
- **way in**: from an *open end* the cutter must start outside the part; from a *relief* the model must hold a hole (Ø >= head + 0.4, deep enough) or a closed pocket milled **earlier in the list** under the start point;
- **the throat** must be in the model: every point of the centre line (from the entry to the end) must lie inside a pocket milled earlier in the list, wide enough for the neck, at least throat depth deep;
- the head zone must not run into another hole or a deeper pocket.

**Cut.** One level for a dovetail (a full-depth pass per side, rough first if the wedge is large); a T-slot goes level by level from the slot floor up in bands 80 % of the head thickness
apart, with several side passes when the slot head is wider than the cutter head. Feed is half the normal chip load (full-width form cutting). The paths and a head outline are drawn on the model.

**Not checked:** the cutter's shank and holder against the part, real cutter geometry beyond the five numbers, chip evacuation, a cutter whose head is not a plain disc, a turned part (refused), a slot on a curved face.

## 4th-axis wrapping (by hand)

Engraving text or a slot / contour drawn flat as points (mm round the part, mm along it from the finished face of end A), wrapped round a cylinder of a typed diameter.
It is its own program (side R, header `4TH AXIS WRAP A|B`, Z0 = part axis, X (or Y) negative towards end B like the 4th-axis hole program). A straight line of the flat drawing is
exactly one `G01` with both words, because arc length is `R x angle`.

**Rules:**
- **No wrap word is written**: no G93, G107 / G07.1 cylindrical interpolation, TRACYL, TRANSMIT. They are not confirmed from a control manual here. Only G00 / G01 with X (or Y) and A (or B).
- **Refused:** a machine that was not chosen (its rotary axes are not known), a machine without that axis (`cam_machines.rotary`), and every control but Fanuc (Haas, Mitsubishi, Siemens, Heidenhain ISO) because
  how a move that turns and travels together is fed is not confirmed for them. The control check runs on the real dialect (before the Haas / Mitsubishi translation).
- Also refused: a tool so wide that its flat floor is more than 0.1 mm off the curve, work that goes more than 350 degrees round, a depth that leaves less than 1 mm to the axis,
  a diameter above the model's biggest, work off the end of a turned model.
- **Feed (not confirmed):** the program counts one degree like one millimetre when it works out the feed of a combined move, scales F to keep the asked surface feed, and never raises it.
  That rule is *not* confirmed from the Fanuc manual here; the program says so. First run in the air with the feed override low.
- The sense of A is the settings' "reverse" and zero offset (the same as the radial-hole program).

**Machine data.** By hand, "Safe height, milling direction and machine limits": pick a machine of the library (fills the three limits and the rotary axes) or set the rotary axes yourself.
The request carries `mill.machineRotary`.

## Simulator

- A move that turns A while it cuts is drawn as pieces of at most 5 degrees, each from its own start angle (`Seg.angle0`); before, the whole move was drawn at its end angle (so a pure turn drew nothing).
- A B-axis wrap is read by swapping Y to X and B to A (a note says so).
- The cut moves of a wrapped program and of a slot-cutter block carry a tag and are **not** counted as over-cuts into the finished model (the engraving and the undercut are not in it).
- Wrapped programs are **checked** against the model: the tool, raised by the typed depth, must stand on the model's surface (within 0.15 mm), which catches a wrong cylinder diameter or axial position.
  The slot-cutter block is drawn but cannot be checked against the model (the model has no undercut); the throat and the way in are checked when the program is made.
- Not done: tool shank / holder collision for these cutters, simulation of the material removed by a form cutter in the stock model.

## What was not verified

No machine and no control were used; no database-backed test could run (local Postgres cannot start), so the migration and the library save were not exercised against a database.
The Fanuc feed rule for a combined linear and rotary move and the A direction are assumptions, flagged in the program notes.
