// engineering module types: request shapes plus the column projections used by the drawing / NC / PPAP selects.
// Projections are runtime objects (Drizzle column refs), so this is a .ts file, not a .d.ts.
import {
  drawings, drawingRevisions, ncPrograms, ncProgramVersions, ppapDocuments, items,
} from '@/db/schema'
import type { NewItemBody } from '@/modules/master/master.types'
import type { AiExtractResult, PlannedOperation } from '@/services/ai.service'

export type PpapStatus = typeof ppapDocuments.$inferSelect['status']
export type DrawingType = typeof drawings.$inferSelect['drawingType']

// ── Column projections ───────────────────────────────────────────────────────
// Explicit projections — responses carry only what the engineering pages use.
export const drawingColumns = {
  id: drawings.id,
  itemId: drawings.itemId,
  drawingNo: drawings.drawingNo,
  title: drawings.title,
  drawingType: drawings.drawingType,
  isPrimary: drawings.isPrimary,
  currentRevision: drawings.currentRevision,
  createdAt: drawings.createdAt,
}

export const revisionColumns = {
  id: drawingRevisions.id,
  revision: drawingRevisions.revision,
  filePath: drawingRevisions.filePath,
  modelFilePath: drawingRevisions.modelFilePath,
  castingRevisionId: drawingRevisions.castingRevisionId,
  changeNotes: drawingRevisions.changeNotes,
  receivedDate: drawingRevisions.receivedDate,
  customerRef: drawingRevisions.customerRef,
  approvedBy: drawingRevisions.approvedBy,
  approvedAt: drawingRevisions.approvedAt,
  isCurrent: drawingRevisions.isCurrent,
  createdAt: drawingRevisions.createdAt,
}

export const programColumns = {
  id: ncPrograms.id,
  itemId: ncPrograms.itemId,
  machineId: ncPrograms.machineId,
  machineType: ncPrograms.machineType,
  controller: ncPrograms.controller,
  routingOperationId: ncPrograms.routingOperationId,
  programNo: ncPrograms.programNo,
  description: ncPrograms.description,
  isActive: ncPrograms.isActive,
  createdAt: ncPrograms.createdAt,
}

export const versionColumns = {
  id: ncProgramVersions.id,
  ncProgramId: ncProgramVersions.ncProgramId,
  version: ncProgramVersions.version,
  filePath: ncProgramVersions.filePath,
  notes: ncProgramVersions.notes,
  isCurrent: ncProgramVersions.isCurrent,
  status: ncProgramVersions.status,
  provenAt: ncProgramVersions.provenAt,
  releasedAt: ncProgramVersions.releasedAt,
  createdAt: ncProgramVersions.createdAt,
  // Programmer workflow (setup plan → code → simulation): the version page shows and gates on these
  source: ncProgramVersions.source,
  setupPlan: ncProgramVersions.setupPlan,
  setupPlanApprovedAt: ncProgramVersions.setupPlanApprovedAt,
  simulationStatus: ncProgramVersions.simulationStatus,
  simulationTool: ncProgramVersions.simulationTool,
  simulationNote: ncProgramVersions.simulationNote,
  simulationScreenshotPath: ncProgramVersions.simulationScreenshotPath,
  simulationVerifiedAt: ncProgramVersions.simulationVerifiedAt,
  simulationChecklist: ncProgramVersions.simulationChecklist,
  simulationMachineId: ncProgramVersions.simulationMachineId,
  codeUpdatedBy: ncProgramVersions.codeUpdatedBy,
  createdBy: ncProgramVersions.createdBy,
  trialRequestedAt: ncProgramVersions.trialRequestedAt,
  provenByTaskId: ncProgramVersions.provenByTaskId,
}

export const ppapColumns = {
  id: ppapDocuments.id,
  itemId: ppapDocuments.itemId,
  customerId: ppapDocuments.customerId,
  docType: ppapDocuments.docType,
  filePath: ppapDocuments.filePath,
  status: ppapDocuments.status,
  submittedAt: ppapDocuments.submittedAt,
  approvedAt: ppapDocuments.approvedAt,
  notes: ppapDocuments.notes,
}

// ── Request shapes (validated by engineering.validation.ts) ──────────────────

/** `unassigned` = not linked to an item yet. */
export type ListDrawingsParams = { page?: number; pageSize?: number; itemId?: string; unassigned?: boolean; search?: string }

export type UploadDrawingParams = {
  isRevision?: boolean
  drawingId?: string | null
  drawingNo?: string | null
  title?: string | null
  drawingType?: DrawingType
  itemId?: string | null
  isPrimary?: boolean
  revision: string
  changeNotes?: string | null
  receivedDate?: Date | null
  customerRef?: string | null
  filePath?: string
}

export type UpdateDrawingParams = {
  drawingNo?: string
  title?: string | null
  drawingType?: DrawingType
  itemId?: string | null
  isPrimary?: boolean
}

export type ListNcProgramsParams = { page?: number; pageSize?: number; itemId?: string; machineId?: string; routingOperationId?: string; search?: string }

export type UploadNcProgramParams = {
  routingOperationId: string
  programNo: string
  filePath: string
  machineId?: string | null
  controller?: string | null
  description?: string | null
  notes?: string | null
  createdBy: string
}

export type ListPpapParams = { page?: number; pageSize?: number; itemId?: string; customerId?: string; status?: PpapStatus }

export type CreatePpapData = {
  itemId: string
  customerId: string
  docType: string
  notes?: string | null
  status?: PpapStatus
}

export type UpdatePpapData = Partial<{ itemId: string; customerId: string; docType: string; status: PpapStatus; notes: string | null }>

export type CreateItemFromDrawingData = {
  item: NewItemBody
  /** Drawing no confirmed in the form, else the title block's (the item code is generated, so it is no fallback) */
  drawingNo?: string | null
  revision: string
  changeNotes?: string | null
  fileName: string
  method: 'AI' | 'TEXT'
  extraction: AiExtractResult
  selectedVariant?: string | null
  /** v2 pipeline run returned by analyzeUpload */
  runId?: string | null
}

export type ConfirmPlanBody = {
  operations: Array<Omit<PlannedOperation, 'dimensionRefs' | 'reasoning' | 'camSetup' | 'fromInstructions'> & { dimensionIds: string[]; reasoning?: string | null; camProgram?: { ref: string; code: string; controller: 'FANUC' | 'SIEMENS' | 'HAAS' | 'MITSUBISHI' | 'HEIDENHAIN'; minutes: number } }>
}

export type SaveNcProgramData = {
  machineId?: string | null; programRef: string; code: string; description?: string | null; notes?: string | null; controller?: string | null
  /** AI = generated (default), MANUAL = written / pasted in the editor */
  source?: 'AI' | 'MANUAL'
}
