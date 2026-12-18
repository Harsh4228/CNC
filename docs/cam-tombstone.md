# CAM: tombstone / pallet setups, and rotate / scale of features

Notes for the two additions of this round. Not proven on a real machine and not looked at in a browser.

## 1. Tombstone, pallet and fixture-plate setups (VMC)

**What it is.** Several parts or several faces are fixed at once. Each *position* has its own work offset and, when the table
turns, its own angle. One program runs the positions in order. Screen: Code step, mill programs, fold
**Tombstone, pallet and fixture setups** (under the program tabs).

**Data.** Table `cam_setup_positions` (migration `0128_cam_setup_positions`, in each company's own database through `db`):
setup name, kind (tombstone / pallet / fixture plate), machine (from `cam_machines`), position number (the run order), label,
work offset `G54`-`G59`, the machine position of the work zero (X, Y, Z, as the control's position screen shows it, all three
or none), rotary axis (A or B) and angle, notes. Positions are switched off, never deleted; changes are written to the audit log.
Routes: `GET /cam/setups`, `POST /cam/setups`, `PUT /cam/setups/:id`, `POST /cam/setups/program` (read `cam.view`, change `cam.use`, staff only).

**The one program** (`apps/api/src/modules/cam/setups.ts`, pure functions):
- The programs already made for each position (Fanuc or Siemens text) are given to the positions on the screen. Each program's
  start and end are cut off; every `G54`-`G59` the generator wrote is replaced by the position's offset. One `%`, one program number, one `M30`.
- Between positions: a comment line, then (Fanuc) `G91 G28 Z0.` and `G90` (Z to the machine home), then, if the position turns the
  table, `G00 B90.` (axis word and angle only). The generator already ends each tool with the same Z-home move.
- Each position is checked on its own with the machine check (`machineCheck.ts`) from **its own** work zero position:
  travel, speed, feed, rotary axis. Tool numbers over all positions are compared with the machine's tool pockets.
  No work zero position typed in: that position's travel is **not checked**, said in words, verdict "Do not run".
- The layout is checked: same offset twice, same zero at the same angle, an angle with no axis, an axis the machine does not have.
- The setup sheet (in the panel, under the verdict) lists each position: offset, angle, zero position, tools, travel verdict.

**Refused, in words (not guessed).**
- `G54.1 Pxx` / `G154 Pxx`: no primary manual for it was read for this project. Six positions at most (G54-G59); a program that
  already uses them is refused.
- A position program that sets a coordinate system itself (`G92`, `G10`).
- One program for Haas, Mitsubishi or Heidenhain ISO: those controls are made by translating the Fanuc text and the added lines
  (`G28`, the axis move) are not confirmed for them. The position list and checks work; run each position's program one after the other.
- Turning the rotary axis inside a **Siemens** program: the Siemens words for it were not confirmed.
- Rotary index words are plain axis moves (`G00 B90.`). Some machines index with an M-code or a pallet-change macro; this is not
  written. Check how your machine does it before the first run.

**Not done.** Tool numbers are not re-ordered across positions (a tool used at two positions changes twice). No collision check of
the tombstone body, the pallet or the parts against the tool and holder. Offsets are not measured or written to the control;
each must be measured with the table at the position's angle. The engineering NC-program setup sheet (Sheets & Release) is
not linked to these positions: the sheet is the one in this panel.

## 2. Rotate and scale of features (by hand, VMC)

In the by-hand operation form, fold **Pattern and mirror**: new fields **Rotate** (angle, centre) and **Scale** (factor, centre).
Done on the features (`transform.ts`), like pattern and mirror, never on code text:
- Rotate and scale **add places**: for every pattern place, one more place turned and / or resized about the point given.
  The model's own feature stays where it is. Order: pattern, then rotate / scale, then mirror.
- A copied **hole** keeps its diameter (only its place is scaled). A copied **pocket** is resized in plan; its depth stays.
- Scale factor is limited to 0.25-4 (not 1); angle -360 to 360 (not 0). Outside that: refused in words.
- Refused when the copy leaves the block, lands on another hole or inside another pocket, or when the cutter is **too big** for a
  scaled pocket (its narrowest side is less than the cutter diameter plus 0.01 mm; this test is on the bounding box, so a pocket
  with narrow corners or islands can still be too tight: check the notes and the simulation).
- Open pockets and steps are not copied; a hole is not checked against pockets (a hole inside a pocket's floor is normal).

**Not done, and why.**
- *Free tool paths* (planar contours of free edges `E0...`): refused. An edge is a wall of the model; a rotated or scaled copy
  would cut where the model has no wall. They need a path-only operation that does not exist yet.
- *Patterns of automatic programs*: not made. An automatic program cuts every feature of the model; a copy would be outside it.
  Propose operations (by hand) turns the model's features into an operation list, and those operations take a pattern, rotate, scale or mirror.
