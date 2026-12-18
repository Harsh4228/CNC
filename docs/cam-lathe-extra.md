# CAM lathe extras: polar milling, Y axis, G83 and G50

Notes for the three lathe items that were marked "not built". Code: `apps/api/src/modules/cam/latheFace.ts` (plan, lines, source table),
`lathe.ts` (block `LIVE_FACE`, Haas G83), `apps/web/src/pages/cam/LiveFaceMill.tsx` (settings), `apps/web/src/lib/ncSim.ts` (simulator).
Tests: `apps/api/tests/lathe-face.test.ts`, `apps/web/src/lib/ncSimFace.test.ts`.
The rule we kept: a word is written only when a maker's document says how. The source table is `FACE_SOURCES` in `latheFace.ts`.

## What was read

| Source | What it gave | Confidence |
|---|---|---|
| Mitsubishi 700/70 Series Programming Manual (Lathe System) IB-1500057F, PDF from the maker, sections 6.10 and 13.5.1 | G12.1 / G13.1 (G112 / G113 as alternative): own block, linear and circular moves allowed, no plane change inside, T before the mode, not with G96, hypothetical axis is zero where the mode starts, F in mm/min on the polar plane, tool radius compensation only started and ended inside the mode. G83 face drilling: `G83 X C Z R Q P F K M`, R is incremental from the initial point, return amount is parameter #8013 | High (PDF text read) |
| FANUC 0i-TD operator manual B-64304EN, copy on SlideShare | G12.1 / G13.1 format, polar plane = one linear axis + hypothetical axis, limits, sample program (X diameter, C radius). The G83 and G50 pages were not in the text we could read | Medium (third-party copy of the maker manual) |
| Haas Y-Axis Lathe Applications Training Manual Rev D (Haas Technical Publications, 2016), PDF | Y axis: X is a diameter, Y a radius, plus Y is towards the operator, travel +/- 2.0 in, home Y before X; planes G17 (XY, axial milling), G19 (YZ, radial), G18 restored after; direct XY milling examples; G112 / G113 with G17 and XY moves (X appears as radius in the example); live tool G83 example `G83 G98 X C Q R Z F`, then `C120.` `C240.`, then `G00 G80` | High for the Y axis, Medium for G112 and G83 (one worked example each, read from its numbers) |

The Haas online G-code pages (G83, G50, G112) answered 403 to our fetch, and the Fanuc 16/18 manual copy also: not read.

## 1. G12.1 polar milling: built

Confirmed from two makers, so it is written. Setting "Live tool pockets and slots wider than the tool", method "Polar interpolation".
- **Fanuc and Mitsubishi:** `G12.1` ... `G13.1`, each alone in its block, the hypothetical axis written as `C`. X is a diameter by default (Fanuc sample program);
  Mitsubishi has parameter #8111 for this, so there is a checkbox. No plane word is written (not confirmed for Fanuc).
- **Haas:** `G17`, `G112` ... `G113`, `G18`, the hypothetical axis written as `Y`, X as radius.
- The tool is first put at C0, X on the C0 side, with Z above the face. The path is the tool centre (no G41 / G42, so the rule "do not start or end compensation outside the mode" cannot be broken), straight G01 rows only, no arcs.
  Rows run along X and step across; levels step down. Pockets across the axis work (X goes negative), which a Y axis lathe without X below centre cannot do.
- **Pocket checks (refused in words with numbers):** smaller than the tool, long side not given as length, deeper than the tool reach, deeper than the part allows, far corner closer than 0.5 mm to the outside, nearer than 0.5 mm to a bore, row step more than the tool diameter, outside pockets (polar is the end face only).
- A `Z` move is written inside the mode (plunge). The Haas example does that; the Fanuc and Mitsubishi text we read did not forbid it and did not say it is allowed. The note in the program says so: check on the control's graphics.
- Not proven on a machine. C direction, the zero of C and what X means on a given Mitsubishi must be checked on the first part.

## 2. Y axis milling: built (plain moves, no special word)

Setting method "Y axis". Needs only G17 / G19 / G18 (plane words the Haas manual shows) and G00 / G01.
- End face pocket (plane G17): X (diameter) and Y move across the face; off-centre pockets of any size at least the tool.
- Outside pocket (plane G19): the tool comes in along X, rows run along Z and step across in Y, at a C angle; flat floor at a given distance from the axis. Refused if the side of the pocket would stand below the surface at the edge.
- Machine limits are settings: Y travel each side (default 50.8 mm = the Haas 2 in; other machines differ), X below centre (default 0: a pocket that needs X below the centre line is refused and polar is suggested, as the Haas manual does).
- We write `G00 Y0.` at the end, not `G53 G00 Y0.`: whether machine Y0 is the centre line is the machine's matter. The Haas rule "home Y before X" is in the note.
- No arcs, so G17 / G19 matter only to the machine. Corners are rounded by the tool's own radius.

## 3. G83 and G50

**G83, live tool front drilling cycle: built for Haas only.** Setting "Axial holes" in live tooling, choice "G83 front drilling (Haas)".
Written as `G83 X.. C.. Q.. R.. Z.. F..` (R and Z absolute, X diameter) then `G80`, as the Haas manual's example. A hole not deeper than 3 diameters, or with peck 0, uses `G81` (Haas lists G81 for axial live tooling). Q is the peck.
**Still refused for Fanuc:** the Fanuc operator manual page was not readable, and the older secondary-source form we had (`X C Z R Q P F K M`) is the same as Mitsubishi's, whose R is incremental from the initial point: a form that differs between makers cannot be guessed.
**Refused for Mitsubishi:** the manual was read, but its R and Z meaning, the parameter-set return amount and the C-clamp M-code in the block differ from the Haas form. It needs its own tested writer and a real control to confirm; not done.
**G83 for the fixed-tool centre drill (`drill.cycle`) stays refused:** the Haas example is for live tooling.
The simulator draws the Haas G83 line at the X and C of its block.

**G50 remains refused (work shift `G50 X Z`).** No maker document that we could read gives the form, and which meaning G50 has (speed limit, or coordinate shift) depends on the G-code system of the control (Fanuc parameter 3401) and on the maker (Haas: speed limit only). The speed limit `G50 S` / `G92 S` is already written. Choose G54 to G59 and set it on the machine.

## What the simulator does

- A lathe program with any Y word, or with G12.1 / G112, is read as a flat plane: (X, Y) or (X, hypothetical axis) is turned into radius and C angle in pieces of at most 0.5 mm, so the existing 3D view and stock removal work. Negative X is a point on the far side (angle +180).
- `(POLAR X IN RADIUS)` / `(POLAR X IN DIAMETER)` in the program tells it how X is read; without it G112 is radius and G12.1 diameter.
- Without Y words and polar words nothing changes (a test checks this).
- The simulator draws a point for the tool and does not know machine travel limits or kinematics (that is the "machine simulation" item, still not built).

## Not verified

No run on a real lathe or control. No database-backed test, no browser run of the new settings block (type check, lint and build only). The Fanuc G12.1 plane word, Z moves inside the mode, and the sign of Y against C were not confirmed.
