# Machine kinematics, machine simulation and simultaneous 5-axis (experimental)

**Everything here is NOT PROVEN ON A MACHINE.** It was tested with unit tests against its own maths, never on a real
machine, control or in a browser by a person. Every machine number (axis directions, pivots, limits, boxes) is typed by the shop.
Nothing is read from a database of machines and nothing is guessed.

## 1. What the machine definition holds now

`cam_machines.kinematics` (jsonb, migration 0128, empty until typed). Typed in the Code step, panel **Machine simulation (5-axis,
kinematics)**, button *Type the kinematics* (needs `cam.use`; reading needs `cam.view`). Saved with the machine's normal update route
(`PUT /cam/machines/:id`, audited). Zod: `kinematicsSchema` in `apps/api/src/modules/cam/kinematics.ts`.

| Field | Meaning |
|---|---|
| `type` | `TABLE_TABLE` (both rotaries move the part), `HEAD_TABLE` (head tilts, table turns), `HEAD_HEAD` (both in the head) |
| `tiltAxis` | `A` (about X) or `B` (about Y). The turning axis is always C about Z |
| `tiltSign`, `tiltOffset`, `turnSign`, `turnOffset` | command angle = sign x theoretical angle + offset; the theoretical angle is a right-hand turn |
| `tiltMin/Max`, `turnMin/Max` | rotary limits in command degrees (large numbers for an endless C) |
| `workZero` | machine position of the program's work zero with all rotary axes at 0 |
| `turnPivot` | machine X, Y of the C axis |
| `tiltPivot` | a point on the tilt axis (table-table) |
| `pivotToTip` | head machines: head tilt pivot to tool tip, mm (it changes with each tool) |
| `limits` | lowest / highest machine position of X, Y, Z (the tool tip for table-table, the head pivot for head machines) |
| `table`, `head` | typed boxes: table (size, thickness, top face Z in the part frame), spindle head (width, depth, height) |
| `tcp` | the control's own tool-centre-point words: name, ON lines, OFF lines, place in the manual. Never filled by us |
| `confirmedAt`, `confirmedBy` | set by the SERVER when the person ticks "I checked every number ... and confirm them" |

Changing any number on save removes the confirmation unless the person ticks it again (`prepareKinematics`).

## 2. Kinematics maths (`apps/web/src/lib/kinematics.ts`)

Forward: `poseAt(kin, tipInPartFrame, tiltCmd, turnCmd)` gives part-to-machine rotation and shift, the head's frame, the tool tip in
the machine, the linear axes' reading and the tool direction in the part frame. Inverse: `solveAngles(kin, toolDirection, previous)`.
- Both solutions of the inverse are made (tilt on the two sides), wrapped by +-360 steps into the typed limits, and the one inside the
  limits and closest to the previous point is taken (continuous C across the +-180 wrap).
- A direction inside 3 degrees of straight up or down is marked **singular** (the pole): C spins very fast there; the path maker says so.
- Tested: the angles reproduce the tool direction for every type, both tilt axes, with signs and offsets; the tip stays where it is
  programmed; the travel overshoot is named per axis.
- Not done: tool-vector from a part's real surface; joint-speed or acceleration limits; the controller's own interpolation of a
  rotary move (we assume the tip moves in a straight line while the angles change linearly, which is what TCP does).

## 3. Machine simulation (`lib/machineSim.ts`, `MachineSimPanel.tsx`, `MachineSimView.tsx`)

It reads the program (G0 / G1, arcs to their end points, X Y Z A or B, C; G90 millimetres only), moves the machine through it, checks
every ~1 mm along the move (widened above 12 000 positions) and draws the table, part, fixtures, tool, holder and head in 3D.
Checked, with the line number:
- linear travel past the typed ends (axis and how many mm), rotary limits;
- the tool against fixtures and the table (the tool cutting into the stock box is normal, not reported);
- the holder and the spindle head against stock, fixtures and table.

**Shapes are simple boxes and cylinders of the sizes the user types.** Not modelled: the machine's column, base, doors, tool changer,
cables, chip guards, a real vice's shape, the stock being cut away. The holder's cylinder is tested as a chain of spheres along its axis
(a small safe-side error at its ends). Moves are straight lines, rapids too (a control may move each axis separately). Programs with a
work offset per tilted plane (3+2 code with G55 ...) are NOT placed correctly; the notes say so. The program is read as "X Y Z = tool tip in
the part frame" (tool-centre-point style).

## 4. Simultaneous 5-axis, experimental (`lib/multiaxis.ts`, `MultiAxisPanel.tsx`)

One strategy: **flow-line finishing** on a surface the user types (wavy sheet, twisted blade face, cylinder patch): rows along one
parametric direction, zig-zag, a ball end mill, the tool axis = surface normal leaned back by a lead angle, retract along the tool axis
between rows. It uses the kinematics to turn every point into rotary angles, and reports in words: angles outside the limits, linear travel,
points near the pole, and moves where a rotary axis turns more than 20 degrees between two points.

Outputs:
1. **The simulator**: "Show it in the machine simulation".
2. **A preview program**: its first line says `PREVIEW ONLY - NOT A MACHINE PROGRAM - NOT PROVEN ON A MACHINE`; it carries no TCP word.
3. **A machine program, only through the server** (`POST /cam/machines/:id/multiaxis/release`, `cam.use`). The gate
   (`releaseBlockers`) refuses, with the reason in plain words, unless ALL of these hold:
   - the machine's kinematics are typed;
   - a person confirmed them (server records who and when);
   - the control's TCP ON and OFF lines and the place in the manual are typed.

   Then the program holds those lines word for word. **We never write G43.4, TRAORI, M128, G68.2 or any other word ourselves.** The server
   also checks every rotary angle against the typed limits again. The web button additionally needs a clean machine simulation of that exact
   preview. The server does not rerun the linear-travel and collision checks (they live in the web simulator); a released program is
   labelled "experimental, not proven" in its header.

Not built: any strategy except flow-line; gouge and rest-material checks against the rest of the part; automatic tool-axis smoothing near
the pole; collision avoidance by tilting; reading real model surfaces (the surface is typed, not taken from STEP).

## 5. Blade and impeller work: what blocks it

A typed twisted-blade proof runs in the simulator (the tool near horizontal, C following the twist: both rotaries move together, tested).
Real blade and impeller programs are NOT possible yet, because:
1. **Surfaces.** The model reader gives faces as sampled meshes and NURBS for 3-axis finishing; there is no hub / shroud / blade
   recognition, no parametrisation of a blade along span and chord, and no way to pick them.
2. **Gouge checking.** A flank or point-milling path must not cut the neighbouring blade or the hub. That needs a tool-versus-model
   check with the full tool and holder, along the whole path, with a stock model. The simulator only checks boxes.
3. **Tool-axis control.** Real impellers need axis smoothing, lead and tilt limits, avoidance of the pole and between-blade clearance.
4. **Control and machine.** Simultaneous output needs the control's TCP / RTCP / tilted-plane words and the real kinematics, which only
   the machine's manual and measurements can give. Without them (see the gate above) the output stays a preview.
5. **Proof.** Nothing here can be proven without cutting on a real machine.

## 6. Where things are

- API: `apps/api/src/modules/cam/kinematics.ts` (schema, gate, release text), `camMachines.service.ts / routes / validation`, schema
  `db/schema/camMachines.schema.ts`, migration `drizzle/0128_*`. Tests: `apps/api/tests/cam-kinematics.test.ts`.
- Web: `lib/kinematics.ts`, `lib/machineSim.ts`, `lib/multiaxis.ts`, `lib/camKinematics.ts` (forms), `pages/cam/KinematicsForm.tsx`,
  `MachineSimPanel.tsx`, `MachineSimView.tsx`, `MultiAxisPanel.tsx`. Tests: `kinematics.test.ts`, `machineSim.test.ts`, `multiaxis.test.ts`,
  `camKinematics.test.ts`.
- Routes: `GET /cam/machines/:id/multiaxis/status` (`cam.view`), `POST /cam/machines/:id/multiaxis/release` (`cam.use`).

## 7. Not verified

No browser run of the new screens, no real WebGL drawing, no database run of the migration or the new routes (the machine's database was
never touched), no machine, no control. The maths is checked only against itself and against hand-worked cases; the first real machine
may show a wrong sign or offset: the simulation will then show a wrong picture while looking convincing. Check the first part slowly.
