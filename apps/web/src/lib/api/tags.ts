import api from './client'

export interface TagCompany { name: string | null; logoUrl: string | null }
export interface TagItem {
  id: string; code: string; name: string; materialGrade: string | null; idSize: number | null
  drawingNo: string | null; revision: string | null; customer: string | null
}
export interface TagLotRow {
  id: string; lotNo: string; qtyReceived: number; qtyAvailable: number; status: string; supplierLotNo: string | null
  ownerType: string; receivedOn: string; challanNo: string; batchCount: number
}
export interface TagBatch {
  id: string; woNo: string; qty: number; qtyCompleted: number; qtyRejected: number; status: string; dueDate: string | null; poNo: string | null
}

export const tagsApi = {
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
  batch: (id: string): Promise<{ company: TagCompany; item: TagItem; batch: TagBatch; lot: { id: string; lotNo: string; qtyReceived: number } | null }> =>
    api.get(`/tags/batches/${id}`).then((r) => r.data),
}
