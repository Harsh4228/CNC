# NX-style machining in SpindleIQ: what we have and what is left

The list is written from general knowledge of CAM software, not from NX's program or files. It is not every command in
NX (NX also does design, analysis, sheet metal, moulds and more). Scope here: taking a customer's part to safe code.
We build our own version of each function; we do not copy or take apart NX.

Marks: **Y** works · **P** partly · **N** not yet. Nothing here is proven on a machine.

## Model
Y open STEP · Y open Parasolid text (.x_t) · Y turn / zoom / pan · Y standard views · Y cut open · Y face size ·
Y measure two faces · Y check against drawing · Y pick holes and pockets · N pick edges and points · N assemblies ·
N IGES · N edit or draw the model · N draw stock or blank · N draw fixtures, jaws, clamps

## Setup
P automatic setups (lathe ends, VMC sides) · P work zero (fixed rule, cannot be chosen) · P stock size (lathe) ·
N choose work zero on the model · N choose machining direction · N safety planes per setup · Y choose the work offset G54–G59 ·
N tombstone / pallet

## Tools
P tool numbers and sizes per operation (by hand) · Y shop end mill sizes · Y tool master in the ERP · N tool library used
by CAM · N holders · N tool shapes in the view · N cutting data by material · N tool life in CAM

## Operations: how you work
Y automatic programs · Y by hand: pick on the model, add operation, order them (VMC) · Y own speed and feed (VMC) ·
Y by hand on the lathe (choose steps, order, tool and speed; unsafe orders refused) · N save operation lists on the server · N copy an operation list to a similar part ·
N templates per part family · N pattern / mirror / transform of tool paths · N re-order inside one operation

## Holes
Y spot drill · Y drill · Y peck drill with own peck depth · Y tap right and left hand (left: Fanuc) · Y bore round with end mill ·
Y counterbore milling · Y ream (G85 / CYCLE85) · Y fine bore with shift (G76, Fanuc) · Y countersink 90° with dwell ·
P radial holes with 4th axis (automatic only) · N back bore · N deep-hole (gun) drill · N thread milling · P angled holes (3+2 positioning, below)

## Milling
Y face mill · Y closed pockets with islands · Y slots · Y steps and open slots · Y finishing pass · P depth per pass ·
Y contour (finish walls only) of picked pockets · Y chamfer of picked pockets and holes (90° chamfer mill) · N contour on free edges · N corner rest milling · N engraving / text · N T-slot and
dovetail · N high-speed (trochoidal) paths · N helical entry · N lead in / lead out choice · N cutter compensation G41 /
G42 · N climb / conventional choice

## 3D surfaces, 4th and 5th axis
P 4th axis indexing for radial holes · P 3+2 axis (indexed) positioning: angles for table-table or head-table, then holes and
closed pockets of that plane made with the usual 3-axis code · P 3D roughing by Z-level with a flat or bull-nose end mill,
on a model of planes / cylinders / cones / spheres / tori or on an STL · N 4th axis wrapping · N Z-level finishing ·
N scallop finishing · N rest roughing · N **simultaneous 5-axis (not done)** · N free-form (spline) surfaces in STEP · N blade /
impeller · N probing

What the P marks mean (details in `docs/cam.md`, "Beyond 2.5D"):
- **3+2.** Proven by tests on synthetic parts: the angle maths for both layouts (the tool direction comes out exactly), every
  point going to the work plane and back to the model unchanged, drill and pocket code mapping back to the model's holes and
  pocket, the refusals (travel, holder). Not proven: any real machine. The rotary layout is the user's to set; the defaults are a
  stand-in. Table-table only gets explicit rotary moves after a Z retract (no G68.2 / CYCLE800 / RTCP is ever written by us);
  head-table gets code only with the control's own tilted-plane lines typed into the settings. Fanuc only. Open steps / slots,
  stepped holes and free-form faces are not made in tilted planes. Machine envelope, table, fixture and head are not known.
- **3D roughing.** Proven by tests on synthetic parts (stepped block, ball, cone): the cutter never gets nearer the model than
  its radius plus the allowance (checked against the real triangles and, for the ball and the cone, against the true surface),
  the stock round the part is cleared, floors keep the axial allowance, rapids are above the part. Not proven: any real part,
  any machine, cutting load. It cannot cut under overhangs (3 axes), a ring too small for the helical entry is left uncut and
  said so, the stock is the part's outline box, and a bull-nose is treated as a flat cutter.

## Turning
Y facing · Y OD roughing and finishing · Y bore roughing and finishing · Y straight grooves · Y threads (G76) ·
Y nose compensation option · N parting off · N face grooves · N undercuts and angled grooves · N centre drill and drill
on lathe as a chosen operation · N live tooling (C axis) · N bar feed · N sub-spindle

## Verify
Y tool path on the model · Y play and step through code · Y edit code and see it again · P check for cuts into the part ·
N material removal view · N holder, chuck, jaw and fixture collision · N machine simulation · N compare left-over
material with the model · N cycle time from machine limits

## Output
Y Fanuc · P Siemens (milling) · N your shop's own program style · N other controls (Haas, Mitsubishi, Heidenhain) ·
P setup sheet and tool list · N setup sheet with pictures · Y NC program versions, approval and release · Y route and
times from the program

## Order of work
1. By hand on the lathe, and choosing the work zero.
2. Material removal view, then chuck, jaw and holder collision.
3. Your shop's program style, then one real job proven on the machine.
4. Contour, chamfer, ream and bore operations; tool library with holders.
5. Z-level finishing and rest roughing, then simultaneous 5-axis, only with real parts to prove them on. 3+2 and roughing exist but are unproven on a machine.
