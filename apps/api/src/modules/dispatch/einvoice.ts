// GST e-invoice and e-way bill files in the government's own JSON formats. Pure: no database, no network.
//
// - E-invoice: NIC schema version 1.1 (the JSON the IRP accepts, by API or by bulk upload on einvoice1.gst.gov.in).
//   Invoices are document type INV, credit notes CRN (with the original invoice in RefDtls).
// - E-way bill: the NIC bulk-generation JSON (ewaybillgst.gov.in → Generate bulk), for invoices that need an e-way
//   bill without an e-invoice.
// - What the portal returns (IRN, acknowledgement, signed QR, e-way bill number) is read back by parseIrpResponse.
//
// Anything the portal would refuse (no GSTIN, no PIN code, no HSN…) is listed by the *Problems functions in plain
// words, so the user can fix the master data before downloading.
import { GST_STATE_CODES } from '@/utils/gstin'
import { gstStateCode } from './gst'

const r2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100
const r3 = (v: number) => Math.round((v + Number.EPSILON) * 1000) / 1000

export interface Party {
  gstin: string | null
  legalName: string
  address: string | null
  city: string | null
  pincode: string | null
  /** Buyer only: state name from the customer master (unregistered buyers) */
  stateName?: string | null
  phone?: string | null
  email?: string | null
}

export interface DocLine {
  description: string
  hsn: string | null
  qty: number
  unit: string | null
  unitPrice: number
  /** qty × unitPrice before discount */
  amount: number
  taxPct: number
}

export interface GstDoc {
  /** CHL = delivery challan (no sale: goods to a job worker, or the customer's own material going back) */
  kind: 'INV' | 'CRN' | 'CHL'
  /** E-way bill sub-supply type: 1 supply (default), 4 job work, 6 job-work returns */
  subSupplyType?: number
  no: string
  /** Document date as YYYY-MM-DD on the plant calendar */
  date: string
  seller: Party
  buyer: Party
  interState: boolean
  lines: DocLine[]
  /** Invoice-level discount (spread over the lines in proportion, before tax) */
  discount: number
  totals: { subtotal: number; taxAmount: number; cgst: number; sgst: number; igst: number; total: number }
  /** Credit note: the invoice it reduces */
  refInvoice?: { no: string; date: string }
  transport?: {
    transporterId: string | null; transporterName: string | null; distanceKm: number | null
    vehicleNo: string | null; lrNo: string | null; lrDate: string | null
  }
}

/** dd/mm/yyyy from YYYY-MM-DD */
export const nicDate = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`

/** GST unit quantity code (UQC) for the item's unit */
export const uqcOf = (unit: string | null) => {
  const u = (unit ?? '').trim().toLowerCase()
  if (['pc', 'pcs', 'piece', 'pieces'].includes(u)) return 'PCS'
  if (['kg', 'kgs'].includes(u)) return 'KGS'
  if (['g', 'gm', 'gms'].includes(u)) return 'GMS'
  if (['m', 'mtr', 'mtrs'].includes(u)) return 'MTR'
  if (['set', 'sets'].includes(u)) return 'SET'
  if (['l', 'ltr', 'ltrs'].includes(u)) return 'LTR'
  return 'NOS'
}

/** Address text → Addr1 (first line) and Addr2 (the rest), 100 characters each */
const splitAddress = (address: string | null) => {
  const parts = (address ?? '').split(/\r?\n|,\s*/).map(s => s.trim()).filter(Boolean)
  const addr1 = (parts[0] ?? '').slice(0, 100)
  const addr2 = parts.slice(1).join(', ').slice(0, 100)
  return { addr1, addr2 }
}

const stateCodeOf = (p: Party) => gstStateCode(p.gstin)

/** Lines with their share of the discount and their tax, as the portal checks them */
export const pricedLines = (doc: GstDoc) => {
  const subtotal = doc.lines.reduce((s, l) => s + l.amount, 0)
  let discountLeft = r2(doc.discount)
  return doc.lines.map((l, i) => {
    // The last line takes what is left, so the shares add up to the discount exactly
    const discount = i === doc.lines.length - 1 ? discountLeft : r2(subtotal > 0 ? doc.discount * l.amount / subtotal : 0)
    discountLeft = r2(discountLeft - discount)
    const assessable = r2(l.amount - discount)
    const igst = doc.interState ? r2(assessable * l.taxPct / 100) : 0
    const cgst = doc.interState ? 0 : r2(assessable * l.taxPct / 200)
    const sgst = cgst
    return { ...l, discount, assessable, igst, cgst, sgst, total: r2(assessable + igst + cgst + sgst) }
  })
}

const partyProblems = (p: Party, who: string, needGstin: boolean) => {
  const out: string[] = []
  if (needGstin && !p.gstin) out.push(`${who} has no GSTIN`)
  if (!p.legalName || p.legalName.trim().length < 3) out.push(`${who}'s name is too short`)
  if (!splitAddress(p.address).addr1) out.push(`${who} has no address`)
  if (!p.city || p.city.trim().length < 3) out.push(`${who} has no city / town`)
  if (!p.pincode || !/^[1-9]\d{5}$/.test(p.pincode)) out.push(`${who} has no 6-digit PIN code`)
  return out
}

/** What stops this document from being e-invoiced (empty = ready) */
export const einvoiceProblems = (doc: GstDoc): string[] => {
  const out = [
    ...partyProblems(doc.seller, 'Your company (Admin → Settings)', true),
    ...partyProblems(doc.buyer, 'The customer', true),
  ]
  if (!/^[A-Za-z1-9][A-Za-z0-9/-]{0,15}$/.test(doc.no)) out.push(`Document number ${doc.no} is not allowed on an e-invoice (max 16 letters, digits, / or -)`)
  doc.lines.forEach((l, i) => {
    if (!l.hsn || !/^\d{4,8}$/.test(l.hsn)) out.push(`Line ${i + 1} (${l.description.slice(0, 40)}) has no HSN code — set the default HSN / job-work SAC in Admin → Company settings`)
  })
  if (doc.kind === 'CRN' && !doc.refInvoice) out.push('The credit note has no original invoice')
  const check = roundOff(doc)
  if (Math.abs(check) > 1) out.push(`The line taxes differ from the document total by ₹${check.toFixed(2)} — recreate the document`)
  return out
}

/** Total minus the sum the portal recomputes from the lines (paisa differences go in RndOffAmt) */
const roundOff = (doc: GstDoc) => {
  const lines = pricedLines(doc)
  const recomputed = lines.reduce((s, l) => s + l.total, 0)
  return r2(doc.totals.total - recomputed)
}

/** The e-invoice in NIC schema 1.1 */
export const buildEinvoice = (doc: GstDoc) => {
  const lines = pricedLines(doc)
  const party = (p: Party) => {
    const { addr1, addr2 } = splitAddress(p.address)
    return {
      Gstin: p.gstin ?? '', LglNm: p.legalName.slice(0, 100), Addr1: addr1, ...(addr2 ? { Addr2: addr2 } : {}),
      Loc: (p.city ?? '').slice(0, 50), Pin: Number(p.pincode), Stcd: stateCodeOf(p) ?? '',
      ...(p.phone ? { Ph: p.phone.replace(/\D/g, '').slice(0, 12) } : {}), ...(p.email ? { Em: p.email.slice(0, 100) } : {}),
    }
  }
  const buyer = party(doc.buyer)
  const sum = (k: 'assessable' | 'cgst' | 'sgst' | 'igst') => r2(lines.reduce((s, l) => s + l[k], 0))
  return {
    Version: '1.1',
    TranDtls: { TaxSch: 'GST', SupTyp: 'B2B', RegRev: 'N', IgstOnIntra: 'N' },
    DocDtls: { Typ: doc.kind, No: doc.no, Dt: nicDate(doc.date) },
    SellerDtls: party(doc.seller),
    BuyerDtls: { ...buyer, Pos: buyer.Stcd },
    ItemList: lines.map((l, i) => ({
      SlNo: String(i + 1), PrdDesc: l.description.slice(0, 300), IsServc: 'N', HsnCd: l.hsn ?? '',
      Qty: r3(l.qty), Unit: uqcOf(l.unit), UnitPrice: r3(l.unitPrice), TotAmt: r2(l.amount), Discount: l.discount,
      AssAmt: l.assessable, GstRt: l.taxPct, IgstAmt: l.igst, CgstAmt: l.cgst, SgstAmt: l.sgst,
      CesRt: 0, CesAmt: 0, CesNonAdvlAmt: 0, StateCesRt: 0, StateCesAmt: 0, StateCesNonAdvlAmt: 0, OthChrg: 0, TotItemVal: l.total,
    })),
    ValDtls: {
      AssVal: sum('assessable'), CgstVal: sum('cgst'), SgstVal: sum('sgst'), IgstVal: sum('igst'),
      CesVal: 0, StCesVal: 0, Discount: 0, OthChrg: 0, RndOffAmt: roundOff(doc), TotInvVal: r2(doc.totals.total),
    },
    ...(doc.refInvoice ? { RefDtls: { PrecDocDtls: [{ InvNo: doc.refInvoice.no, InvDt: nicDate(doc.refInvoice.date) }] } } : {}),
  }
}

/** What stops the e-way bill (empty = ready). Unregistered buyers are allowed (URP). */
export const ewayBillProblems = (doc: GstDoc): string[] => {
  const out = [
    ...partyProblems(doc.seller, 'Your company (Admin → Settings)', true),
    ...partyProblems({ ...doc.buyer, gstin: doc.buyer.gstin }, 'The customer', false),
  ]
  if (!doc.buyer.gstin && !doc.buyer.stateName) out.push('The customer has no GSTIN and no state')
  doc.lines.forEach((l, i) => {
    if (!l.hsn || !/^\d{4,8}$/.test(l.hsn)) out.push(`Line ${i + 1} (${l.description.slice(0, 40)}) has no HSN code — set the default HSN / job-work SAC in Admin → Company settings`)
  })
  if (!doc.transport?.vehicleNo && !doc.transport?.transporterId) out.push(`Enter the vehicle number or the transporter ID on the ${doc.kind === 'CHL' ? 'challan' : 'dispatch note (or the challan the goods went on)'}`)
  return out
}

const stateCodeByName = (name: string | null | undefined) => {
  if (!name) return null
  const key = name.trim().toLowerCase()
  const hit = Object.entries(GST_STATE_CODES).find(([, n]) => n.toLowerCase() === key)
  return hit ? hit[0] : null
}

/** The e-way bill in the NIC bulk-generation JSON */
export const buildEwayBill = (doc: GstDoc) => {
  const lines = pricedLines(doc)
  const from = splitAddress(doc.seller.address)
  const to = splitAddress(doc.buyer.address)
  const fromState = Number(stateCodeOf(doc.seller) ?? 0)
  const toState = Number(stateCodeOf(doc.buyer) ?? stateCodeByName(doc.buyer.stateName) ?? 0)
  const t = doc.transport
  const sum = (k: 'assessable' | 'cgst' | 'sgst' | 'igst') => r2(lines.reduce((s, l) => s + l[k], 0))
  return {
    version: '1.0.0621',
    billLists: [{
      userGstin: doc.seller.gstin ?? '',
      supplyType: 'O', subSupplyType: doc.subSupplyType ?? 1, subSupplyDesc: '', docType: doc.kind === 'CRN' ? 'CNT' : doc.kind === 'CHL' ? 'CHL' : 'INV',
      docNo: doc.no, docDate: nicDate(doc.date), transactionType: 1,
      fromGstin: doc.seller.gstin ?? '', fromTrdName: doc.seller.legalName.slice(0, 100), fromAddr1: from.addr1, fromAddr2: from.addr2,
      fromPlace: doc.seller.city ?? '', fromPincode: Number(doc.seller.pincode), actFromStateCode: fromState, fromStateCode: fromState,
      toGstin: doc.buyer.gstin ?? 'URP', toTrdName: doc.buyer.legalName.slice(0, 100), toAddr1: to.addr1, toAddr2: to.addr2,
      toPlace: doc.buyer.city ?? '', toPincode: Number(doc.buyer.pincode), actToStateCode: toState, toStateCode: toState,
      totalValue: sum('assessable'), cgstValue: sum('cgst'), sgstValue: sum('sgst'), igstValue: sum('igst'),
      cessValue: 0, cessNonAdvolValue: 0, otherValue: roundOff(doc), totInvValue: r2(doc.totals.total),
      transporterId: t?.transporterId ?? '', transporterName: t?.transporterName ?? '',
      transDocNo: t?.lrNo ?? '', transMode: '1', transDistance: String(t?.distanceKm ?? 0),
      transDocDate: t?.lrDate ? nicDate(t.lrDate) : '', vehicleNo: (t?.vehicleNo ?? '').replace(/[\s-]/g, '').toUpperCase(), vehicleType: 'R',
      itemList: lines.map((l, i) => ({
        itemNo: i + 1, productName: l.description.slice(0, 100), productDesc: l.description.slice(0, 100),
        hsnCode: Number(l.hsn), quantity: r3(l.qty), qtyUnit: uqcOf(l.unit), taxableAmount: l.assessable,
        sgstRate: doc.interState ? 0 : l.taxPct / 2, cgstRate: doc.interState ? 0 : l.taxPct / 2,
        igstRate: doc.interState ? l.taxPct : 0, cessRate: 0, cessNonAdvol: 0,
      })),
    }],
  }
}

export interface IrpResult {
  irn: string
  ackNo: string | null
  ackDate: Date | null
  signedQrCode: string | null
  ewbNo: string | null
  ewbDate: Date | null
  ewbValidUntil: Date | null
}

/** Portal date "2026-11-23 10:12:00" or "23/11/2026 10:12:00 AM" (IST) → Date */
const portalDate = (v: unknown): Date | null => {
  if (typeof v !== 'string' || !v.trim()) return null
  const s = v.trim()
  const iso = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/.exec(s)
  if (iso) return new Date(`${iso[1]}-${iso[2]}-${iso[3]}T${iso[4]}:${iso[5]}:${iso[6] ?? '00'}+05:30`)
  const dmy = /^(\d{2})\/(\d{2})\/(\d{4})(?: (\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?)?/i.exec(s)
  if (dmy) {
    let h = Number(dmy[4] ?? 0)
    if (dmy[7]?.toUpperCase() === 'PM' && h < 12) h += 12
    if (dmy[7]?.toUpperCase() === 'AM' && h === 12) h = 0
    return new Date(`${dmy[3]}-${dmy[2]}-${dmy[1]}T${String(h).padStart(2, '0')}:${dmy[5] ?? '00'}:${dmy[6] ?? '00'}+05:30`)
  }
  return null
}

/** Reads the IRP / portal response (the API answer, or the JSON downloaded after bulk upload) */
export const parseIrpResponse = (raw: unknown): IrpResult | null => {
  let obj: unknown = raw
  if (typeof raw === 'string') {
    try { obj = JSON.parse(raw) } catch { return null }
  }
  // The answer may be wrapped: { data: {...} }, { Data: "…json…" }, [ {...} ], { result: {...} }
  for (let depth = 0; depth < 4; depth++) {
    if (Array.isArray(obj)) obj = obj[0]
    else if (obj && typeof obj === 'object') {
      const o = obj as Record<string, unknown>
      if (typeof o.Irn === 'string' || typeof o.irn === 'string') break
      const inner = o.data ?? o.Data ?? o.result ?? o.Result
      if (typeof inner === 'string') { try { obj = JSON.parse(inner) } catch { return null } } else obj = inner
    }
  }
  if (!obj || typeof obj !== 'object') return null
  const o = obj as Record<string, unknown>
  const pick = (...keys: string[]) => keys.map(k => o[k]).find(v => v !== undefined && v !== null && v !== '')
  const irn = pick('Irn', 'irn', 'IRN')
  if (typeof irn !== 'string' || !/^[0-9a-f]{64}$/i.test(irn.trim())) return null
  const ackNo = pick('AckNo', 'ackNo', 'AckNumber')
  const ewbNo = pick('EwbNo', 'ewbNo', 'ewayBillNo')
  return {
    irn: irn.trim().toLowerCase(),
    ackNo: ackNo === undefined ? null : String(ackNo),
    ackDate: portalDate(pick('AckDt', 'ackDt', 'AckDate')),
    signedQrCode: (pick('SignedQRCode', 'signedQRCode', 'SignedQrCode') as string | undefined) ?? null,
    ewbNo: ewbNo === undefined ? null : String(ewbNo),
    ewbDate: portalDate(pick('EwbDt', 'ewbDt', 'ewayBillDate')),
    ewbValidUntil: portalDate(pick('EwbValidTill', 'ewbValidTill', 'validUpto')),
  }
}
