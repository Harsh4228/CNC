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

## Make STEP for CAM
Saves the tree, asks the worker for the STEP file and uploads it through the ordinary `POST /cam/models` (so it
appears in the CAM list and opens in the CAM workspace). The first file is `<name>-3D`; later ones add the time to the
model number so nothing is overwritten. The part remembers the revision of the last STEP.

## Tested
`lib/cad/cadBuild.test.ts` runs the real kernel under Bun and checks volumes (extrude, holes, counterbore, revolve,
fillet, loft, sweep, patterns, mirror, scale), STEP and mesh output, and that failures are reported per feature.

## Not done / limits
- **Not run in a browser or against a database.** The screen, the worker in a real browser and migration 0133 were not
  exercised (no local Postgres, and never test on production).
- No sketch constraints or dimension-driven sketches: loops are typed by numbers. No picking edges or faces on the
  model: fillet and chamfer choose edges by a rule (all, vertical, top ...).
- Loft joins exactly two sections. Sweep needs the path on the XY plane. Shell opens the top or bottom face only.
- A pattern or mirror repeats a shape-making feature, not a fillet.
- No assemblies, 2D drawings, surfacing, sheet metal, simulation or analysis. See the NX feature list in the chat.
- LGPL-2.1: OpenCascade is LGPL; check with your legal adviser before selling.
