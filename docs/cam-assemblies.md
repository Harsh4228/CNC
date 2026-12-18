# CAM: assemblies and IGES

## STEP assemblies: choosing the part and the fixtures
A STEP file with several bodies is an assembly. The reader (`step.ts`, `stepAssembly.ts`) lists the bodies with name, path,
size and box. Until someone chooses, the largest solid is the part.

- **Saved per drawing revision**, in the model editor's overlay row (`cam_model_edits.assembly`, jsonb
  `{ occurrence, fixtures }`). Migration `0130` adds the column (made with `bun run db:generate`). The model file is never changed.
  Saving the model editor does not touch the choice; "Clear edits" keeps it.
- **API** (`/cam/models/:revId/...`): `GET assembly` (bodies, saved choice; `?occurrence=&fixtures=a,b` looks at another choice
  without saving), `PUT assembly` (`cam.use`, Zod `assemblyChoiceSchema`), and `GET shape` takes the same query.
  Every program, list and view reads the part through `readModel()`, which applies the saved choice.
- **Screen**: Model step → "Part and fixtures" (`AssemblyPanel.tsx`): radio = the part, tick = a fixture. Shown only for an
  assembly file.
- **Fixtures as obstacles**: each fixture body becomes a box in the part's machining frame (`fixturesFromModel` in
  `modelEdits.ts`) and joins the hand-drawn fixtures in the static clearance check (`clearance`) and in the simulator's
  fixture list. The 3D view also draws the fixture bodies' real faces in amber.
  The box is a safe stand-in: a clamp whose box reaches over the part gets the "occupies space" warning even if its metal does not.
  3D roughing and finishing do not check their paths against fixtures (there was no such check before).

## IGES (.igs / .iges)
`iges.ts` reads ASCII IGES (80-column records, sections S G D P T) into the same face model as STEP, so holes and pockets are found
the same way. Accepted at upload in CAM.

Read: trimmed surfaces (144) on planes (190, 108), cylinders (192), cones (194), spheres (196), tori (198) and rational B-spline
surfaces (128); a bare 128 patch (its four edges are the outline). Boundaries: 142 curves on a surface through their 3D curve,
lines (110), circular arcs (100), B-spline curves (126), composite curves (102). Transformation matrices (124), D exponents,
Hollerith strings, custom delimiters, and units (flag 1 to 11, or by name).

Refused in plain words (and counted in the model note): B-rep solids (186), assemblies / instances (308, 408, 412), surfaces of
revolution, tabulated cylinders, ruled, offset, bounded (143) and spline (114) surfaces, conic arcs, outlines that exist only in
the surface's (u, v) space (no 3D curve), outlines that do not close, plane or round surfaces without an outline. A file with
nothing readable is refused whole. Faces not read count as free-form faces, so the 3D-work screens refuse such a model.

**Inside / outside is worked out, not read.** IGES has no face orientation. `orient()` meshes every face and tests a point just off each
face against the whole shell by ray parity (3 rays, 2 of 3 must agree). This needs a closed shell; with faces missing, the note
says which way those face may be wrong. An open surface model gives unreliable bores / bosses.

Not read: IGES assemblies, "model space scale" (global field 13), colours, layers.

## Not verified
Only hand-written IGES files (`tests/helpers/igesWriter.ts`) and STEP assemblies from `stepAssemblyWriter.ts` were tested. No real
IGES from SolidWorks, NX, CATIA or Creo, no real assembly with a vice, and no DB-backed run of the new endpoints.
