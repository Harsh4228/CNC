# Blade and impeller machining: what the public literature says, and what our code still needs

**NOT BUILT.** This is a reading summary so the work can be planned later. No blade or impeller program is made by our code, and
nothing here is proven on a machine. Short facts in our own words; each with its source. Several pages could not be read in full
(see "Not read" at the end).

## 1. How it is normally done

1. **Split the geometry.** The model is divided into hub, shroud (the outer stock boundary), blade, fillets and, if present, the
   splitter blade; the user also gives the blade count so one blade passage can be repeated around the axis.
   Sources: Autodesk PowerMill "Blade finishing" help (components hub, shroud, fillets, left / right blade, splitter; one blade or
   all blades; total blade count) [1]; CTE / trade articles through search extracts [2]. Confidence: high for the component list, medium for the order.
2. **Rough between the blades.** Bulk material in each passage is removed first, usually with a tapered ball end mill, leaving an even
   stock allowance on hub and blade (radial and axial thickness are separate settings in [1]). The UC Davis example roughs with an R3 x 10 deg
   tapered ball mill at 8,000 rpm, 1 mm depth, 2.4 mm stepover in aluminium [3]. Research on blisks says rough milling comes first, then a
   boundary contour on the blade surface is set, and the finishing pass reaches tolerance [4]. Confidence: medium (one example, aluminium).
3. **Finish the hub.** A pass over the hub (floor of the passage) at fine stepover, the tool kept off the blades; it can be shaped for
   appearance or flow (OPEN MIND, search extract) [5]. UC Davis: R2 x 10 deg tapered ball mill, 12,000 rpm, 0.3 mm depth and stepover [3].
4. **Finish the blades.** The hardest step: blades are thin and twisted, so the tool axis must be controlled while the tool follows the
   blade (search extract of a trade article) [2]. Two common ways: **flow-line / point milling** with a ball or tapered ball end (tool
   follows the natural parametric lines of the surface; SolidCAM "flow line cutting" [6]) and **swarf / flank milling** with the side of
   the tool when the blade is ruled enough (SolidCAM swarf uses the full cutting length for better finish and less time [6]).
   Care: where blade width changes, a flow-line path can "squeeze" and rub [6] (extract). Confidence: medium.
5. **Tilt and lead angles.** The tool axis is tilted sideways (tilt) and forward / backward along the path (lead / lag) from the surface
   normal; CAM lets you set both and limit them [6]. A blisk paper reports lead and tilt set relative to the path direction in NX, with
   a minimum lead of -30 deg (negative = tilted back) in one case, and that about 25 deg inclination gave a better surface in an earlier
   study [4]. These are examples, not rules. Confidence: low for any number.
6. **Gouge and collision checks.** Tool and holder are checked against the part, hub, neighbouring blades and the shroud; links and
   approach moves are gouge-protected; a bad tool-axis point is fixed by tilting or retracting along the axis (SolidCAM [6]; GibbsCAM
   tutorial, extract). A research paper on split-blade impellers describes making collision-free cutter motions with smooth
   orientations [7] (extract). Confidence: medium.
7. **Smooth the tool axis.** Axis changes between neighbouring points must be smooth, or a rotary axis jerks and leaves marks;
   most systems offer a smoothing or limiting option on the tool axis (not described in detail by the pages read). Confidence: low.
8. **Tools.** Tapered ball end mills (small taper angle, e.g. 10 deg) for roughing and finishing in deep narrow passages [3]; barrel and
   circle-segment cutters are used for large-step finishing in the literature, but no page read here gave data. Confidence: low.

## 2. What our code already has

| Piece | Where | State |
|---|---|---|
| Machine kinematics typed by the shop (table-table, head-table, head-head), forward and inverse angles, limits, singular pole warning | `docs/cam-kinematics.md`, `apps/api/src/modules/cam/kinematics.ts`, `apps/web/src/lib/kinematics.ts` | maths tested, not proven on a machine |
| Machine simulation of travels and boxes | `apps/web/src/lib/machineSim.ts` | experimental |
| Flow-line finish preview on a synthetic surface (WAVE / BLADE / CYLINDER), ball radius, lead angle, stepover, retract | `apps/web/src/lib/multiaxis.ts` (`flowLines`, `makeFlowFinish`) | preview only, synthetic surfaces |
| A release gate: no multi-axis machine program leaves unless kinematics and the control's own TCP words are typed and confirmed | `kinematics.ts` `releaseBlockers` | in place |
| Surface finishing and rest roughing on 3-axis (Z-level, scallop) | `surface*.ts` | proven on synthetic models only |

## 3. What is still missing for a real blade / impeller program

1. **Blade geometry from real CAD.** Hub, shroud, blade and fillet surfaces as separate faces from a STEP file (we read faces, but
   free-form blade surfaces are only partly read, and there is no way to pick "this face is the hub").
2. **Passage and blade-count model.** Repeat one passage around the axis; splitter blades.
3. **Roughing between blades** (3+2 or simultaneous), with stock allowance from the finish surfaces.
4. **Tool axis control on real surfaces:** surface normal, lead and tilt with limits, tool axis smoothing, and avoiding the pole.
5. **Gouge and collision check of tool AND holder** against blades, hub and shroud (needs the holder outlines in the fixture library).
6. **Swarf (flank) path** for ruled blades, with a tolerance check against the real surface.
7. **The machine's own words**: TCP on / off, rotary limits, max rotary feed, how a block with rotary axes is interpolated. Only the
   shop can give these (G43.4 / M128 / TRAORI differ by control; we never write them on our own).
8. **Proof**: a real part cut in soft material on the real machine, with measured error.

**What blocks a real program right now:** items 1, 4, 5 and 7 (real geometry, tool-axis control, holder collision, and the machine's own
TCP words). Until then the module may only make previews.

## Sources

1. Autodesk PowerMill help, Blade finishing: https://help.autodesk.com/cloudhelp/2022/ENU/PWRM-ReferenceHelp/files/GUID-F46C317C-5946-4163-9928-EDB43A1969E3.htm (read)
2. CTE magazine, "The impeller, quintessential example of 5-axis machining" https://ctemag.com/node/29394 (404 on fetch: only a search extract seen)
3. UC Davis IMS lab impeller example: https://ims.engr.ucdavis.edu/?p=245 (read)
4. Blisk machining paper (MDPI Applied Sciences 2024, 14(10), 4015): https://www.mdpi.com/2076-3417/14/10/4015 (search extract; not opened)
5. OPEN MIND impeller / blisk page: https://openmind-tech.com/en/cam/5-axis-milling/impeller-blisk (search extract; not opened)
6. SolidCAM Simultaneous 5x Milling: https://solidcam.com/cam-modules/simultaneous-5x-milling/ (read)
7. Springer, Int J Adv Manuf Technol 2011, tool orientation for impeller blades: https://link.springer.com/article/10.1007/s00170-010-2701-8 (paywall redirect: only the search extract)

## Not read

The Siemens NX Turbomachinery tech tip gave only an outline (setup, roughing, blade finishing). The MMS articles returned 403. The
GibbsCAM MultiBlade PDF was only seen in a search extract. Treat every number above as an example from one source.
