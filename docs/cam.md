# CAM — machining code from a STEP model

A separate module (`cam`, menu **CAM**). Switch it on per company: super admin → Companies → Modules.
Permissions: `cam.view` (open models, make code), `cam.use` (upload, change the route).

## What it does
1. Upload a STEP file of one part (`.step` / `.stp`, AP214 or AP242, up to 20 MB), optionally linked to an item.
   The **3D model** tab shows it at once: click a face for its size, click a second to measure, cut it open, and
   see every diameter and radius of the item's drawing checked against the model.
2. **Make code** reads the model's exact surfaces (no AI) and writes:
   - lathe programs for two clampings (end A, end B): G72 facing, G71 roughing, G70 finishing (Fanuc);
   - in the lathe programs: straight-walled grooves plunged with the grooving tool (width and reach set on screen; its
     offset is its chuck side corner), and G76 threads on the diameters marked under **Lathe threads** (two-line
     G76, Fanuc 0i and later);
   - drilling / tapping programs per side (Fanuc or Siemens).
3. Shows the tool path, hole positions and which diameters took their aim from the
   item's ballooned drawing (middle of the tolerance).
4. **Update route** adds the setups as route steps, or sets the time of a step. The route goes back to Draft.
5. A program can be saved to a route step as a draft NC program (needs Engineering); prove-out and release as usual.

Making code changes nothing.

## Not done
Grooves with angled or rounded walls and undercuts (reported, not cut), grooves narrower or deeper than the tool,
slots, pockets, 3D surfaces, 4th / 5th axis, countersinks, radial holes (listed only), collision check with chuck, jaws or fixtures. Which holes are tapped is
chosen by the person: the model does not carry it.

**Every program must be checked on the control's graphics and dry run before cutting.**

## Code
`apps/api/src/modules/cam/`: `step.ts` (reader), `features.ts` (profile and holes), `lathe.ts`, `mill.ts`.
Web: `apps/web/src/pages/cam/`; the 3D view's triangles and measuring are in `apps/web/src/lib/camMesh.ts`. Tests build their own STEP files: `apps/api/tests/helpers/stepWriter.ts`.
