# UI audit: Sales, Dispatch and Customer portal

Scope: `pages/sales/**`, `pages/dispatch/**`, `pages/portal/**`, `components/sales/**`, `components/dispatch/**`.
Method: code reading only (no browser was available), so layout findings are from class names and structure.

Status: FIXED = changed in this pass, OPEN = not changed (reason given).

## P1 - what a first-time viewer sees first

| # | Screen | Finding | Status |
|---|---|---|---|
| 1 | Quotation page | Header carried up to 7 buttons in one row (Print, Recalculate, Send, Accept, Extend, Revise, Mark Lost); two cards of label/value rows; no single main action | FIXED: one main button by status (Send / Accept), Print visible, the rest in a "More" menu; four summary tiles (status, customer, valid until with days left, grand total); details and amount as titled sections |
| 2 | Sales order page | Four cards with mixed sizes; Close and Cancel both prominent; item table wrapped in a horizontal-scroll div | FIXED: tile row, Close order is the one main button, Cancel is outlined, table scrolls inside itself |
| 3 | Invoices, Credit notes, Dispatch notes lists | Row action cells held 3-4 buttons side by side (Print, E-invoice, Credit note, Send) that clip on a narrow table | FIXED: one visible action by status plus a "More" menu per row; clicks no longer also open the row |
| 4 | Customer portal orders | Order card title row did not wrap (long PO text pushed the status off the card); item rows overflowed on a phone; no summary | FIXED: wrapping header, wrapping item rows, tiles for orders / open / pieces to come / late |
| 5 | New invoice | One flat grid mixing the note picker, dates, tax and notes | FIXED: two titled sections, plain labels, one-line hints |
| 6 | New dispatch note | `w-80` select and a 3-column grid with no small-screen step | FIXED: full width on small screens, 2 columns from `sm`, 3 from `lg`; transport section explains that only the date is required |

## P2 - consistency and wording

| # | Finding | Status |
|---|---|---|
| 7 | Quotation list showed corrupted text ("â€¦") in the RFQ column | FIXED |
| 8 | Invoice list: "Balance" column filtered as a date | FIXED (number) |
| 9 | Header jargon: "Quot#", "RFQ#", "DN#", "Actions" column titles, "New DN" | FIXED where in scope (Quotation no., Enquiry, empty action header, New dispatch note) |
| 10 | List descriptions such as "Manage customer sales orders" say nothing | FIXED: one line saying what the screen is for |
| 11 | Mixed button casing ("New Quotation", "Add Item", "Report Complaint") | FIXED to sentence case on the screens touched |
| 12 | Empty line-item states did not name the next step | FIXED on quotation and order |

## P3 - OPEN (not done, with reason)

- Line-item tables on the quotation and order pages use an extra "Details" column to show the expandable price build-up / batches. It works, but a proper expand row needs a change to the shared `DataTable`, which this task may not edit.
- `QuickQuoteForm` (about 430 lines) is one long form; it would benefit from titled sections and a sticky summary. Not restructured: it has the densest logic and I could not check it in a browser.
- `RFQDetail`, `ComplaintForm`, `CreditNoteForm`, `CustomerReturnDetail` were read only for obvious defects (none that break layout) and otherwise left alone.
- Print views (`QuotationPrint`, `InvoicePrint`, `DispatchNotePrint`, `CreditNotePrint`) were not changed: they render the company layout and are driven by shared print components.
- Nothing was verified at 1024 / 1280 px in a browser.

## New building blocks (local to sales)

`components/sales/DocBlocks.tsx`: `StatTile`, `StatTileRow`, `Section`, `Facts` / `Fact`, `MoreMenu`.
`components/sales/docLogic.ts` (tested): `quotationPrimary`, `portalSummary`, `daysLeft`.
If the shared foundation gains equivalents, these should be swapped for them.
