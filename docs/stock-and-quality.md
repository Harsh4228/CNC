# Stock overview, outward register, stock count, QC decisions and rework

How the stock modules fit together. Each kind of stock is moved on its own screen; the overview and the registers only show.

| Module | What it is for |
|---|---|
| Purchase | every entry: orders, goods received, bills |
| Stores → Overview | see everything we hold, with value at cost and reorder flags |
| Stores → Stock Count | check the shelves against the system and post the differences |
| Dispatch → Outward Register | everything that left the shop, with its invoice, e-way bill and vehicle |
| Dispatch → Rejects & Returns | settle rejected goods (return to customer or supplier, keep as scrap) |
| Dispatch → Scrap Sales | sell scrap as a tax invoice (see `billing.md`) |
| Quality → Piece Decisions | QC measures and decides accept / rework / reject |
| Quality → Rework | pieces waiting to be redone, and redone pieces waiting for QC |

## Stock overview (`GET /stores/stock-overview`)

Value is only given where a cost exists: raw material (material unit cost), goods we bought (bought price per piece), scrap
(the type's price per kg). Work in the shop and finished goods have no cost basis, so they are counted in pieces and left
out of the total — the page says so. A line with no price shows "no price", never 0.

Reorder levels (`items.reorder_level / reorder_qty`, `materials.…`) are set with the pencil on a line (`PUT /stores/reorder-levels`, permission
`stores.edit`). An item is "below" when our own shelf stock plus finished goods available is under its level; a material when the
available lots are. The order suggestion is the set quantity, else what brings stock back up to the level. Level 0 or empty = not tracked.

## Outward register (`GET /dispatch/outward`)

A union of dispatch notes (dispatched / delivered), return challans, scrap sales and job-work challans, newest first, up to 1,000 lines
(the page says when it was cut). Filter by date and kind. Cancelled scrap sales stay in the list, marked, and are left out of the totals.

## Physical stock count (`/stores/stock-counts`)

1. **Make a sheet** (scope: raw material lots, item lots, scrap, or all). The sheet holds the system quantity at that moment.
2. **Count**: type the counted quantity per line, save as often as needed. Blank = not counted; 0 is a real count. Pieces must be whole numbers.
3. **Post**: for every counted line the difference (counted − sheet) is applied to the stock *as it is at posting*, so a movement made while counting is kept.
   Material lots get a stock-ledger ADJUSTMENT, item lots an item-ledger ADJUSTMENT (a lot at 0 becomes DEPLETED), scrap a scrap-ledger ADJUSTMENT. The reason on each is "Stock count SC-…".
   All in one transaction, locks taken in a fixed order. If a lot cannot take the correction without going below zero (stock was issued meanwhile) the whole posting stops with a message; cancel and make a new sheet.
4. A posted or cancelled count cannot be changed. Ledger rows are never edited — a count only adds correcting rows.

## QC decisions and rework

* The operator measures at the tablet: readings saved with `stage = 'PROCESS'`. QC measures in Quality → Piece Decisions (or uploads a report): `stage = 'FINAL'`. Both are kept; the screen shows them side by side with the limit judgement.
* QC then decides per piece (`piece_decisions`, immutable history):
  * **Accept** — the piece is OK. Accepting a piece the readings say is NG needs a reason (a concession).
  * **Send for rework** — QC picks the operation to redo from; that operation goes to REWORK and every later started operation goes back to QUEUED. The task is reopened, and the operator redoes it from the tablet (rework pieces are already startable). A redone piece shows in Quality → Rework "redone, waiting for QC" until QC decides again.
  * **Reject** — the piece is REJECTED with a reason, a piece-log row and an NCR are booked; scrap by weight is booked when the batch completes (`bookScrapForCompletedWorkOrder`), once.
* Decisions need the batch to be open (RELEASED or IN_PROGRESS): a batch completes the moment every piece is OK at the last operation, and a COMPLETED batch is never reopened. To let QC decide *after* the machining, add a last "Final inspection" operation to the routing: the pieces stay open until QC accepts them.
* A decision that takes back a piece already moved to finished goods is refused with a message (move it back first).

## Rejects & Returns

Rejected goods are settled in Dispatch (`/dispatch/rejects`); Stores → Stock → Rejected is read only and links there. Own-material batches with
rejected / scrapped pieces are listed too (kind `OWN_BATCH`): they have nothing to return, and their scrap is booked when the batch completes.
Permission: `stores.edit` or `dispatch.edit` can settle.

## Not built

* Valuation of work in the shop and finished goods (no cost basis).
* Count by location / bin (the shop has no bins yet), and a blind count (system quantity hidden from the counter).
* Auto purchase request from a reorder flag.
