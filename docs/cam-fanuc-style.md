# Fanuc standard program style (from public sources)

CAM settings -> Program -> **Program style** -> *Fanuc standard (from public sources)*. Off by default: with "Default" every
program is byte for byte what it was. The user's own **Shop style (PI-1729)** is not touched by this.

It changes only the **layout and safety lines** of **Fanuc milling** programs (dialect Fanuc, program opens with `%`). It never
changes a cutting move: a test compares every cutting line before and after. Siemens, Haas, Mitsubishi, Heidenhain and lathe programs are
left as they are. Running it twice gives the same text.

## What was found, and what was not

Read in 2026-12 (full list with URLs and what was checked: `apps/api/src/modules/cam/reference/sources.ts`, rules in
`reference/fanucMill.ts`):

| Source | Kind | Confidence |
|---|---|---|
| Haas Mill Programming Workbook 2015 (sample program, H address page) | maker manual of a Fanuc-like control, NOT Fanuc | high for the layout, medium for "this is what Fanuc does" |
| Older Haas workbook on engr.psu.edu | same | high |
| LibreTexts CNC Language and Structure (course notes) | university notes | medium |
| FANUC India training slides, programming example | maker training, seen as a re-upload | medium |
| Industrial Monitor Direct, Fanuc tool changes G28/G30 | blog | low |

**Not found:** a Fanuc primary manual (for example B-64304EN for 0i-MD) could not be read. Only re-uploads and search extracts came
back, so no rule is marked from a Fanuc manual. The G28 / G30 / G49 variants below come mostly from the blog and the Haas text and need
to be confirmed on your own machine. Also not found, so the style never writes them: **M19** (spindle orient) and **M99** as the end of a
main program. The mmsonline G28 article and the Haas web manual returned 403 and were not read. A real Fanuc VMC program of yours is still
the best proof: compare it with this style once you have one.

## Rules (each written line has a rule id)

| Rule id | What the style writes | Source | Confidence |
|---|---|---|---|
| safe-start | `G17 G21 G40 G49 G80 G90 G94` (G17 first, then units, cancels, G90, G94) | LibreTexts, Fanuc India (G21 G94), blog | medium |
| position-line | `G90 G54 G00 X.. Y.. S.. M03` (G90 and the speed on the same line; taps keep their own spindle start) | Haas workbook | high |
| length-offset | `G43 H.. Z.. M08` (H before Z) | Haas workbook, Fanuc India | high |
| cancel-g49 (variant) | `G49` before the return home | Haas (G28 cancels it), blog (do not rely on it) | medium |
| return-g28-g30 (variant) | `G91 G28 Z0.` or `G91 G30 P2 Z0.` | blog, Haas | low |
| return-xy (variant) | at the end: Z home, then `G91 G28 X0. Y0.`, or Z only | LibreTexts, Fanuc India vs Haas | medium |
| no-stop-before-end (variant) | no `M01` right before `M30` | Haas, LibreTexts | medium |

Already the same in our default output, so left alone: `%` and the O line with a bracket comment, `T.. M06`, `G80`, `M09`, `M05`,
`G91 G28 Z0.`, `G90`, `M30`, closing `%`.

## Where sources disagree: options, in plain words

Shown in CAM settings once the style is chosen, saved in the browser with the other settings, sent as `fanucStd` (Zod `fanucStdSchema`,
optional, partial).

- **Go home with**: *G28* (machine zero, the usual) or *G30 P2* (second reference point; only if your builder set it as the tool change height).
- **At the program end**: *Z, then X and Y* (course notes, Fanuc India; the default) or *Z only* (Haas sample).
- **Write G49 before going home**: yes (default) or no.
- **Keep an optional stop (M01) right before M30**: no (default) or yes.

## Honest limits

- Not tried on any machine. Layout only; nothing here proves a tool change height or a reference point.
- Saved operation lists (Saved lists) and the 3+2 / roughing routes do not carry the options yet: they use the defaults when the style is on.
- Tests: `apps/api/tests/fanuc-std.test.ts` (off by default, cutting lines unchanged, twice = once, options, every rule has a known source, schema).
