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
P radial holes with 4th axis (automatic only) · N back bore · N deep-hole (gun) drill · N thread milling · N angled holes

## Milling
Y face mill · Y closed pockets with islands · Y slots · Y steps and open slots · Y finishing pass · P depth per pass ·
Y contour (finish walls only) of picked pockets · Y chamfer of picked pockets and holes (90° chamfer mill) · N contour on free edges · N corner rest milling · N engraving / text · N T-slot and
dovetail · N high-speed (trochoidal) paths · N helical entry · N lead in / lead out choice · N cutter compensation G41 /
G42 · N climb / conventional choice

## 3D surfaces, 4th and 5th axis
P 4th axis indexing for radial holes · N 4th axis wrapping · N 3D roughing · N Z-level finishing · N scallop finishing ·
N 5-axis positioning · N simultaneous 5-axis · N blade / impeller · N probing

## Turning
Y facing · Y OD roughing and finishing · Y bore roughing and finishing · Y straight grooves · Y threads (G76) ·
Y nose compensation option · Y parting off (width, reach check, slow near centre, pecking, chamfer, part catcher words; last step enforced) · N face grooves · N undercuts and angled grooves · N centre drill and drill
on lathe as a chosen operation · P live tooling (axial off-centre and radial holes at C angles, plain moves, your M-codes; N G12.1 polar milling, N flats / slots, N tapping) · N bar feed · N sub-spindle

## Verify
Y tool path on the model · Y play and step through code · Y edit code and see it again · P check for cuts into the part ·
N material removal view · N holder, chuck, jaw and fixture collision · N machine simulation · N compare left-over
material with the model · N cycle time from machine limits

## Output
Y Fanuc · P Siemens (milling) · N your shop's own program style · N other controls (Haas, Mitsubishi, Heidenhain) ·
P setup sheet and tool list · N setup sheet with pictures · Y NC program versions, approval and release · Y route and
times from the program

## Order of work
1. Choosing the work zero. (By hand on the lathe, parting off and basic live tooling are done; none proven on a machine.)
2. Material removal view, then chuck, jaw and holder collision.
3. Your shop's program style, then one real job proven on the machine.
4. Contour, chamfer, ream and bore operations; tool library with holders.
5. 3D surfaces and 5-axis only if your parts need them.
