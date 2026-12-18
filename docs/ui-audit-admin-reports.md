# UI audit: Admin, Platform, HR, Finance, Reports

Scope: `pages/admin`, `pages/platform`, `pages/hr`, `pages/finance`, `pages/reports`, `components/hr`, `components/settings`.
Method: reading the code (no browser was available, so nothing here was checked visually). Status shows what was
changed in this pass.

## P1 - first-view problems

| # | Screen | Problem | Status |
|---|---|---|---|
| 1 | Admin > Company settings | One endless page: profile, preferences, storage, avatars, NC check, modules, rules, counters, WhatsApp, machine connection stacked in two-column cards; the Save button sits in the header far from the fields; the preference selects did not mark the form as changed. | Fixed: left menu with 8 sections (one visible at a time), titled groups, sticky save bar that shows when there are unsaved changes, Discard. |
| 2 | Admin > Roles & Permissions | Permission groups in a 2-column grid from `xl` (cramped at 1280 with the sidebar); every permission shows a mono key line; no way to see only what a role has. | Fixed: 2 columns only from `2xl`, "All / Granted only" switch, sticky role list, clearer empty state. Search + filter logic moved to `permissionMatrix.ts` with tests. |
| 3 | Platform > Companies | Heading is a bare `<h1>`; only the name is clickable; empty state has no next step. | Fixed: shared `PageHeader` with count, whole row opens the company, empty state with "Show all". |
| 4 | Reports (OEE, Cost, Quality, Order progress) | Filters are loose unlabelled date inputs and selects that wrap unevenly. | Fixed: `ReportFilterBar` with labelled From / To / selects in one bordered bar. |
| 5 | HR > Salary month table | 13 columns, `min-w-[1100px]`: horizontal scroll at 1280 with the sidebar open. | Fixed: 10 columns (Earnings stacks basic, overtime, incentive; PF / ESI stacked), `min-w-[900px]`, narrower inputs. |

## P2 - consistency

| # | Problem | Status |
|---|---|---|
| 6 | Platform pages (Overview, Activity, Admins, Branding, Platform settings, AI billing) use hand-made `<h1>` instead of `PageHeader`. | Fixed. |
| 7 | Finance shop-cost summary: 6 tiles in a row from `lg` (about 125 px each, rupee values clip). | Fixed: 3 per row until `2xl`. |
| 8 | Finance Tally export: 4 columns from `lg`; receivables ageing strip used `sm:grid-cols-5`. | Fixed (`xl`, `md`). |
| 9 | Users screen: a long help paragraph under the header. | Shortened. |
| 10 | HR Employees: no empty message with a next step. | Fixed. |
| 11 | Company detail (platform): long company names could overflow the header. | `break-words`. |

## P3 - not done (needs a browser pass or product decision)

- HR Attendance table still uses `min-w-[820px]` (fits at 1280, scrolls below about 1100).
- HR Employee detail (534 lines) has many tabs and a 4-column grid at `sm`; should be regrouped into Overview / Pay / Training / Documents after a visual check.
- Reports `OperatorShiftReport` and `MachineHourlyReport` have wide tables inside `overflow-x-auto` cards; acceptable, but column groups could be collapsed.
- Report charts use fixed hex colours instead of theme tokens (owned by the shared theme).
- Per-card save buttons inside Company rules, WhatsApp, Operator panel cards remain (each saves its own data; the page-level sticky bar covers only profile, documents and preferences).
- Plain-language review of label text on HR training forms and finance cost forms was not done screen by screen.
