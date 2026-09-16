// ─── Enums ────────────────────────────────────────────────────────────────────

export enum InspectionType {
  FIRST_PIECE = 'FIRST_PIECE',
  PATROL = 'PATROL',
  FINAL = 'FINAL',
  INCOMING = 'INCOMING',
}

export enum InspectionStatus {
  PENDING = 'PENDING',
  APPROVED = 'APPROVED',
  REJECTED = 'REJECTED',
  CONDITIONAL = 'CONDITIONAL',
}

export enum Disposition {
  SCRAP = 'SCRAP',
  REWORK = 'REWORK',
  USE_AS_IS = 'USE_AS_IS',
  RETURN_TO_VENDOR = 'RETURN_TO_VENDOR',
}

export enum CAPAStatus {
  OPEN = 'OPEN',
  IN_PROGRESS = 'IN_PROGRESS',
  VERIFIED = 'VERIFIED',
  CLOSED = 'CLOSED',
}

export type ParamResult = 'OK' | 'NG' | 'MARGINAL'
export type FPAStatus = 'PENDING' | 'APPROVED' | 'REJECTED'

// ─── Inspection ───────────────────────────────────────────────────────────────

export interface Inspection {
  id: string
  inspectionNo: string
  jobCardId: string
  inspectionType: InspectionType
  inspectorId: string
  status: InspectionStatus
  inspectedAt?: string
  notes?: string
}

export interface InspectionParameter {
  id: string
  inspectionId: string
  parameterName: string
  nominalValue?: string
  tolerancePlus?: string
  toleranceMinus?: string
  actualValue?: string
  result?: ParamResult
  notes?: string
}

// ─── First Piece Approval ─────────────────────────────────────────────────────

export interface FirstPieceApproval {
  id: string
  jobCardId: string
  approvedBy?: string
  approvedAt?: string
  status: FPAStatus
  rejectionReason?: string
  createdAt: string
}

// ─── NCR ──────────────────────────────────────────────────────────────────────

export interface NCR {
  id: string
  ncrNo: string
  jobCardId?: string
  inspectionId?: string
  rejectReasonId?: string
  qty: string
  description?: string
  disposition?: Disposition
  dispositionBy?: string
  dispositionAt?: string
  capaId?: string
  createdBy?: string
  createdAt: string
}

// ─── CAPA ─────────────────────────────────────────────────────────────────────

export interface CAPA {
  id: string
  capaNo: string
  ncrId?: string
  complaintId?: string
  rootCause: string
  correctiveAction: string
  preventiveAction?: string
  responsiblePersonId?: string
  dueDate?: string
  status: CAPAStatus
  closedAt?: string
  verifiedBy?: string
  createdAt: string
}
