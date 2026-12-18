# Proving a CAM program on a real machine

Nothing our CAM makes has run on a real machine yet. These three tools make the first proof (shop program PI-1729 is the
reference) easy and recorded. They do not make a program safe: only the control's graphics, a dry run and a measured first
part do that.

## 1. Prove-out record (per NC program version)

Where: Engineering → NC Programs → a version → tab **Prove-out** → *Proof record*.

Five steps: read-through of the code, graphics / dry run on the control, single-block first run, first part measured against
the drawing, first-off sign-off. Each entry has who did it, when, a result (Pass / Fail / Note) and a note. A first part that
passes needs a small table of measured values: feature, drawing size, measured (the gap is shown, not judged: no tolerance is
stored here). Entries are added, never changed; the newest Pass / Fail of a step is its result, older ones stay in the history.

Proof state (shown as a badge on the version page, on the setup sheet and in the CAM **Check** step):

| State | Rule |
|---|---|
| Proven: not yet | No step has passed yet |
| Proven: dry run done | Newest dry-run entry is Pass |
| Proven: first part passed | Newest first-part entry is Pass |
| Proven: failed | The newest entry of any step is Fail (record it again after the fix) |

It is information only. Release works as before (`PROVEN` → `RELEASED`); the screen just shows how far the proof is. It does
not replace the first-off approval of a prove-out run.

- Table `nc_prove_out_entries` (migration `0130_puzzling_cassandra_nova`), company database, audited as `NC_PROVE_OUT_RECORDED`.
- API under `/api/v1/engineering/nc-programs`: `GET /:id/versions/:vId/prove-out`, `POST` the same path (needs `engineering.edit`),
  `GET /proof-by-revision/:revId` (for the CAM Check step). The setup sheet data carries `proof`.
- Code: `engineering/ncProveOut.logic.ts` (rules), `ncProveOut.service.ts`, `controllers/ncProveOut.controller.ts`;
  web `components/engineering/ProveOutPanel.tsx`, `ProofBadge.tsx`.

## 2. Program compare

Where: the same tab → *Compare with shop program*. Paste the shop's own program or open its file (up to 600 KB, 6000 blocks);
`POST /:id/versions/:vId/compare` (needs `engineering.edit`) compares it with the version's NC file. Nothing is saved.

It ignores line numbers, comments, the program-number line and spacing, and reads `10.`, `10.0` and `10` as the same. Blocks are
lined up by the longest common run of equal blocks. For blocks that differ, each differing word is named by kind (tool, speed,
feed, offsets, cycle, depth, position, M-code, move type) with a plain-words note. The summary lists tool order, cycles used,
cutting moves, blocks that moved, and the estimated cutting time of both from the existing time readers (`codeTime.ts`,
`codeTimeLathe.ts`; rapids and tool changes are not included). It never says which program is right.

Limits: it does not understand macros, sub-programs or Siemens `CYCLE` lines (they are compared as text, and the time reader
counts them as not read). Cycle names are the common Fanuc meanings; a lathe and a mill use some G-numbers differently.
Code: `cam/programCompare.ts`; web `ProgramComparePanel.tsx`. Tests: `apps/api/tests/nc-prove-out.test.ts`.

## 3. Measured sizes

Where: CAM → CAM fixtures → **Enter measured sizes**. Four tabs (chuck, soft jaws, vice, tool holder); each field says where to
measure and what the simulator does with the number (the same mapping as `fixturePresets.ts`):

- Chuck: outside diameter and thickness are used; through-hole and rpm are only stored.
- Soft jaws: jaw height (or length) and outside diameter are used.
- Vice: jaw height limits the grip, body height minus jaw height gives the base, length is used; jaw width and opening are only stored.
- Holder: nose diameter and gauge length are used; the flange only gives a warning; total length and rpm are only stored.

A row saved here has source `measured` ("Measured by you" in the table) and is used like any other fixture. A holder is four
numbers, not an outline: the simulator has no holder profile yet.

## What is NOT proven

All of this was built and unit-tested without a machine. The record is only as good as the people who fill it in.
