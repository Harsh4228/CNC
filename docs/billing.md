# Billing: invoices, credit and debit notes, payables

How money owed is counted, for customers (receivables) and vendors (payables). Code: `apps/api/src/modules/finance/`
(`billMoney.ts` holds the rules), `dispatch/invoiceLedger.ts`, `finance/vendorBillLedger.ts`.

## The one rule

Every invoice and every vendor bill keeps four amounts, all in ₹ with paise (`numeric(14,2)`, worked in paise in code):

```
balance = total − paid − notes − adjusted
```

| | Customer invoice | Vendor bill |
|---|---|---|
| total | invoice total | the vendor's bill total (with their round off) |
| paid | payments received | payments made |
| notes | issued credit notes (`credited_amount`) | issued debit notes made against the bill (`debited_amount`) |
| adjusted | credit moved in (+) or out / refunded (−) | the same, for what the vendor owes us |

- **balance > 0**: still owed (the customer owes us / we owe the vendor).
- **balance < 0**: credit. A credit note issued after the customer paid means *we* owe the customer; a debit note
  issued after we paid the vendor means the *vendor* owes us.
- Every screen uses this rule: invoice list, receivables, customer page, dashboard, portal, WhatsApp reminders,
  payables, revenue summary.

## Statuses

- Invoice: `DRAFT → SENT → PARTIALLY_PAID / OVERDUE → PAID`, or `CANCELLED`. A **draft is not a bill**: it is not
  outstanding, not overdue, not in Tally, not in the portal. "Mark as sent" makes it a bill. Nothing is e-mailed.
- Vendor bill: `OPEN → PARTIALLY_PAID → PAID`, or `CANCELLED`. No drafts: a bill is entered as it arrived.
- The status follows the money: balance ≤ 0 → PAID; anything paid or credit used → PARTIALLY_PAID.

## Receivables (Finance → Accounts Receivable)

- **Payments** lock the invoice row, refuse more than the balance, and are audited (`PAYMENT_RECORDED`). Both payment
  screens (invoice list, receivables) use the same code.
- **Credit notes** (Dispatch → Credit notes) lower the invoice once issued; cancelling puts the amount back.
  A note can be issued only while its invoice is sent (not draft, not cancelled); cancelling an issued note is always
  allowed.
- **Cancel invoice** locks the invoice row and is audited (`INVOICE_CANCELLED`). It is refused while the invoice has
  payments, issued **or draft** credit notes, credit moves, or a live IRN — each has to be undone first, so nothing
  reaches Tally against a cancelled invoice. A draft note already left on a cancelled invoice shows "Invoice
  cancelled" in the list instead of Issue; cancel it from the row menu.
- **Customer credit**: an invoice with a negative balance holds credit. "Use or refund" on the receivables page:
  - *Use on an invoice*: moves credit to another open (sent) invoice of the same customer, oldest credit first.
  - *Refund*: records the money paid back (date, mode, reference).
  - Either is one batch in `customer_credit_moves`, and *Undo* reverses the whole batch.
  - An invoice with credit moves on it cannot be cancelled until they are undone.

## Payables (Finance → Accounts Payable)

- **New vendor bill**: pick the vendor and, if it is for a goods receipt, the receipt. What was received and not yet
  billed comes in at the PO price. Change lines to match the paper bill, and add the vendor's round off (at most ±₹1).
  - The server works out CGST + SGST, or IGST when the vendor's GSTIN state differs from ours.
  - It refuses a bill number the vendor already used (unless that bill is cancelled).
  - It refuses billing more of a receipt line than was received.
  - Due date left blank = bill date + the vendor's credit days.
- **Payments to the vendor** are recorded on the bill: locked, at most the balance, audited (`VENDOR_PAYMENT_RECORDED`).
- **Cancel bill** works only while nothing is paid, debited or moved on it, and no draft debit note points at it.

## Debit notes (Purchase → Debit notes)

- Pick the **vendor bill** the note is against (bills entered in Payables). Once issued, the note lowers what we owe
  on that bill; cancelling an issued note puts it back. A note can still name a bill that is not in Payables (free
  text): it is then only a document.
- **No double debit.** Drafts count too; only cancelled notes free the room.
  - Goods returned, rejected or short on a goods receipt line cannot pass the quantity received on it.
  - All notes on a goods receipt line cannot pass received × PO price.
  - All notes on a bill cannot pass the bill's total.
- **Vendor credit**: a debit note on a paid bill leaves the vendor owing us. "Use or receive" on the payables page:
  take it off their next bill, or record them paying it back. Undo works like customer credit.

## Tally export (Finance → Tally export)

| Tick | Voucher | Lines |
|---|---|---|
| Sales invoices | Sales | customer Dr total · Sales + output GST Cr |
| Credit notes | Credit Note | Sales + output GST Dr · customer Cr |
| Payments received | Receipt | Bank/Cash Dr · customer Cr |
| Debit notes | Debit Note | vendor Dr · Purchase + input GST Cr |
| Vendor bills | Purchase | Purchase + input GST Dr, Round off Dr/Cr · vendor Cr total |
| Money paid out | Payment | vendor (or customer, for a refund) Dr · Bank/Cash Cr |
| | Receipt | a vendor paying back what they owed us |

- Cancelled and draft documents and undone refunds are left out.
- Credit moved from one invoice or bill to another is not exported: both sit in the same party ledger in Tally.

## Not built yet

- Reversing a payment recorded by mistake: not possible in the app yet.
- A GSTR-1 / GSTR-2B report.
- Vendor bills are typed by hand (no OCR of the paper bill).
