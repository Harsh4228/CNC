# CAD modeller

A part is built as an ordered **feature tree** (CAM → CAD modeller). The geometry kernel is OpenCascade through the
Replicad library, running in a Web Worker in the browser; the server only stores the tree.

## Pieces
| Where | What |
|---|---|
| `apps/web/src/lib/cad/cadDoc.ts` | The document: feature types, loops, validation messages. Pure data, no kernel. |
| `apps/web/src/lib/cad/cadBuild.ts` | Builds a document into a solid. A feature that fails is skipped and reported on its own row. |
| `apps/web/src/lib/cad/cadWorker.ts`, `useCadKernel.ts` | The worker and the hook. The 22 MB engine loads only when the modeller opens. |
| `apps/web/src/lib/cad/cadFields.ts` | Defaults and the form fields for each feature type (add a feature type here and in `cadBuild.ts`). |
| `apps/web/src/pages/cam/cad/` | Parts list (`CadParts`), editor (`CadModeller`, `CadFeatureForm`), 3D view (`CadView`). |
| `apps/api/src/modules/cam/cadModel.*` | `/cam/cad` routes (cam.view to read, cam.use to change), Zod check of the whole tree, audit on create, save and delete. |
| Table `cad_models` (migration 0133) | name, item link, the tree (JSON), the revision of the last STEP made. |

## Features
Sketch loops: rectangle (corner radius), circle, ellipse, regular polygon, slot, polygon by points, path (line, arc, spline).
Features: extrude (draft, twist, both sides, cut), revolve, sweep along a path, loft (two sections), hole (through, blind,
counterbore, countersink, from top or bottom or a picked face), block, cylinder, sphere, fillet, chamfer, shell, draft,
datum plane, linear and circular pattern, mirror, move, rotate, scale. Hide a feature, reorder, undo and redo.

### Parameters and expressions
Name a size once (**Parameters** under the feature list: `width = 40`, `half = width / 2`; each may use the ones above it)
and type `=half + 3` in any number box. The number is kept beside the expression and recalculated whenever a parameter
changes, so the saved tree always holds plain numbers that agree with the parameters. Operators `+ - * / ^`, brackets,
`pi`, and `sqrt abs round floor ceil min max pow hypot sin cos tan asin acos atan atan2` (angles in degrees). The
expression is read by a small parser of its own (`lib/cad/cadParams.ts`): nothing is `eval`-ed, on the page or on the
server, and the server only stores the text. Renaming a parameter does not rewrite expressions that use the old name
(they show "Unknown name" until fixed). Changing a sketch's shape or removing a hole from a sketch drops the expressions
under it.

### Constrained sketches
Switch **Constrained sketch** on in a feature's sketch. A sketch is **points** (typed X, Y; a *fixed* point never moves),
**shapes** drawn between them (line, arc about a centre point, circle) and **constraints** that hold them: points together,
horizontal, vertical, distance, X / Y from the origin, parallel, at right angles, equal length or radius, angle, radius,
a line touching a circle or arc, point on a line / circle, point at a line's middle, points mirrored about a line. The
solver (`lib/cad/cadSketch.ts`, damped Gauss-Newton with a numeric Jacobian) moves the free points to the nearest solution
from where they are typed and reports the **free directions** left: 0 = fully constrained; more means it still builds as
drawn; constraints that cannot all hold are named and stop only that feature. The solved outline (biggest closed outline;
the others inside it are holes; lines and arcs are joined by where they meet) becomes the profile's `outer` / `inner`, and
the solved points are written back, so the saved tree is stable (solving twice changes nothing). Every dimension is a number
box, so it can be an expression of the parameters (`=width/2`). It works for extrude, revolve, sweep sections and loft sections.
Start from the 40 x 20 rectangle template and edit. The editor is table based with a live picture of the solved sketch;
there is no clicking on the picture to draw yet.

### Weight and balance
The panel under the parameters gives the part's **weight** (a big tile), volume, surface area, **centre of gravity** and the
**moments of inertia** about it (principal values and radii of gyration too). Pick the material (12 common shop materials with
their densities, or type a density); the choice is remembered in this browser for the part. Volume, area and centre come from the
kernel and are exact. The kernel's own inertia call is not available in this build, so inertia comes from the surface mesh
(`lib/cad/cadProps.ts`: exact for flat faces, within about 0.5 % for curved ones).

### 2D drawing
**2D drawing** (top bar) lays the front, top and side views of the solid on an A4, A3 or A2 sheet with a frame and a title
block: hidden lines dashed, centre marks on round holes, overall width / height / depth, a diameter callout per hole size
(`2x Ø12`), the position of each hole centre from the left and bottom edge (smaller dimensions inside, the overall size
outside), the projection note, the general tolerance and the weight. **First angle** (ISO, India) puts the top view below the
front view and the left side to the right; **third angle** (ASME) the top above and the right side to the right. The scale is the
largest standard scale (50:1 to 1:500) that fits, or one you pick; a part too big for the sheet is fitted exactly and the sheet
says so. Download as **SVG** (print or "save as PDF" from any browser) or **DXF** (R12, layers VISIBLE / HIDDEN / DIM / TEXT /
FRAME / CENTER, millimetres on paper) for any CAD or CAM program. The drawing is made again from the model each time it is
opened. For a part that belongs to an item, **Attach DXF to the item** (needs the items.edit permission) files the DXF under
the item's other documents; SVG cannot be attached because the server refuses files a browser could run. The DXF was read back
with an independent parser (same entity counts, layers and arc angles). `lib/cad/cadDrawing.ts` is pure (it takes the kernel's projected lines as text); `cadBuild.projectViews` asks the kernel.
Replicad names its cameras the other way round from drawing practice (its `top` looks from below); `projectViews` documents the
planes used and a test with an off-centre boss guards the orientation.

### Picking edges and faces in the view
Fillet and chamfer can take **Edges I click in the view**, shell **Faces I click** (the faces left open), **Draft** the faces
to tilt, and a hole **A flat face I click**. *Pick in the view* starts picking: the part is shown **as it was before this
feature** (the edges and faces the feature works on), the edge or face under the mouse lights orange, a click (not a drag,
which still turns the view) adds it in blue, a second click takes it away. *Done picking* or Esc ends it; *Make STEP* and *2D
drawing* wait until then. An edge hidden behind a face cannot be picked.

A pick is kept as **where** the edge or face was — its kind (line, circle, flat, round), its middle, its place inside the
part's box, its direction or outward normal — not as a kernel id, because the kernel numbers edges afresh on every rebuild
(`lib/cad/cadPick.ts`). Each build takes the nearest edge / face of the same kind and direction (within about 10°), measured
in millimetres or by place in the box, whichever is nearer: so the right-hand edge stays picked when the part gets wider,
and the top face is never taken for the bottom one. If nothing is near enough (a quarter of the part's size), the feature
says the pick is gone and asks to pick again; the part before it still builds.

### Datum planes, sketches on a face, draft
**Datum plane** (Add a feature → Reference) starts on XY, XZ, YZ or a picked flat face, moves along its normal and can tilt
about its own X or Y axis. It adds no material and shows as a see-through square. An extrude's or loft's sketch can then go
on an earlier datum plane or straight **on a picked flat face**: 0,0 is the face's middle (the middle of its outline, so a
hole cut in the face later does not move it), X runs along the model's X — or level across an upright face, so on the front
face X is to the right and Y up. An extrude goes along the plane's normal; a **cut** sketched on a face goes into the solid;
**Other way** turns either round. Revolve and sweep sketches stay on XY / XZ / YZ (their axis is given in model X, Y, Z).
A hole **on a picked face** is drilled square into it, with X, Y measured across the face from its middle; through holes,
counterbores and countersinks work as on the top face. **Draft** tilts the picked faces by an angle (positive leans them in,
like a mould draft) about a neutral plane, where they keep their size.

### Stop marker (rollback)
The flag on a feature row builds the part only up to that feature; the later ones wait, unchanged and not an error. A new
feature added while a marker is set goes right after it and the marker moves onto it. *Make STEP for CAM* is off while a
marker holds the part back.

### Intersect and tapped holes
A feature that joins a shape can be set to **Keeps only the overlap** (boolean intersect). If nothing would be left, that
feature reports it and the solid stays as it was. A hole can be **tapped**: pick M2…M36 (ISO coarse) or a common fine
pitch (ISO 724) and the hole is drilled at the tap-drill size (`lib/cad/cadThreads.ts`; coarse values from the standard
chart, fine = major − pitch). The thread size is kept on the feature; the geometry is the drilled hole, not a modelled thread.

## Make STEP for CAM
Saves the tree, asks the worker for the STEP file and uploads it through the ordinary `POST /cam/models` (so it
appears in the CAM list and opens in the CAM workspace). The first file is `<name>-3D`; later ones add the time to the
model number so nothing is overwritten. The part remembers the revision of the last STEP.

## Tested
`lib/cad/cadSketch.test.ts` (solver: squaring a rough rectangle, degrees of freedom, conflicts, every constraint kind, outline
and holes), `cadSketchEdit.test.ts` (adding / removing with cascades, measured defaults), `cadSlice3.test.ts` (real kernel:
solved sketches extruded and revolved, arc-closed shapes, a tangent slot, parameter-driven dimensions, conflicts per feature),
`pages/cam/cad/CadSketchEditor.test.tsx` (the editor rendered on the server: statuses, picture, expressions),
`cadProps.test.ts` and `CadProperties.test.tsx` (mass and inertia against closed-form results; the panel rendered), `cadDrawing.test.ts`
(path text, arcs both ways, DXF structure, scale and layout) and `cadSlice4.test.ts` (real kernel: views, orientation, hole dimensions,
the sheet inside its frame on every size).

`lib/cad/cadBuild.test.ts` runs the real kernel under Bun and checks volumes (extrude, holes, counterbore, revolve,
fillet, loft, sweep, patterns, mirror, scale), STEP and mesh output, and that failures are reported per feature.
`cadSlice2.test.ts` (real kernel): intersect, tapped holes, geometry driven by parameters, failing expressions, the stop
marker. `cadParams.test.ts`: the expression parser (precedence, functions, errors, no code execution), parameter order,
thread table. `apps/api/tests/cadModel.test.ts`: the saved-tree checks for parameters, expressions, thread sizes and the marker,
and that picked edges / faces, datum planes and drafts are kept whole.
`cadPick.test.ts` (finding picks again after the part changes, toggling, frames, the view's hit tests), `cadSlice6.test.ts`
(real kernel: picked fillet / chamfer / shell / draft against hand sums, a pick surviving a wider part, a lost pick reported,
datum planes, sketches and countersunk holes on picked faces) and `CadPickForm.test.tsx` (the pick fields and plane choices
rendered). Picking was also driven in headless Chrome with real mouse events on the real worker: edges picked, unpicked,
a drag ignored, a face picked, and the fillet and boss built from those picks matched the hand sums.

## Not done / limits
- **Not run against a database.** The kernel worker, the 3D view, picking, the drawing dialog and the weight panel ran in
  headless Chrome on test pages; the full screen with a real login, saving to the server and migration 0133 were not
  exercised locally (no local Postgres), nor yet in a test company on the live server.
- Drawings have no section views, detail views, tolerances on individual dimensions, surface-finish or GD&T symbols, bills of
  material or balloons; dimensions are the overall size and the hole positions and diameters only (no slots, steps or chamfers
  yet). The sheet is a standard one, not a user template.
- Sketches are edited in tables, not by drawing on the picture; no trim / extend / offset / project / sketch fillet; no
  splines or ellipses in a constrained sketch (use the plain loops for those). The solver is a local one: a sketch that can
  be flipped (an arc the other way round) stays on the side where it was typed. No datum axes or points, no datum plane
  through an edge or three points. A pick is found again by place and direction: a change that moves an edge further than a
  quarter of the part, or makes two edges look alike, needs a fresh pick.
- Loft joins exactly two sections. Sweep needs the path on the XY plane.
- A pattern or mirror repeats a shape-making feature, not a fillet.
- No assemblies, surfacing, sheet metal, simulation or analysis. See the NX feature list in the chat.
- LGPL-2.1: OpenCascade is LGPL; check with your legal adviser before selling.
