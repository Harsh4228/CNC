# Invoice PDF and e-mail

A tax invoice can be made as a real PDF file on the server, so it can be downloaded or e-mailed as an attachment.
The browser **Print** button on the invoice page still works as before.

| What | Where | Permission |
|---|---|---|
| Download PDF | Dispatch → Invoices → Print → **Download PDF** (`GET /dispatch/invoices/:id/pdf`) | `finance.view` |
| E-mail to customer | Same page → **E-mail to customer** (`POST /dispatch/invoices/:id/email`) | `finance.edit` |

- The PDF is built from the same data as the print page (`modules/dispatch/invoiceDetail.ts`), so the two cannot
  disagree: seller and buyer GSTIN, HSN, CGST + SGST or IGST, amount in words and, while the IRN is live, the
  e-invoice IRN and QR. Layout: `modules/dispatch/invoicePdf.ts` (pdfkit, MIT).
- Amounts are written **Rs.** in the PDF: the standard PDF fonts have no rupee sign.
- E-mail goes to the customer's address in the customer master. If there is none, the screen asks for one.
  A cancelled invoice cannot be e-mailed. Every send is written to the audit log (`INVOICE_EMAILED`: who, which
  invoice, to which address).
- E-mail needs the SMTP settings (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM` in `.env` /
  `deploy/.env`). Without `SMTP_HOST` the screen says nothing was sent; it never pretends.

## Not done yet

- WhatsApp with the PDF attached (needs a new Meta template and document upload; today WhatsApp sends text alerts
  only, see `docs/whatsapp.md`).
- The same for quotations, challans / dispatch notes, credit notes and salary slips (`invoicePdf.ts` is the pattern).
- The rupee sign (needs an embedded font file).
