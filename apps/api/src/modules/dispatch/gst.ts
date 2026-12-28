// The GST split of an invoice. The first two characters of a GSTIN are the state code: same state as the seller means
// CGST + SGST (half each), another state means IGST. A buyer without a GSTIN (unregistered) is placed by the state on
// its customer master; with neither, it is treated as inside the seller's state — the place of supply on the invoice
// shows it, so it can be checked.
import { stateCodeOfName } from '@/utils/gstin'
const round = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

export const gstStateCode = (gstin: string | null | undefined): string | null => {
  const code = gstin?.trim().slice(0, 2)
  return code && /^\d{2}$/.test(code) ? code : null
}

/** The invoice's tax columns; they always add up to the tax. */
export const gstColumns = (tax: number, seller: string | null | undefined, buyer: string | null | undefined, buyerState?: string | null) => {
  const s = splitGst(tax, seller, buyer, buyerState)
  return { cgstAmount: s.cgst.toFixed(2), sgstAmount: s.sgst.toFixed(2), igstAmount: s.igst.toFixed(2) }
}

export const splitGst = (taxAmount: number, sellerGstin: string | null | undefined, buyerGstin: string | null | undefined, buyerState?: string | null) => {
  const seller = gstStateCode(sellerGstin)
  const buyer = gstStateCode(buyerGstin) ?? stateCodeOfName(buyerState)
  if (seller && buyer && seller !== buyer) return { cgst: 0, sgst: 0, igst: round(taxAmount) }
  const cgst = round(taxAmount / 2)
  // The other half takes the odd paisa, so the parts always add up to the tax
  return { cgst, sgst: round(taxAmount - cgst), igst: 0 }
}
