# NX-style machining in SpindleIQ: what we have and what is left

The list is written from general knowledge of CAM software, not from NX's program or files. It is not every command in
NX (NX also does design, analysis, sheet metal, moulds and more). Scope here: taking a customer's part to safe code.
We build our own version of each function; we do not copy or take apart NX.

Marks: **Y** works · **P** partly · **N** not yet. Nothing here is proven on a machine.

## Model
Y open STEP · Y open Parasolid text (.x_t) · Y turn / zoom / pan · Y standard views · Y cut open · Y face size ·
Y measure two faces · Y check against drawing · Y pick holes and pockets · P pick edges and points (snap to corners, circle centres, edge midpoints and edge points; coordinates in the machining frame; point to point, edge length, circle radius; "Use this point" for the work zero; chosen by screen distance, curved edges are approximated by their sample points; not tried in a browser) · N assemblies ·
N IGES · N edit or draw the model · P draw stock or blank (from the program header or the part's box plus a margin; not editable as a shape) · P draw fixtures, jaws, clamps (simple chuck / vice shapes with sizes you set)

## Setup
P automatic setups (lathe ends, VMC sides) · Y work zero by hand on VMC sides (part axis, block corner, hole centre, typed or clicked point; Z0 on the outer face or a lower flat face) · P work zero on the lathe (finished face, stock face or a plane inside the part, with G54-G59; N G50 shift: G50 is both the coordinate system and the speed limit word, no primary manual was read, so refused) · P stock size (lathe) ·
P choose machining direction (climb or conventional per side for pockets and contours; which face is up is fixed by the model, so no other choice is offered) · P safety plane per setup (a safe height for each VMC side, checked against a raised Z0; not a drawn plane, nothing for the lathe) · Y choose the work offset G54–G59 ·
N tombstone / pallet

## Tools
P tool numbers and sizes per operation (by hand) · Y shop end mill sizes · Y tool master in the ERP · Y tool library for CAM (tool life in cutting minutes, type, size, flutes, corner radius, stick-out, tool and offset number) ·
Y holders (gauge length, diameter, highest rpm) · Y cutting data by material group with speed and feed suggestion and checks ·
Y library tool picker on the By hand screen (takes size, tool number, speed and feed) · P tool shapes in the view (cutter, shank and holder drawn at the current program line in the NC simulator, from typed sizes or a library tool and its holder; red on a line where the clearance check finds a problem; milling only, a lathe insert shows its nose; holder is a cone and cylinder, not the real holder's outline; not tried in a browser) · P tool life in CAM (cutting minutes of each tool counted from the generated VMC by-hand program, warned when over the library's life; Fanuc text and Siemens plain moves only, Siemens cycles not counted; the minutes a tool has already cut are not kept anywhere yet; lathe not done)

## Operations: how you work
Y automatic programs · Y by hand: pick on the model, add operation, order them (VMC) · Y own speed and feed (VMC) ·
Y by hand on the lathe (choose steps, order, tool and speed; unsafe orders refused) · Y save operation lists on the server (VMC and lathe, each in the Saved lists panel of its Operations step; the lathe list keeps plan and options together) · P copy an operation list to a similar part (VMC: holes by diameter and place, pockets by size; the lathe list is copied as it is) ·
P templates per part family (free-text family and item category) · N pattern / mirror / transform of tool paths · N re-order inside one operation
Y by hand on the lathe (choose steps, order, tool and speed; unsafe orders refused) · P save operation lists on the server (VMC lists on screen; the lathe list is stored by the API but has no screen yet) · P copy an operation list to a similar part (VMC: holes by diameter and place, pockets by size; the lathe list is copied as it is) ·
P templates per part family (free-text family and item category) · P pattern / mirror of an operation's features (VMC by hand: linear and circular pattern, mirror about X or Y of the work zero, copies made in the part data and refused when outside the block or on another feature; N rotate or scale a free path, N pattern of automatic programs) · P re-order inside one operation (VMC by hand: move up or down, or nearest first; a short route, not the shortest)

P feature-based proposal of operations (VMC by hand: spot, drill, tap, countersink / chamfer from the hole note you type, pocket clearing, wall pass and edge break, tools chosen from the CAM tool library by size and material with the library's speed and feed; shown first and added only when you say so; refused in words where no library tool fits, and for tapping or reaming a hole the model shows at finished size; the model carries no thread or tolerance notes, so these are typed; the pocket width is the outline box's narrow side; not tried with a real tool library, not proven on a machine) · P operation navigator (program order, by tool, by feature, with tool changes counted; the list is not re-ordered for you) · P switch an operation off (kept in the list and saved lists, left out of the program; VMC by hand only, not the lathe)

## Holes
Y spot drill · Y drill · Y peck drill with own peck depth · Y tap right and left hand (left: Fanuc) · Y bore round with end mill ·
Y counterbore milling · Y ream (G85 / CYCLE85) · Y fine bore with shift (G76, Fanuc) · Y countersink 90° with dwell ·
Y deep-hole peck drill by hand (G83 full retract, G73 chip breaking on Fanuc; written-out pecks on Siemens; refused beyond the depth/diameter you set; P gun drill by hand: long-peck G83 with its own size and depth limits, flat bottoms refused, not proven) · Y thread milling by hand (internal in picked holes, external on a boss at given centres; right/left hand, climb/conventional, single point or multi-tooth; G02/G03 helix, not proven on a machine) · P radial holes with 4th axis (automatic only) · P back bore by hand (Fanuc G87 only, through holes, bar and shift checked; refused for Siemens, Haas, Mitsubishi and Heidenhain; not proven) · P angled holes (3+2 positioning, below)

## Milling
Y face mill · Y closed pockets with islands · Y slots · Y steps and open slots · Y finishing pass · P depth per pass ·
Y contour (finish walls only) of picked pockets · Y chamfer of picked pockets and holes (90° chamfer mill) · P planar contour of a free edge (VMC by hand: a step wall, a boss that stands all round or the block's bounding-rectangle outline picked from a list, open side only, wall stock and floor stock separate, rough passes then a finish pass, depth passes, lead in / out, corner rounding; every point checked against the metal that stays; not clicked on the model, no G41 / G42, outline needs the blank margin typed; not proven on a machine) · P boundary face milling (typed boundary or a boss top; zig, zig-zag or offset-in; the cutter overrun is refused where the cutter disc would reach metal that stays; sharp corners of the boundary left uncut and reported; not proven) · P flat-floor cleanup of picked pockets after roughing (trusts the floor stock you give, rows plus a pass round the floor edge off the walls; not proven) · P non-cutting move heights per operation (engage, retract plane, clearance plane; these three operations only) · P rest milling of a picked closed pocket after a bigger cutter (corners and walls; one bigger cutter; not steps) · P engraving of single-stroke text (built-in A-Z 0-9 - . / : font, outer face or pocket floor) · N T-slot and
dovetail (not done: the pocket data has no undercut faces) · P high-speed (trochoidal) paths for straight slots (one row of loops; by hand, option; not proven on a machine) · P helical entry into closed pockets (by hand, option; falls back to a ramp with a note) · P lead in / lead out choice, arc or line, on the walls of closed pockets (by hand, option) · P cutter compensation G41 /
G42 with D offset on the finish walls (by hand, option, default off, straight start-up only, Fanuc and Siemens words not checked on a controller) · Y climb / conventional choice for pocket, contour and chamfer loops (global option, by hand)

## 3D surfaces, 4th and 5th axis
P 4th axis indexing for radial holes · P 3+2 axis (indexed) positioning: angles for table-table or head-table, then holes and
closed pockets of that plane made with the usual 3-axis code · P 3D roughing by Z-level with a flat or bull-nose end mill,
on a model of planes / cylinders / cones / spheres / tori / B-spline surfaces or on an STL · N 4th axis wrapping ·
P Z-level finishing (3-axis, ball or bull-nose, gouge-checked, synthetic proof only) · P scallop (raster) finishing, same limits ·
P rest roughing (height-field stock, synthetic proof only) · N **simultaneous 5-axis (not done: needs machine kinematics, RTCP and a
collision model, unprovable without the machine)** · P free-form STEP surfaces (B-spline / NURBS read and trimmed or refused; revolution,
extrusion, offset, swept and Parasolid free-form not read; hairline T-junctions at shared edges) · N blade / impeller · P probing (work-zero routines are the shop's own macro lines typed as templates with {X} {Y} {Z} {D}, put in after the work offset line; no control's probe macros are known, so none is written and nothing is proven; N probing cycles of our own, N tool setting)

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
Y nose compensation option · Y parting off (width, reach check, slow near centre, pecking, chamfer, part catcher words; last step enforced) · P face grooves (you list them; plain moves; blade width, curve range and reach checked) · P undercuts and angled / rounded grooves (footprint and insert corner radius checked, refused when the tool would leave metal; no clearance angle) · P centre drill and drill on the centre line (G74 two-line or plain pecks; N G83: on a lathe it is the live-tool front drilling cycle, confirmed only from secondary excerpts, so still refused) · P live tooling (axial off-centre and radial holes at C angles, plain moves, your M-codes; N G12.1 polar milling, N flats / slots, N tapping) · P bar feed (bar feeder or turret bar puller after parting off, your M-codes, advance = face stock + part + left on + blade, parts per bar estimated; unproven on any machine) · P sub-spindle (grip the finished front, part off, retract, end B machined in the sub-spindle with your words; one program pair, not one routing step; unproven on any machine)

Y flats and slots with the C axis (you list them; plain moves; at most as wide as the tool; M-codes yours) · P live tool rigid tapping on the end face and the outside (the machine's own cycle line, cancel and M-words typed by you from its manual; refused while empty; holes drilled first) · N G12.1 polar milling (Fanuc text for it could not be read, so it is not written; wide flats refused) · N Y axis milling

## Verify
Y tool path on the model · Y play and step through code · Y edit code and see it again · P check for cuts into the part ·
P NC simulator reads what our generators write now (tested on generated programs: thread milling helix, G73 / G83 and written-out pecks, engraving, lathe G74 peck, face grooves, parting off, live tool holes drawn at their C angle round the axis, stock-face / plane zero shifts, Haas one-block G71 with D, Heidenhain ISO G200 / G201 drilling; N live tool body, N Heidenhain beyond drilling, N tapping cycles drawn as drilling) · P material removal view (grid of cells, flat cutter or lathe nose, feed moves; no compensation) · P holder, shank, chuck, jaw and
vice collision (simple shapes with assumed sizes; rapids and feeds, with line numbers; lathe tool holder only as a typical outline you pick, see docs/cam.md) ·

P material removal view (grid of cells, flat cutter or lathe nose, feed moves; no compensation) · P holder, shank, chuck, jaw and
vice collision (simple shapes with assumed sizes; rapids and feeds, with line numbers; lathe tool holder only as a typical outline you pick, see docs/cam.md) · P fixture library (CAM fixtures screen: your chucks, vices and holders, picked from a sourced public reference list or typed; the mapping to the simulator's sizes is tested but not yet wired into the simulator panel; sizes not found stay your own assumption) ·
P machine tool definitions (a company library of machines: name, control, X Y Z travel, spindle, feed, rapid rate, tool pockets, rotary axes; a made VMC program is checked against one for travel from a typed machine position of the work offset, speed, feed, pockets and rotary axes, with end points of arcs only; no kinematics, never tried on a real machine) · P machining cost of a program (cutting + rapid + tool change minutes times the machine type's hour rate from Machine rates, internal screens; no rate set: no cost, said in words; setup, material and tools not included) · N machine simulation (no machine travels or kinematics) · P compare left-over material and over-cut with the model (to one cell,
shown in volume and colour) · P cycle time from machine limits (VMC by hand: maximum feed, rapid rate and tool change time in the settings; read back from the generated code; a model, not a measurement; N lathe, N automatic programs)

## Output
Y Fanuc · P Siemens (milling) · P your shop's own program style (layout of lathe and Siemens code from the PI-1729 programs; choose Program style in CAM settings; not the cutting strategy, see docs/cam.md) · N other controls (Haas, Mitsubishi, Heidenhain) ·
P setup sheet and tool list · P machine, travel check and optional cost line on the setup sheet (chosen on the sheet, not saved with the program; not looked at in a browser) · P setup sheet with pictures (browser-drawn model and path pictures, tool list with holders and times, sign-off boxes, print / save as PDF; see `docs/cam.md`) · Y NC program versions, approval and release · Y route and

Y Fanuc · P Siemens (milling) · P your shop's own program style (layout of lathe and Siemens code from the PI-1729 programs; choose Program style in CAM settings; not the cutting strategy, see docs/cam.md) · P other controls (Haas, Mitsubishi: milling and lathe text from the Fanuc code, with tapping / fine boring / dwell refused on Mitsubishi; Heidenhain ISO mode: plain drilling only, no tapping, arcs or milling, no Klartext; from the published manuals, unproven on machines, see docs/cam.md "Other controls") ·
P setup sheet and tool list · N setup sheet with pictures · Y NC program versions, approval and release · Y route and
times from the program

## Order of work (what is left)
1. Prove one real job on the machine: the 3D model, our code and your shop's own program side by side (PI-1729). Nothing
   above is proven on a machine yet.
2. Wire the fixture library into the simulator panel; your own measured chuck, jaw, vice and holder sizes (the public reference has no chuck thickness, soft-jaw height or most vice makes); a typical lathe holder library is in (confirm sizes); your own measured holders are still wanted. The lathe live tool / C axis / part catcher M-codes can be preset from published lists of Haas, Okuma and Mazak, but your machine's own list is still the truth.
3. Fanuc milling program style (needs a real Fanuc VMC program of yours); Siemens tapping and drilling in the shop's form.
4. Prove Z-level and scallop finishing, rest roughing and free-form STEP surfaces on real CAD files and a real machine (they are proven on synthetic models only); simultaneous 5-axis needs the machine's kinematics first.
5. Real holder outlines (from tool-room data) instead of cone and cylinder, lathe work zero, (saving operation lists on the server is done).

5. Edge and vertex picking, tool shapes in the 3D view, saving operation lists on the server.
