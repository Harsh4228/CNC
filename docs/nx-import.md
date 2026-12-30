# Import from NX

One button, **Import from NX**, on an item's **Routing** tab (needs `engineering.edit`). It reads an NX part's CAM work and
proposes routing steps; nothing is saved until the engineer presses **Save routing**.

## Two kinds of file

| File | Gives | How |
|---|---|---|
| **NX export `.json`** (best) | setups, operations in order, tools with Ø / R / length / number, feed, spindle speed, depth, the machining time NX has for each operation, NC program groups | the SpindleIQ journal runs inside the shop's own NX (Tools → Journal → Play) and writes `<part>_spindleiq_cam.json` next to the part. The journal is `nxImport/nxExportJournal.ts`, downloadable from the dialog (`GET /engineering/nx-import/journal`) |
| **NX part `.prt`** | the tools (names; Ø / R from the names, **length and flute length stored in the file**), the NC program names, the NX versions, how many CAM nodes, and per operation the **spindle speed, cutting speed, feed and machining time** | `nxImport/nxCamFile.ts` reads the names out of NX's object store, `nxImport/nxParams.ts` the numbers (below). All operations land in **one** step: the file does not say which setup an operation is in, so the engineer splits it |

## How the numbers in a `.prt` are read (`nxImport/nxParams.ts`)

Worked out on one real NX 12 part (PI-694) by searching the bytes for known tool sizes (9.99, 9.98, 15.99, 3.58 …):

- NX's object store keeps a parameter as `id · flags (01 01 | 01 02 | 05 01) · value`. The id is NX's own parameter number
  (UF_PARAM): 1000 tool diameter, 1001 tool length, 1002 flute length, 1005 corner radius, 0xfa5 spindle speed, 0xfa3 cutting speed,
  0x8e machining time (min), 0x94 its cutting part, 0x8f path length (mm, kept in a separate table in the same order as the operations).
- A number is a double written as 8 big-endian bytes **with the exponent lowered by 0xFE** (`30 4f fa e1 47 ae 14 7b` = 15.99), or, when
  round, cut to `50 b1 b2 b3 00`. A whole `02 00` / `00 00` is 2 / 0.
- **How it was checked**: path ÷ machining time comes out as a round feed for every operation (250, 400, 600, 1300, 1600, 4000 mm/min), and
  cutting speed × 1000 ÷ (π × spindle speed) gives the tool diameters (31.9, 15.9, 39.8, 45.0, 80.0). The code repeats this check: if
  the feeds of the paired path lengths are not round, the path lengths and feeds are dropped and only speeds and times are used.
- **Copies**: NX keeps each operation several times. Operations equal in spindle speed, cutting speed, path (mm) and time (to 0.01 min)
  count once; the notes say how many copies were merged. Two truly identical operations would also merge, so check the total.
- **Tool length**: a tool's record holds no numbers; the values sit in blocks per tool, tied to the tool by diameter and corner radius.
  A square tool name never takes a radius tool's block, and when two tools share a diameter the length is used only if their blocks agree.
  75 mm length / 50 mm flute are NX's defaults for a new tool; the notes warn when they appear.
- **Cutting data per tool** (Vc, feed per rev): operations do not name their tool, so an operation is tied to a tool by the diameter its own
  speeds imply, and only when exactly one tool in the file has that diameter (two Ø16 tools: none is guessed).
- **Not read**: which setup or tool an operation belongs to, depths of cut. One real file only — another NX release may store the tables differently,
  in which case the reader finds nothing and the notes say the file holds no machining times.

## What becomes of it (`nxImport/nxPlan.ts`)

- **One routing step per NX setup** (MCS / WORKPIECE group), operation "CNC milling" of the operation master (made once, `OP-CNC-MILLING`).
- **Cycle time** = the sum of NX's machining times of the setup + tool changes (each change of tool × the CAM machine's tool-change
  seconds, 6 s when the shop has none). An operation with no generated toolpath has no time: the step counts the timed ones only and the
  notes say how many. No time at all → the cycle time stays empty.
- **Load / unload** = `HANDLING_MIN.VMC`. **Setup time** = `setupMinutes()` (median of 5+ recorded setups of the machine type, else the allowance).
- **Tools** in order of first use, each with cutting speed (π·Ø·rpm/1000) and feed per rev (mm/min ÷ rpm) from its first operation that has both. They are matched to the
  tool master by name / code (`planTools.resolvePlanTools`); the rest are added there.
- The setup name, programs and operation list go into the step's work instructions; the step note says it came from NX.
- Saving replaces the routing steps (refused when job cards use them), puts the routing back to Draft and writes an audit entry
  `ROUTING_IMPORTED_FROM_NX`. Drawing-dimension links of the replaced steps are cleared, as with an AI plan.

## Honest limits

- The journal could not be run against a real NX when it was written: every read is guarded, what NX does not answer is left empty and
  listed in `problems`, and the file carries a `debug` part naming what NX offered. The first run on a real NX may therefore give a
  partial file; send it back and the journal is adjusted. The time unit is taken as minutes.
- Only milling setups are planned (machine type of the VMC kind); turning from NX is not imported.
- The `.prt` reader was checked on one real NX 12 part (28 tools, 10 programs, 47 operation records); other NX releases may store records differently. The machining times are NX's own; whether they match the machine depends on the feed and rapid settings in NX.

## Tests

`apps/api/tests/nxImport.test.ts` (synthetic NX store, export file, plan maths, journal text). Not covered by an automated test: the database
write in `nxImport.service.ts confirmNxImport` (no throwaway Postgres on the dev machine) and the NX journal inside a real NX.
