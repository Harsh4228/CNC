// Prefix and zero padding of every document-number sequence (PO-26-00042 …). No database imports here, so the
// seed (which bypasses the env validator) uses exactly the keys and pads utils/numberSequence.ts uses.
export const DEFAULT_SEQUENCES: Record<string, { prefix: string; padLength: number }> = {
  JOB_CARD: { prefix: 'JC', padLength: 5 },
  SALES_ORDER: { prefix: 'SO', padLength: 5 },
  RFQ: { prefix: 'RFQ', padLength: 4 },
  QUOTATION: { prefix: 'QT', padLength: 5 },
  PURCHASE_ORDER: { prefix: 'PO', padLength: 5 },
  GRN: { prefix: 'GRN', padLength: 5 },
  ITEM_RECEIPT: { prefix: 'IR', padLength: 5 },
  SCRAP_SALE: { prefix: 'SS', padLength: 5 },
  STOCK_COUNT: { prefix: 'SC', padLength: 5 },
  ITEM_LOT: { prefix: 'ILOT', padLength: 6 },
  DISPATCH_NOTE: { prefix: 'DN', padLength: 5 },
  INVOICE: { prefix: 'INV', padLength: 5 },
  CREDIT_NOTE: { prefix: 'CN', padLength: 5 },
  DEBIT_NOTE: { prefix: 'DBN', padLength: 5 },
  VENDOR_BILL: { prefix: 'VB', padLength: 5 },
  CUSTOMER_RETURN: { prefix: 'RET', padLength: 5 },
  JOB_WORK_CHALLAN: { prefix: 'JW', padLength: 5 },
  MATERIAL_RETURN: { prefix: 'RC', padLength: 5 },
  QUICK_QUOTE: { prefix: 'QQ', padLength: 5 },
  CHAT_QUOTE: { prefix: 'CQ', padLength: 5 },
  PURCHASE_RFQ: { prefix: 'PRQ', padLength: 4 },
  NCR: { prefix: 'NCR', padLength: 5 },
  CAPA: { prefix: 'CAPA', padLength: 4 },
  INSPECTION: { prefix: 'INS', padLength: 5 },
  MAINTENANCE: { prefix: 'MT', padLength: 5 },
  COMPLAINT: { prefix: 'CC', padLength: 5 },
  SAFETY_INCIDENT: { prefix: 'SI', padLength: 5 },
  MATERIAL_ISSUE: { prefix: 'MI', padLength: 5 },
  MATERIAL_REQUEST: { prefix: 'MR', padLength: 5 },
  BAR_CUT: { prefix: 'BC', padLength: 5 },
  LOT: { prefix: 'LOT', padLength: 6 },
  SA: { prefix: 'SA', padLength: 5 },
  PRODUCTION_LOT: { prefix: 'PL', padLength: 5 },
  LOT_TASK: { prefix: 'T', padLength: 5 },
}

/**
 * Counters that give out no numbers any more. WORK_ORDER (WO-26-00001): a batch is known only by its batch number
 * (nextBatchNumber). Companies may still have the counter row or a saved format; both are ignored, never shown.
 */
export const RETIRED_SEQUENCES = ['WORK_ORDER'] as const
