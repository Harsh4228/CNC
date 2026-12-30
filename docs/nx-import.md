# Import from NX

One button, **Import from NX**, on an item's **Routing** tab (needs `engineering.edit`). It reads an NX part's CAM work and
proposes routing steps; nothing is saved until the engineer presses **Save routing**.

## Two kinds of file

| File | Gives | How |
|---|---|---|
| **NX export `.json`** (best) | setups, operations in order, tools with Ø / R / length / number, feed, spindle speed, depth, the machining time NX has for each operation, NC program groups | the SpindleIQ journal runs inside the shop's own NX (Tools → Journal → Play) and writes `<part>_spindleiq_cam.json` next to the part. The journal is `nxImport/nxExportJournal.ts`, downloadable from the dialog (`GET /engineering/nx-import/journal`) |
| **NX part `.prt`** | the tool names (sizes read from the names: `MILL-10R2` → Ø10 R2), the NC program names, the NX versions, how many CAM nodes | `nxImport/nxCamFile.ts` reads the names out of NX's object store. NX keeps feeds, depths, lengths and times in a closed binary format that is **not** read: nothing is guessed |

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
- The `.prt` reader was checked on one real NX 12 part (28 tools, 10 programs); other NX releases may name records differently.

## Tests

`apps/api/tests/nxImport.test.ts` (synthetic NX store, export file, plan maths, journal text). Not covered by an automated test: the database
write in `nxImport.service.ts confirmNxImport` (no throwaway Postgres on the dev machine) and the NX journal inside a real NX.
