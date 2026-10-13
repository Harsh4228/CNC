// Prefix and zero padding of every document-number sequence (PO-26-00042 …). No database imports here, so the
// seed (which bypasses the env validator) uses exactly the keys and pads utils/numberSequence.ts uses.
export const DEFAULT_SEQUENCES: Record<string, { prefix: string; padLength: number }> = {
  WORK_ORDER: { prefix: 'WO', padLength: 5 },
  JOB_CARD: { prefix: 'JC', padLength: 5 },
  SALES_ORDER: { prefix: 'SO', padLength: 5 },
  RFQ: { prefix: 'RFQ', padLength: 4 },
  QUOTATION: { prefix: 'QT', padLength: 5 },
  PURCHASE_ORDER: { prefix: 'PO', padLength: 5 },
  GRN: { prefix: 'GRN', padLength: 5 },
  DISPATCH_NOTE: { prefix: 'DN', padLength: 5 },
  INVOICE: { prefix: 'INV', padLength: 5 },
  NCR: { prefix: 'NCR', padLength: 5 },
  CAPA: { prefix: 'CAPA', padLength: 4 },
  INSPECTION: { prefix: 'INS', padLength: 5 },
  MAINTENANCE: { prefix: 'MT', padLength: 5 },
  COMPLAINT: { prefix: 'CC', padLength: 5 },
  SAFETY_INCIDENT: { prefix: 'SI', padLength: 5 },
  MATERIAL_ISSUE: { prefix: 'MI', padLength: 5 },
  LOT: { prefix: 'LOT', padLength: 6 },
  SA: { prefix: 'SA', padLength: 5 },
  PRODUCTION_LOT: { prefix: 'PL', padLength: 5 },
  LOT_TASK: { prefix: 'T', padLength: 5 },
}
