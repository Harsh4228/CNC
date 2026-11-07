// quality module types: request/row types plus the column projections used by the selects.
// Projections are runtime objects (Drizzle column refs), so this is a .ts file, not a .d.ts.
import {
  inspections, inspectionParameters, firstPieceApprovals, ncr, capa, employees,
  jobCards,
  settingApprovals, settingMachineParams, settingProductParams,
} from '@/db/schema'
import type { InspectionParameterInput } from './quality.validation'

export type InspectionType = typeof inspections.$inferSelect['inspectionType']
export type InspectionStatus = typeof inspections.$inferSelect['status']
export type Disposition = NonNullable<typeof ncr.$inferSelect['disposition']>
export type CapaStatus = typeof capa.$inferSelect['status']
export type FpaStatus = typeof firstPieceApprovals.$inferSelect['status']
export type SettingStatus = typeof settingApprovals.$inferSelect['status']
export type Verdict = 'OK' | 'NG'

export interface Page { page?: number; pageSize?: number }

// ── Validated query / body shapes (see quality.validation.ts) ────────────────
export type InspectionListParams = Page & { type?: InspectionType; status?: InspectionStatus; jobCardId?: string; search?: string }
export type InspectionCreateInput = {
  jobCardId: string; inspectionType: InspectionType; inspectorId?: string | null; status?: InspectionStatus
  inspectedAt?: Date | null; notes?: string | null; parameters?: InspectionParameterInput[]
}
export type InspectionUpdateInput = {
  jobCardId?: string; inspectionType?: InspectionType; inspectorId?: string | null; status?: InspectionStatus
  inspectedAt?: Date | null; notes?: string | null; parameters?: InspectionParameterInput[]
}
export type EvaluateParameterInput = Omit<InspectionParameterInput, 'parameterName'> & { parameterName?: string }
export type NcrListParams = Page & { search?: string; jobCardId?: string; disposition?: Disposition }
export type NcrInsert = typeof ncr.$inferInsert
export type CapaListParams = Page & { search?: string; status?: CapaStatus; ncrId?: string }
export type CapaInsert = typeof capa.$inferInsert
export type QualityReportParams = { dateFrom?: Date; dateTo?: Date; machineId?: string }
export type TraceabilityParams = { search: string; type: 'jc' | 'so' | 'lot' }
export type SettingApprovalListParams = Page & { status?: SettingStatus; machineId?: string; woId?: string; dateFrom?: Date; dateTo?: Date; search?: string }
export type SettingApprovalInsert = typeof settingApprovals.$inferInsert

// ── Column projections ───────────────────────────────────────────────────────
export const inspectionColumns = {
  id: inspections.id,
  inspectionNo: inspections.inspectionNo,
  jobCardId: inspections.jobCardId,
  inspectionType: inspections.inspectionType,
  inspectorId: inspections.inspectorId,
  status: inspections.status,
  inspectedAt: inspections.inspectedAt,
  notes: inspections.notes,
  jcNo: jobCards.jcNo,
  inspectorName: employees.name,
}

export const parameterColumns = {
  id: inspectionParameters.id,
  parameterName: inspectionParameters.parameterName,
  nominalValue: inspectionParameters.nominalValue,
  tolerancePlus: inspectionParameters.tolerancePlus,
  toleranceMinus: inspectionParameters.toleranceMinus,
  actualValue: inspectionParameters.actualValue,
  result: inspectionParameters.result,
  notes: inspectionParameters.notes,
}

export const fpaColumns = {
  id: firstPieceApprovals.id,
  jobCardId: firstPieceApprovals.jobCardId,
  status: firstPieceApprovals.status,
  approvedBy: firstPieceApprovals.approvedBy,
  approvedAt: firstPieceApprovals.approvedAt,
  rejectionReason: firstPieceApprovals.rejectionReason,
  createdAt: firstPieceApprovals.createdAt,
}

export const ncrColumns = {
  id: ncr.id,
  ncrNo: ncr.ncrNo,
  jobCardId: ncr.jobCardId,
  inspectionId: ncr.inspectionId,
  qty: ncr.qty,
  description: ncr.description,
  disposition: ncr.disposition,
  dispositionAt: ncr.dispositionAt,
  capaId: ncr.capaId,
  createdAt: ncr.createdAt,
}

export const capaColumns = {
  id: capa.id,
  capaNo: capa.capaNo,
  ncrId: capa.ncrId,
  rootCause: capa.rootCause,
  correctiveAction: capa.correctiveAction,
  preventiveAction: capa.preventiveAction,
  responsiblePersonId: capa.responsiblePersonId,
  dueDate: capa.dueDate,
  status: capa.status,
  closedAt: capa.closedAt,
  createdAt: capa.createdAt,
}

export const machineParamColumns = {
  id: settingMachineParams.id,
  seqNo: settingMachineParams.seqNo,
  tooling: settingMachineParams.tooling,
  rpm: settingMachineParams.rpm,
  feed: settingMachineParams.feed,
  coolantRatio: settingMachineParams.coolantRatio,
  checkPressure: settingMachineParams.checkPressure,
  remarks: settingMachineParams.remarks,
}

export const productParamColumns = {
  id: settingProductParams.id,
  seqNo: settingProductParams.seqNo,
  productCharacteristic: settingProductParams.productCharacteristic,
  productSpecification: settingProductParams.productSpecification,
  toleranceUpperMm: settingProductParams.toleranceUpperMm,
  toleranceLowerMm: settingProductParams.toleranceLowerMm,
  instrument: settingProductParams.instrument,
  observations: settingProductParams.observations,
}
