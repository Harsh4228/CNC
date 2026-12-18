# CAM probing routines (Fanuc and Haas)

Made by `apps/api/src/modules/cam/probeRoutine.ts`. Route: `POST /cam/machines/probe-routine` (cam.view; with `code` it also puts the lines in the program),
`GET /cam/machines/probe-words` (the word table). Screen: Code step, mill tabs, "Probing routines made by CAM". No schema change.
**Nothing here has run on a machine.**

## Words and sources (`reference/probing.ts`, `reference/sources.ts`)

| Word | Control | Meaning | Source, confidence |
|---|---|---|---|
| G31 | Haas | skip move; needs a feed word, no G41/G42, feed below F2500 mm/min | Haas manual, high (not re-read: the page answered 403 when re-checked) |
| #5061 to #5066 | Haas | skip position per axis | Haas manual, high |
| M79 / M78 | Haas | M79 alarms if G31 got no signal; M78 is the opposite | Haas manual, high |
| #3000=n (message) | Haas | programmed alarm, stops motion | Haas manual, high |
| G31, #5061 to #5066 | Fanuc | same use | secondary sources only, medium |
| #3000 | Fanuc | programmed alarm | secondary sources only, low |

With no probe signal the recorded position is the end of the programmed move. So every G31 is followed by a comparison of the skip position with the
commanded end point (and M79 on Haas).

**Not written, on purpose:** Siemens MEASURE, Heidenhain TCH PROBE, Renishaw G65 P98xx macros, Mitsubishi skip variables. No primary source was found.
Use the typed-template probing panel for those controls. The routine panel says so in words.

## What a routine does

Routines: surface X / Y / Z, bore, boss, web, pocket centre, corner, tool length and tool diameter on a setter. Each part routine runs in SET mode (writes offsets)
or CHECK mode (in-process measure: only compares with the tolerance).

- Rapids (G0) only in XY at safe Z, or to safe Z. Every move toward the part is G1 at the positioning feed, then one G31 at the probe feed (at most 2500).
- Checked before any code: ball radius, approach distance (1 to 50), over-travel (0.5 to 50), probe feed (not faster than the positioning feed), tolerance (smaller than the
  approach and the over-travel), bore or pocket too small for the ball (needs 1 mm of room, and 0.5 mm more than the approach), depth below safe Z, scratch variables.
- After each G31: `#3000` stops the program on **no touch** (skip position equals the end point), **already triggered** (skip position equals the start), and after the
  measuring on **out of tolerance**. Haas also gets M79 after each G31.
- Results: `#var = #var + [actual - target]` into the typed offset variable. All checks come first, the writes last.
  Tool length writes the length itself (`#var = skip - setter top`, measured with G49) and tool diameter writes the diameter or radius: they are not increments.
- Scratch variables only #100 to #180 (or #500 to #980) upward; system variables are refused. Offset variables are accepted only in #500-#999, #2001-#2999,
  #5201-#5326, #10001-#13999. That is a guard, not a claim of what each number means: the person confirms it in their manual.
- Optional typed "probe on" and "probe off" lines and a probe tool number (T, G43). Lines with G31 or #3000 are refused.

## Assumptions to prove on the machine

- The skip position is read in the work coordinates and is the ball centre (the probe's length offset reaches the ball centre); the surface is skip plus or minus the ball radius.
- Metric (G21), the work offset already chosen in the program, G90.
- Tool length: tool length offset cancelled (G49) while measuring; the setter top Z is the setter top in work coordinates. Tool diameter: tool length offset on (G43 H), the tool must not turn unless the setter maker says so.
- Fanuc: confirm G31, #5061 and #3000 in your manual (secondary sources only). Haas feed limit is read as "at most 2500" here.

## Not done

Probing on the 4th/5th axis, stylus length compensation, probe calibration routines, writing to G54.1 offsets without a typed variable, any check that the path is clear of the part
(the picture shows it, nothing checks it), and any run on a real machine. The machine check skips the lines between the PROBING markers.
