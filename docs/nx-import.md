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
- **Default lengths**: a new NX tool starts with length 75 / flute 50 (mills) or 50 / 35 (drills). A tool still at that pair was never measured, so
  no length is taken for it and the notes say how many tools that is.
- **Not read — which setup or tool an operation belongs to, depths of cut.** What was found on PI-694: NC program groups list their operations as
  consecutive object tags (`N001_16.MPF` → 3, `N002_16.MPF` → 2, … about 22 operations in the 10 programs), but the file has 47 operation
  records, so some records may be operations no program uses, and the object tags are delta-coded (many objects carry no tag of their own).
  The parameter blocks do not carry the owner's tag either. Without a file of known content to check against, a mapping would be a guess,
  so none is made: a `.prt` import stays one step. The journal `.json` has the setups.
- **Checked on**: `PI-694_MID-DOOR-HEADER.prt` (28 tools, 10 programs, 47 operation records), an older save of the same part (48 records), and
  `PJ-400.prt`, a different part (29 tools, 136 nodes, 40 operation records, feeds again round: 400 / 600 / 1200 mm/min; no `.MPF` program groups —
  it names operations by setup instead, `1_40FMC_RF`, `21_40FMC`). All NX 12.0.1.7. The one byte that differs between files is the reference
  inside the name header (`a7 01 66 80 <x> 03`), which the reader now takes as any value. Another NX release may differ further.

## What becomes of it (`nxImport/nxPlan.ts`)

- **One routing step per NX setup** (the top group of the operation's geometry branch = the MCS), or **per NC program**: the dialog's "Cut into steps by"
  (`?groupBy=setup|program` on the preview) re-reads the same file the other way. The default is always NX's setups; when NX has one setup and several
  programs a note says so, because a shop's setup often runs several programs. Operation "CNC milling" of the operation master (made once, `OP-CNC-MILLING`).
  Inside a step the operations follow NX's program order.
- **Cycle time** = the sum of NX's machining times of the setup + tool changes (each change of tool × the CAM machine's tool-change
  seconds, 6 s when the shop has none). An operation with no generated toolpath has no time: the step counts the timed ones only and the
  notes say how many. No time at all → the cycle time stays empty.
- **Load / unload** = `HANDLING_MIN.VMC`. **Setup time** = `setupMinutes()` (median of 5+ recorded setups of the machine type, else the allowance).
- **Tools** in order of first use, each with cutting speed (π·Ø·rpm/1000) and feed per rev (mm/min ÷ rpm) from its first operation that has both. They are matched to the
  tool master by name / code (`planTools.resolvePlanTools`); the rest are added there.
- The setup name, programs and operation list go into the step's work instructions; the step note says it came from NX.
- Saving replaces the routing steps (refused when job cards use them), puts the routing back to Draft and writes an audit entry
  `ROUTING_IMPORTED_FROM_NX`. Drawing-dimension links of the replaced steps are cleared, as with an AI plan.

## The journal (format version 2)

`nxExportJournal.ts` is a Python 3 NX Open journal, checked **by member name** against the NX Open reference (never run in a real NX):
`Operation.GetToolpathTime / GetToolpathCuttingTime / GetToolpathLength`, `ParentGeometry / ParentProgramOrder / ParentMachineTool / ParentMachineMethod`,
`NCGroupCollection.Create…ToolBuilder(tool)` (`TlDiameterBuilder`, `TlHeightBuilder`, `TlFluteLnBuilder`, `TlCor1RadBuilder`, `TlNumberBuilder`, `TlDescription`),
`OperationCollection.Create…Builder(op)` with `FeedsBuilder.FeedCutBuilder / SpindleRpmBuilder / SurfaceSpeedBuilder` and `DepthPerCut` (or `CutLevel.GlobalDepthPerCut`).
It also asks NX for the same **parameter numbers the `.prt` stores** (`UFSession.Param.AskDoubleValue`: 1000 diameter, 1001 length, 1002 flute length, 1005 corner radius;
142 machining time, 148 its cutting part, 143 path length, 4005 spindle speed, 4003 cutting speed) as a fallback, and scans every numeric parameter of the first two operations
and the first tool into `debug.ufScan` (12 s at most each) so the depth-of-cut number can be found from a real file. `parseNxExport` takes a builder value first, then the
`uf` value; a feed is taken only in a unit it understands (mm/min, mm/rev), never converted from inches; a tool at NX's default length (75/50, 50/35) gets no length.
A journal 1 file is still read. The MES side was run against a stand-in `NXOpen` (not in the repo) — it proves the Python runs and the JSON reads, nothing about NX itself.

**What the first real run is for:** compare `uf` with the builder values and, for PI-694, with the numbers decoded from the `.prt` (e.g. operation machining times 0.362, 0.417, 0.949 … min);
read `debug.firstBuilder` / `debug.ufScan` to fix what came back empty.

## Honest limits

- The journal could not be run against a real NX when it was written: every read is guarded, what NX does not answer is left empty and
  listed in `problems`, and the file carries a `debug` part naming what NX offered. The first run on a real NX may therefore give a
  partial file; send it back and the journal is adjusted. The time unit is taken as minutes.
- Only milling setups are planned (machine type of the VMC kind); turning from NX is not imported.
- The `.prt` reader was checked on two NX 12 parts (see above); other NX releases may store records differently. The machining times are NX's own; whether they match the machine depends on the feed and rapid settings in NX.

## Tests

`apps/api/tests/nxImport.test.ts` (synthetic NX store, export file, plan maths, journal text). Not covered by an automated test: the database
write in `nxImport.service.ts confirmNxImport` (no throwaway Postgres on the dev machine) and the NX journal inside a real NX.

## Which file to use (updated)

The journal `.json` is the main route: NX writes the setups and each operation's tool itself, so it is exact for any part. The `.prt` is the quick fallback.
From the `.prt` the importer also lists the numbered operations named in the file (`35_6EM_`, `8_8EM_` …, `nxCamFile.isOperationName`) in the step's work
instructions, each with the tool its name points at (`toolFromOperationName`: only when exactly one tool has that word; 6EM is not 16EM). That is read from
names, so the text says "from the name". Checked on `PJ-400.prt`: 42 numbered names, 17 tied to one tool. The setup of an operation is still not read from a `.prt`.
