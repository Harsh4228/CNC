# UI audit: production, shop floor, quality, maintenance, safety

Scope: `pages/production`, `pages/shopfloor`, `pages/quality`, `pages/maintenance`, `pages/safety` and their
components. Done by reading the code; nothing was checked in a browser. Status: DONE = fixed in this pass,
OPEN = still to do.

## P1 - blocks first impressions

| # | Screen | Problem | Status |
|---|--------|---------|--------|
| 1 | Batch detail (`WorkOrderDetail`) | Header held up to 7 buttons side by side (Release, Quality reports, Finished goods, Send to customer, Hold, Resume, Cancel). Two primary-looking buttons at once. | DONE: one primary action chosen by batch status (`planWoActions`), the rest in a "More" menu; Cancel is red inside the menu. |
| 2 | Batch detail | Counts (quantity, OK, rejected, open) were bare text, no tile edge; label "OK (last operation)" was jargon. | DONE: bordered tiles, labels truncate with a tooltip, 2/3/6 columns by width, "OK pieces". |
| 3 | Operator panel (`shopfloor`) | Many controls under 48px: header icon buttons (32-36px), piece chips (28px), measure chips (36px), retry buttons (36px), timer log toggle (40px). Hard with gloves. | DONE for the listed controls (44-48px). OPEN: header icon buttons in `TaskExecution` are 44px, not 48px, to keep the header bar height. |
| 4 | Quality / maintenance / safety lists | Empty table showed the generic "No records found." with no next step. | DONE: 10 lists now say what to do next. |

## P2 - tidy, not blocking

| # | Screen | Problem | Status |
|---|--------|---------|--------|
| 5 | `TaskExecution` (1250 lines), `JobExecution` (1000 lines) | Very long files; many `grid-cols-3` without a small-screen fallback (fine at tablet width, tight under 400px). | OPEN: split into panels; add `grid-cols-1`/`2` fallback. |
| 6 | `LiveBoard`, `TvDisplay` | `grid-cols-4` inner stat grid is cramped at 1024px. | OPEN |
| 7 | `Inspections`, `PieceWiseInspection`, `SettingApprovalReport` | The inspection view is a modal with a full DataTable inside; the "Actions" column has a small View button instead of clicking the row. | OPEN |
| 8 | Quality list pages | No count strip (open / failed / closed) above the lists, unlike Batches. | OPEN: needs a summary value from the list calls; no API change allowed here. |
| 9 | Forms (`InspectionForm`, `NCRForm`, `CAPAForm`, `PMScheduleForm`, `SparePartForm`, `Safety*Form`) | Fields are in one long column, not grouped under headings. | OPEN |
| 10 | `JobCards` (465 lines) | Filters, chips and table share one toolbar; many chips. | OPEN |

## P3 - polish

- `DataTable` is shared and owned elsewhere; the toolbar and row-click behaviour should be improved there.
- Jargon: "WO", "JC" appear in some columns; the page titles already say "Batches" and "Job cards".
- Pages with `DataTable` pass `error` strings from `String(error)`, which can show "AxiosError: ..." text.

## Operator panel checklist

- Running / stopped / blocked: `JobLiveStatus` and `MachineSignalBadge` show colour plus words. OK.
- Big numbers: counts use 2xl-3xl text. OK.
- Offline: `OutboxBanner` and `LoadError` exist. `LoadError` retry button raised to 48px.
- Touch targets: see P1 #3.
