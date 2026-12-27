import api from './client'

export interface TagCompany { name: string | null; logoUrl: string | null; formNo?: string }
export interface TagItem {
  id: string; code: string; name: string; customerPartNo: string | null; materialGrade: string | null; idSize: number | null
  drawingNo: string | null; revision: string | null; customer: string | null
}
export interface TagLotRow {
  id: string; lotNo: string; qtyReceived: number; qtyAvailable: number; status: string; supplierLotNo: string | null
  ownerType: string; receivedOn: string; challanNo: string; batchCount: number
}
export interface TagBatch {
  id: string; woNo: string; qty: number; qtyCompleted: number; qtyRejected: number; status: string; dueDate: string | null; poNo: string | null
  /** The quantity the customer's order line asks for */
  orderQty?: number
}
/** Where the batch is: the last operation done, and the one after it */
export interface TagProcess {
  operation: string | null; machine: string | null; operator: string | null; finishedQty: number | null; previous: string | null; next: string | null
}
/** What went wrong with a batch: from the shop floor, the NCRs and what customers sent back after dispatch */
export interface TagQuality {
  rejection: { reason: string; qty: number }[]
  rework: { reason: string; qty: number }[]
  ncrNos: string[]
  returns: { returnNo: string; customerRef: string | null; reason: string | null; received: number; scrap: number; rework: number }[]
}

export const tagsApi = {
  settings: (): Promise<{ formNo: string }> => api.get('/tags/settings').then((r) => r.data),
  saveSettings: (formNo: string): Promise<{ formNo: string }> => api.put('/tags/settings', { formNo }).then((r) => r.data),
  letterhead: (): Promise<TagCompany> => api.get('/tags/letterhead').then((r) => r.data),
  items: (search?: string): Promise<{ id: string; code: string; name: string; drawingNo: string | null; lotCount: number; qtyAvailable: number }[]> =>
    api.get('/tags/items', { params: { search: search || undefined } }).then((r) => r.data),
  item: (id: string): Promise<{ company: TagCompany; item: TagItem; lots: TagLotRow[] }> =>
    api.get(`/tags/items/${id}`).then((r) => r.data),
  lot: (id: string): Promise<{
    company: TagCompany; item: TagItem
    lot: { id: string; lotNo: string; qtyReceived: number; qtyAvailable: number; status: string; supplierLotNo: string | null; receivedOn: string; challanNo: string }
    batches: (TagBatch & { issuedQty: number })[]
  }> => api.get(`/tags/lots/${id}`).then((r) => r.data),
  batches: (search?: string): Promise<(TagBatch & { itemCode: string; itemName: string })[]> =>
    api.get('/tags/batches', { params: { search: search || undefined } }).then((r) => r.data),
  batch: (id: string): Promise<{ company: TagCompany; item: TagItem; batch: TagBatch; lot: { id: string; lotNo: string; qtyReceived: number; heatNo: string | null } | null; quality: TagQuality; process: TagProcess }> =>
    api.get(`/tags/batches/${id}`).then((r) => r.data),
}
