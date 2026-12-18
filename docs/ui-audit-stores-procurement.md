# UI audit: procurement, stores, tool room, scrap

Method: code read of every page in `pages/procurement`, `pages/stores`, `pages/toolroom`, `pages/scrap` and their
components. Nothing was checked in a browser. Items are ordered by how much they hurt a first impression.

## P1 (fixed in this pass)
| Screen | Problem | Fix |
|---|---|---|
| Purchase order detail | Header held up to 6 equal buttons; status shown as small grey card text; key numbers not tiles | One lead button per status (Send / Receive goods / Close PO), the rest under "More"; status badge plus big tiles (value, received %, pending lines, expected delivery); vendor and details in titled sections that wrap long values |
| Item stock lots table | 5 to 6 stacked buttons in every row | "Issue" stays; Make batch, Hold, Release, Return, Correct moved under a row "More" menu |
| Goods receipt list | Filter panel was a wall of 6 inputs | Dates and quick ranges stay; part, vendor, customer, source fold under "More filters" (open automatically while one is set); receipt detail shows Received / Accepted / Rejected as tiles |
| Item stock detail, batch detail, tool usage | 8 and 6 tiles in one row at xl width: cramped, clipped numbers | Max 4 per row (3 on tool usage) |
| Direct receipt, item inward, RFQ form | 5-column input grids and 6-column line rows at 768 to 1024 px | 1 / 2 / 3 / 5 columns by width; RFQ line row goes 6 columns only from xl |
| Page headers | Descriptions of 100+ characters (truncated to one line anyway) on 12 screens | Rewritten to one short line |
| Purchase order list | Status filter pills showed raw codes; no row click; empty state generic | Plain labels, whole row opens the order, empty state names the next step |

## P2 (not done, recommended next)
- `MaterialIssuance`, `MaterialRequests`, `ItemInward`, `CutBars`: long modal forms are not split into titled sections; use `Section` from `components/procurement/StatTiles.tsx`.
- `DebitNoteForm` (table min width 760 px) and `PurchaseRfqDetail` (min 560 px) still scroll sideways below about 800 px.
- `MaterialLotsTab`, `RejectedStockTab`, `ItemBatches`: the same "many buttons in a row" pattern as the item lots table.
- Sticky action bar (`StickyActions`) is built but only the shared `FormPage` footer is used on the long forms; adopt it where forms do not use `FormPage`.
- Remaining `any` typing warnings (50 eslint warnings, 0 errors) in these folders.

## P3
- Scrap screens are already tidy (KPI row, one primary button); only wording polish left.
- Print pages were not touched.

## Local building blocks
`components/procurement/StatTiles.tsx` (`StatTile`, `StatTiles`, `Section`, `Fact`, `StickyActions`) and
`components/procurement/docStatus.ts` (pure helpers, tested in `docStatus.test.ts`). They live here because the shared
foundation is being changed by another task; they can be folded into it later.
