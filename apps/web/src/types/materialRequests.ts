// Material requests: operator asks stores for material for a job; stores / admin issues (stock comes out) or rejects.

export type MaterialRequestStatus = 'PENDING' | 'ISSUED' | 'REJECTED' | 'CANCELLED'
export type MaterialRequestReason = 'SHORTAGE' | 'NEW_JOB' | 'EXTRA' | 'BREAKAGE' | 'OTHER'

export const REQUEST_REASONS: { value: MaterialRequestReason; label: string; hint: string }[] = [
  { value: 'NEW_JOB', label: 'To start the job', hint: 'Material for this job has not come yet' },
  { value: 'SHORTAGE', label: 'Ran short', hint: 'Not enough to finish the job' },
  { value: 'BREAKAGE', label: 'Damaged / rejected', hint: 'Bar or blank was damaged or scrapped' },
  { value: 'EXTRA', label: 'Extra for setting', hint: 'Extra for setup or the first piece' },
  { value: 'OTHER', label: 'Other', hint: 'Write the reason in the note' },
]
export const reasonLabel = (r: string) => REQUEST_REASONS.find((x) => x.value === r)?.label ?? r

export interface MaterialRef { id: string; code: string; name: string; unit: string }

export interface MaterialRequest {
  id: string
  requestNo: string
  status: MaterialRequestStatus
  reason: MaterialRequestReason
  notes: string | null
  qtyRequested: string
  qtyIssued: string | null
  requestedAt: string
  decidedAt: string | null
  decisionNote: string | null
  taskId: string | null
  jobCardId: string
  material: MaterialRef
  /** Set when issued (may differ from the material asked for) */
  issuedMaterial: MaterialRef | null
  lotNo: string | null
  woId: string
  woNo: string
  itemCode: string | null
  itemName: string | null
  operationName: string | null
  taskNo: string | null
  sequence: number | null
  machineCode: string | null
  requestedBy: string | null
  decidedBy: string | null
  /** Stock of the requested material available now */
  available: string
}

export interface RequestMaterialOption {
  id: string
  code: string
  name: string
  unit: string
  materialType: string
  available: string
  /** Only for the job's bill of materials */
  qtyPerPiece?: string
  suggestedQty?: number
}

export interface RequestMaterialOptions {
  /** The job's bill of materials (from Master → Items) */
  forJob: RequestMaterialOption[]
  /** Other active materials from Master → Materials */
  others: RequestMaterialOption[]
}

export interface Paged<T> { items: T[]; total: number; page: number; pageSize: number; totalPages: number }
