# UI audit: Master Data screens

Scope: `apps/web/src/pages/master/**` and `components/master/**` (not `ItemDetail` and `itemDetail/ItemManufacturing`,
which are being rebuilt separately). Audited by reading the code; not checked in a browser.

Status: FIXED = changed in this pass, OPEN = still to do.

## P1 - first-view problems

| # | Finding | Status |
|---|---|---|
| 1 | Long create forms (Vendor 14 fields, Instrument 16, Material, Item) were one flat grid in one card: no groups, no idea what matters | FIXED: `ui/FormSection.tsx` - titled sections with a one-line hint, two columns, shared sticky Cancel/Save bar |
| 2 | List empty states said only "No records found." with no next step | FIXED: Items, Operations, Routings, Vendors, Materials, Machines now say what to do (button named, not repeated) |
| 3 | Row "..." menu on Items opened the item as well (menu click bubbled to the row click) | FIXED |
| 4 | Icon-only buttons without a name (row menus, arrow buttons in vendor tables, Materials Edit/Lots/Ledger) | FIXED: `aria-label`s; Materials row actions now carry text |
| 5 | Jargon: "PM Schedule", "OEE Analytics", "Cost Heads", "Machine Rates", "Supplier Performance", "Goods Receipts", category placeholder `MACHINED_PART` | FIXED: plain names (Service plan, Utilisation (OEE), Shop costs, Hourly rates, Supplier rating, Goods received) |
| 6 | Bare `sm:grid-cols-4/5` grids squeeze at 640-1024 px (machine and vendor summaries, machine fields) | FIXED: 2 columns first, 3-4 from `lg`/`2xl` |
| 7 | Page descriptions like "Manage parts and items master data" | FIXED: say what the list is for |

## P2 - open

| # | Finding | Why open |
|---|---|---|
| 8 | Items table has 12 columns; most are optional. Needs a default column set | DataTable (shared) owns column visibility; a default-hidden option is a shared change |
| 9 | `VendorDetail` has 11 tabs (customer and vendor in one screen); tab bar scrolls but is crowded | Needs grouping of tabs (shared `AppTabs`) |
| 10 | Edit (existing) forms for items/machines live in the detail screens - `ItemDetail` is being rebuilt elsewhere | Not in scope |
| 11 | `RoutingProcessEditor` (650 lines) step tabs: 8 tabs per step; heavy screen | Needs a design decision, not a restyle |
| 12 | `Shifts` and `OutsideWork` use hand-made labels/inputs instead of `FormField` | Low risk, cosmetic |
| 13 | Tools / Inserts / Gauges list pages have no explicit empty-state text for "no records at all" vs "filtered out" | Needs a DataTable flag for "filtered" |
