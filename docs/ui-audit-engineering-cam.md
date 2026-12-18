# UI audit — Engineering, Ballooning, CAM

Scope: `pages/engineering`, `pages/ballooning`, `pages/cam`, `components/engineering`. Found by reading the code
(not by looking in a browser). "Fixed" means changed in the same commit as this file.

## Priority 1 — first-view problems

| # | Screen | Problem | Status |
|---|---|---|---|
| 1 | NC program version | Header held title, 4 badges and 2 buttons in one row; version and status were hidden in a long title | Fixed: program, version, status, code source and simulation result are badges under the title; the header keeps only the buttons (Download for NX, Edit as new version) |
| 2 | NC program version | Five tabs with long names ("Simulate on 3D model") in a bar that could widen the page; tab 1 and tab "Simulation" were easy to confuse | Fixed: shorter names (Setup plan, G-code, 3D preview, Simulation record, Sheets & release), bar scrolls inside itself with a fade on the hidden side, one plain-language line under the bar says what the tab is for |
| 3 | NC program version | Step bar at the top overflowed on phones, labels wrapped badly | Fixed: scrolls in itself, labels sized per screen |
| 4 | Simulator | Toolbar of 7 controls in a loose row; 3D height fixed at 50vh (too small on tall screens, too large on tablets); code and 3D side by side from 1024px, which squeezed both | Fixed: toolbar is one bordered bar (Show tool, Material and clearance, Edit code, Check as the one primary button, Save code only when there is something to save); 3D height is clamped; side by side only from 1280px, below that the 3D view comes first and the code under it; playback bar boxed and every icon button labelled |
| 5 | Drawings list | Five text buttons per row (Approve, New Rev, AI / Dimensions, Edit, Revisions) made the table wider than the page | Fixed: Approve stays (it is the next step) and the rest sit in one "More actions" menu with plain names |

## Priority 2 — consistency

| # | Screen | Problem | Status |
|---|---|---|---|
| 6 | NC code source (inside G-code tab) | Sub-tabs looked as heavy as the main tabs | Fixed: `ScrollTabs secondary` is a lighter, smaller bar |
| 7 | Drawings | Tab "Unassigned" needed explaining | Fixed: "Not linked to an item" |
| 8 | Ballooning editor | "Not saved yet" was small coloured text | Fixed: warning badge in the header. Save is the only primary button |
| 9 | CAM Lathe options | Bare `grid-cols-3` squeezed on phones | Fixed: one column, three from `sm:` |
| 10 | Drawing, NC program, PPAP lists | Mixed capitalisation ("Upload Drawing", "Last Updated") | Partly fixed (Drawings); the rest follow the shared-component guide |

## Priority 3 — not done here (note for the owners)

- The item routing step (`pages/master/RoutingProcessEditor.tsx`: Timing, Tools & inserts, Dimensions, Files,
  Process, Setup & NC program, Work instruction) lives in `pages/master`, outside this area. It has 6-7 tabs with
  a second tab level; it should use `ScrollTabs` (and `secondary` for the inner level) when its owner works on it.
- `NcSimulator` is still one 570-line component; its Checks box and the Material and clearance panel should become
  collapsible sections.
- `StepWorkInstructionPanel`, `SetupSheetView`, `SetupPlanPanel` were read but not restyled: their cards have
  several buttons each; check them in a browser at 1024px before changing.
- The CAM job screen (Model / Setup / Operations / Code / Check) already has steps; "Make code" appears in the header
  and again inside Operations. Keep the header one as the single primary button and rename the inner one when that
  screen is next touched.
- None of this was checked in a browser (see the commit report).
