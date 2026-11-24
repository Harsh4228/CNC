// Tally Prime / ERP 9 import file (XML "Import Data → Vouchers"). Pure: no database.
//
// Every voucher carries its ledger lines and balances to zero, as Tally requires:
//   amount < 0 with ISDEEMEDPOSITIVE=Yes is a debit, amount > 0 with ISDEEMEDPOSITIVE=No a credit.
//   Sales        customer Dr total        | Sales Cr taxable, Output CGST/SGST/IGST Cr
//   Credit Note  Sales Dr taxable, Output GST Dr | customer Cr total
//   Receipt      Bank (or Cash) Dr amount | customer Cr amount
//   Debit Note   vendor Dr total          | Purchase Cr taxable, Input CGST/SGST/IGST Cr
// Party ledgers can be included (Sundry Debtors / Creditors with GSTIN and state) so the vouchers find them on the
// first import; Tally reports "already exists" for ledgers it has and imports the vouchers anyway.
// Money is handled in paise (integers) so the lines always add up exactly.

export interface TallyLedgers {
  sales: string
  outputCgst: string
  outputSgst: string
  outputIgst: string
  purchase: string
  inputCgst: string
  inputSgst: string
  inputIgst: string
  bank: string
  cash: string
}

export const DEFAULT_LEDGERS: TallyLedgers = {
  sales: 'Sales', outputCgst: 'Output CGST', outputSgst: 'Output SGST', outputIgst: 'Output IGST',
  purchase: 'Purchase', inputCgst: 'Input CGST', inputSgst: 'Input SGST', inputIgst: 'Input IGST',
  bank: 'Bank', cash: 'Cash',
}

/** Voucher type names as they are called in the company's Tally (many rename "Sales" to "GST Sales" etc.) */
export interface TallyVoucherTypes { sales: string; creditNote: string; debitNote: string; receipt: string }
export const DEFAULT_VOUCHER_TYPES: TallyVoucherTypes = { sales: 'Sales', creditNote: 'Credit Note', debitNote: 'Debit Note', receipt: 'Receipt' }

export interface GstVoucher {
  kind: 'SALES' | 'CREDIT_NOTE' | 'DEBIT_NOTE'
  no: string
  /** YYYY-MM-DD */
  date: string
  party: string
  taxable: number
  cgst: number
  sgst: number
  igst: number
  total: number
  narration?: string | null
  /** Credit note / debit note: the document it adjusts */
  reference?: string | null
}

export interface ReceiptVoucher {
  /** Payment id: makes the voucher number unique (two payments on one invoice the same day) */
  id: string
  /** YYYY-MM-DD */
  date: string
  party: string
  amount: number
  mode: 'CASH' | 'CHEQUE' | 'NEFT' | 'RTGS' | 'UPI'
  reference: string | null
  invoiceNo: string
}

export interface PartyLedger { name: string; group: 'Sundry Debtors' | 'Sundry Creditors'; gstin: string | null; state: string | null; address: string | null }

export const xmlEscape = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')

const paise = (v: number) => Math.round(v * 100)
const amt = (p: number) => (p / 100).toFixed(2)
const tallyDate = (iso: string) => iso.slice(0, 10).replace(/-/g, '')

interface Line { ledger: string; paise: number }

/** One ledger line: negative paise = debit */
const entry = (l: Line) => `
      <ALLLEDGERENTRIES.LIST>
        <LEDGERNAME>${xmlEscape(l.ledger)}</LEDGERNAME>
        <ISDEEMEDPOSITIVE>${l.paise < 0 ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE>
        <ISPARTYLEDGER>No</ISPARTYLEDGER>
        <AMOUNT>${amt(l.paise)}</AMOUNT>
      </ALLLEDGERENTRIES.LIST>`

const voucher = (type: string, no: string, date: string, party: string, lines: Line[], narration: string) => {
  // Party line marked as such (Tally shows it as the voucher's party)
  const body = lines.map(l => entry(l).replace('<ISPARTYLEDGER>No</ISPARTYLEDGER>', `<ISPARTYLEDGER>${l.ledger === party ? 'Yes' : 'No'}</ISPARTYLEDGER>`)).join('')
  return `
    <TALLYMESSAGE xmlns:UDF="TallyUDF">
      <VOUCHER VCHTYPE="${xmlEscape(type)}" ACTION="Create" OBJVIEW="Accounting Voucher View">
        <DATE>${tallyDate(date)}</DATE>
        <VOUCHERTYPENAME>${xmlEscape(type)}</VOUCHERTYPENAME>
        <VOUCHERNUMBER>${xmlEscape(no)}</VOUCHERNUMBER>
        <PARTYLEDGERNAME>${xmlEscape(party)}</PARTYLEDGERNAME>
        <PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW>
        <NARRATION>${xmlEscape(narration)}</NARRATION>${body}
      </VOUCHER>
    </TALLYMESSAGE>`
}

/** Ledger lines of a GST voucher; they add up to zero (any paisa left by rounding goes to the taxable line) */
export const gstVoucherLines = (v: GstVoucher, l: TallyLedgers): Line[] => {
  const total = paise(v.total)
  const cgst = paise(v.cgst)
  const sgst = paise(v.sgst)
  const igst = paise(v.igst)
  const taxable = total - cgst - sgst - igst
  // side = +1: the GST and income lines are credits (sales); −1: debits (credit note)
  const gst = (side: 1 | -1, c: string, s: string, i: string, main: string): Line[] => [
    { ledger: main, paise: side * taxable },
    ...(cgst ? [{ ledger: c, paise: side * cgst }] : []),
    ...(sgst ? [{ ledger: s, paise: side * sgst }] : []),
    ...(igst ? [{ ledger: i, paise: side * igst }] : []),
  ]
  if (v.kind === 'SALES') return [{ ledger: v.party, paise: -total }, ...gst(1, l.outputCgst, l.outputSgst, l.outputIgst, l.sales)]
  if (v.kind === 'CREDIT_NOTE') return [...gst(-1, l.outputCgst, l.outputSgst, l.outputIgst, l.sales), { ledger: v.party, paise: total }]
  // Debit note to a vendor: they owe us; purchase and input tax are reversed
  return [{ ledger: v.party, paise: -total }, ...gst(1, l.inputCgst, l.inputSgst, l.inputIgst, l.purchase)]
}

export const receiptLines = (r: ReceiptVoucher, l: TallyLedgers): Line[] => [
  { ledger: r.mode === 'CASH' ? l.cash : l.bank, paise: -paise(r.amount) },
  { ledger: r.party, paise: paise(r.amount) },
]


const ledgerMaster = (p: PartyLedger) => `
    <TALLYMESSAGE xmlns:UDF="TallyUDF">
      <LEDGER NAME="${xmlEscape(p.name)}" ACTION="Create">
        <NAME>${xmlEscape(p.name)}</NAME>
        <PARENT>${p.group}</PARENT>
        <ISBILLWISEON>Yes</ISBILLWISEON>
        ${p.gstin ? `<GSTREGISTRATIONTYPE>Regular</GSTREGISTRATIONTYPE>\n        <PARTYGSTIN>${xmlEscape(p.gstin)}</PARTYGSTIN>` : '<GSTREGISTRATIONTYPE>Unregistered</GSTREGISTRATIONTYPE>'}
        ${p.state ? `<LEDSTATENAME>${xmlEscape(p.state)}</LEDSTATENAME>` : ''}
        ${p.address ? `<ADDRESS.LIST TYPE="String"><ADDRESS>${xmlEscape(p.address.replace(/\s*\r?\n\s*/g, ', ').slice(0, 200))}</ADDRESS></ADDRESS.LIST>` : ''}
      </LEDGER>
    </TALLYMESSAGE>`

export interface TallyFile {
  company: string
  ledgers: TallyLedgers
  voucherTypes?: TallyVoucherTypes
  parties: PartyLedger[]
  gst: GstVoucher[]
  receipts: ReceiptVoucher[]
}

/** The whole import file */
export const buildTallyXml = (f: TallyFile) => {
  const vt = f.voucherTypes ?? DEFAULT_VOUCHER_TYPES
  const typeOf: Record<GstVoucher['kind'], string> = { SALES: vt.sales, CREDIT_NOTE: vt.creditNote, DEBIT_NOTE: vt.debitNote }
  const messages = [
    ...f.parties.map(ledgerMaster),
    ...f.gst.map(v => voucher(typeOf[v.kind], v.no, v.date, v.party, gstVoucherLines(v, f.ledgers),
      [v.reference ? `Against ${v.reference}` : null, v.narration].filter(Boolean).join('. '))),
    ...f.receipts.map(r => voucher(vt.receipt, `RCPT-${r.id.replace(/-/g, '').slice(0, 10).toUpperCase()}`, r.date, r.party, receiptLines(r, f.ledgers),
      [`Against ${r.invoiceNo}`, r.mode, r.reference].filter(Boolean).join(' · '))),
  ]
  return `<?xml version="1.0" encoding="utf-8"?>
<ENVELOPE>
  <HEADER>
    <TALLYREQUEST>Import Data</TALLYREQUEST>
  </HEADER>
  <BODY>
    <IMPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>All Masters</REPORTNAME>
        <STATICVARIABLES>
          <SVCURRENTCOMPANY>${xmlEscape(f.company)}</SVCURRENTCOMPANY>
        </STATICVARIABLES>
      </REQUESTDESC>
      <REQUESTDATA>${messages.join('')}
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>
`
}
