# UI audit - foundation (shared components, layout, auth, dashboard)

Scope: `components/shared`, `components/ui`, `layouts`, global CSS, `pages/dashboard`, `pages/auth`.
Method: code reading only (no browser was available), so visual claims are inferred from class names.

## Findings
| Area | Finding | Action |
|---|---|---|
| Page header | Title and description sat on one baseline row; the description was cut to one line with `truncate`, so longer help text was lost | Stacked: title above, description wraps to 2 lines |
| Page width | Content ran full width with no maximum; on 1440+ screens lines got very long | Page content capped at 1600 px, centred |
| Spacing | Mixed `gap-2/2.5/3/4`, `mb-4`, `space-y-1.5` with no rule | 4/8 px scale documented in `ui-guide.md`; header, dashboard grids moved to gap-4/5 |
| Type scale | Page title 18 px, section titles 14 and 16 px, labels 10 to 12 px | Page title 20 px, section 16 px, body 14 px, caption 12 px |
| Cards | `Card` header title had `leading-none` and no wrapping, so two-line titles overlapped | Titles wrap with normal line height; new `SectionCard` truncates one-line titles with a tooltip |
| Dashboard | Six KPI tiles in a row from 1280 px (cramped); five-column split from 1024 px | Six across only from 1536 px; split from 1280 px |
| Buttons | `PageHeader` forces `h-9` on every nested button; hierarchy (one primary) was not documented | Documented; one primary per view |
| Tabs | Tab triggers could not shrink and were never limited, long labels widened the bar | Triggers capped at 16 rem, truncate, bar scrolls sideways |
| Empty states | No shared component; each page wrote its own | Added `EmptyState` |
| Stat tiles | `KPICard` (uppercase tiny label) and `MiniStat` only; no tile with tone and unit | Added `StatTile` (kept both old ones) |
| Steppers | CAM had its own step bar, nothing shared | Added `Stepper` (labels truncate with tooltip, row scrolls) |
| Help text | Long hints printed on screen | Added `InfoHint` ((i) with tooltip) |
| Sidebar | 8 groups; CAM added three loose top-level links; group names unclear ("Master", "Quality & Tools", "Finance & HR" that also held Dispatch and Safety); labels could overflow at 256 px | CAM is now one group with 3 children; groups renamed Setup, Business, Operations, Quality & Shop, Dispatch/Finance/HR (one group, "Dispatch, Finance & HR"), Insights & Settings; labels truncate |
| Top bar | Search had no flexible width; user name could push the bell out | Search takes the free space, user name truncates, role shown as words, bell has an aria-label |
| Login | Error only appeared as a toast that disappears | Inline error alert as well; wider card, more padding |
| Focus states | Buttons, tabs, inputs have focus rings (ok); sidebar links rely on browser default | Left as is; noted |
| Dark mode | Not present (single light theme) | Out of scope |
| Responsive 1024/1280/1440 | Sidebar 256 px + padding leaves ~740 px at 1024; sidebar starts collapsed under 1024 (good) | No change |

## Not fixed here (belongs to module owners)
Module pages still carry their own card styles, 8-column strips and button walls; they should adopt `SectionCard`,
`StatTile`, `EmptyState`, `Stepper` and the rules in `ui-guide.md`.
