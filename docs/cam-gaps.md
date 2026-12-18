# CAM gaps closed (no machine needed)

Not proven on a real machine. Written together with `docs/cam.md`.

## 1. Fixture library in the simulator
`components/engineering/NcFixtureFill.tsx`, shown in `NcStockPanel` when "Chuck and jaws" / "Vice" is on. A chuck, soft jaws or vice
from the library fills the collision shapes (`fixtureToSettings`); on a mill, a holder fills holder diameter and length
(`holderToToolDims`). A size the fixture lacks keeps the simulator's assumption; the notes under the box say which.

## 2. Tool life used
- `cam_tool_specs.used_minutes` and `used_reset_at` (migration 0128).
- When an NC program version is **released**, one run of the program (cutting minutes per tool number, read from the code)
  is added to the library tool with that tool number. Only when exactly one active library tool has that number.
  A program that cannot be read adds nothing and never stops the release. Audited (`ADD_TOOL_LIFE_USED`).
- Reset: CAM tool library, open the tool, **Start count again** (`POST /cam/tool-library/:id/reset-life`, `cam.use`, audited).
- The By hand screen sends the used minutes with the life, so the tool-life notes use what is left.
- Warning (amber from 80 % used, red when used up) on the setup sheet tool table and on the routing step tool line.
- Lathe minutes: `codeTimeLathe.ts` reads the lathe program (see 5).
- Limit: the count is "minutes per released run", not per part made. Edit nothing by hand: reset when a tool is changed.

## 3. Pick a planar contour on the model
Edge features (step wall, boss, opening edge) now carry the model faces that lie on them (`manual.ts`). In Planar milling
(contour, face; not floor clean) a click on a step wall, boss side or boss top ticks the edge. The block outline
(E0 / E1) has no face and stays a list choice.

## 4. G41 / G42 arc lead-in: still refused
Fanuc alarm 034 reads "NO CIRC ALLOWED IN ST-UP/EXT BLK" (series 16i/18i list) / "ONLY G00/G01 ALLOWED IN STUP/EXT BLK"
(series 0 list): start-up and cancel of cutter compensation in G02 / G03 is an alarm. So an arc lead with compensation on
is correctly refused. Sources (alarm lists that quote the text; not the paid programming manual):
https://manualmachine.com/fanuc/b64305en/24332684-alarm-list , https://studylib.net/doc/8255427/fanuc-series-16i-160i-160is-modelb-series-18i-180i-180is

## 5. Cycle time for the lathe and automatic programs
`codeTimeLathe.ts` reads the generated text: G99 feed per rev, G98 per minute, G97 rpm, G96 surface speed (rpm from the
diameter, held to G50 / G92 S), G00 rapid, G01, G02 / G03 (radius R), dwell, tool change by T word. `/cam/generate` now returns
`time` on each lathe setup and on each automatic drill / mill program. G70 is read from its profile blocks. **G71 / G72
roughing and G76 are estimates** (metal area / depth of cut; Fanuc thread passes from the first depth by the square-root rule,
written from memory, not from a primary manual) and are counted in `estimated`. Not read: other cycles (counted in `unread`).

## 6. Edits kept between item Manufacturing steps
Dimensions and Routing stay mounted (hidden) once opened, and the Dimensions / Drawings switch inside the Drawing step does too,
so unsaved edits are not lost. They are lost on a page reload or leaving the item page, as before.

## 7. Item list "Ready to make"
`readyToMake` on `GET /master/items`: a current drawing revision with a model file, an active routing with steps, and a
released current NC program version.

## 8. Quick Quotes
Operation name match on convert is exact and case-insensitive (no `%` / `_` wildcards). A hand step is filed as deburring only
if its name says so, inspection if it says inspect / check, else assembly (the generic hand type). Convert locks the quote row
(`FOR UPDATE`) and rechecks, so two clicks make one item. "Margin %" is shown as "Markup %" (price = cost x (1 + markup %)).
Delete writes an audit entry. The list is paged (25 per page, one query for all steps).
