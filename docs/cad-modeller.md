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
counterbore, countersink, from top or bottom), block, cylinder, sphere, fillet, chamfer, shell, linear and circular
pattern, mirror, move, rotate, scale. Hide a feature, reorder, undo and redo.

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
`pages/cam/cad/CadSketchEditor.test.tsx` (the editor rendered on the server: statuses, picture, expressions).

`lib/cad/cadBuild.test.ts` runs the real kernel under Bun and checks volumes (extrude, holes, counterbore, revolve,
fillet, loft, sweep, patterns, mirror, scale), STEP and mesh output, and that failures are reported per feature.
`cadSlice2.test.ts` (real kernel): intersect, tapped holes, geometry driven by parameters, failing expressions, the stop
marker. `cadParams.test.ts`: the expression parser (precedence, functions, errors, no code execution), parameter order,
thread table. `apps/api/tests/cadModel.test.ts`: the saved-tree checks for parameters, expressions, thread sizes and the marker.

## Not done / limits
- **Not run in a browser or against a database.** The screen, the worker in a real browser and migration 0133 were not
  exercised (no local Postgres, and never test on production).
- Sketches are edited in tables, not by drawing on the picture or on a face of the model; no trim / extend / offset /
  project / sketch fillet; no splines or ellipses in a constrained sketch (use the plain loops for those); no datum planes
  or sketching on a face (planes are XY / XZ / YZ with an offset). The solver is a local one: a sketch that can be flipped
  (an arc the other way round) stays on the side where it was typed. No picking edges or faces on the
  model: fillet and chamfer choose edges by a rule (all, vertical, top ...).
- Loft joins exactly two sections. Sweep needs the path on the XY plane. Shell opens the top or bottom face only.
- A pattern or mirror repeats a shape-making feature, not a fillet.
- No assemblies, 2D drawings, surfacing, sheet metal, simulation or analysis. See the NX feature list in the chat.
- LGPL-2.1: OpenCascade is LGPL; check with your legal adviser before selling.
