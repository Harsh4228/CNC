// Shared types and column selections for the safety controllers.
import { safetyIncidents, safetyDocuments } from '@/db/schema'

export type IncidentType = typeof safetyIncidents.$inferSelect['incidentType']
export type Severity = typeof safetyIncidents.$inferSelect['severity']
export type IncidentStatus = typeof safetyIncidents.$inferSelect['status']

export interface ListIncidentsParams {
  page?: number
  pageSize?: number
  search?: string
  status?: IncidentStatus
  type?: IncidentType
  severity?: Severity
}

export interface IncidentInput {
  incidentType: IncidentType
  severity: Severity
  description: string
  occurredAt: Date
  machineId?: string | null
  employeeId?: string | null
  correctiveAction?: string | null
  status?: IncidentStatus
}

export interface ListDocumentsParams {
  page?: number
  pageSize?: number
  search?: string
  type?: string
}

export interface DocumentInput {
  docType: string
  docNo?: string | null
  title: string
  issuedBy?: string | null
  validFrom?: Date | null
  validUntil?: Date | null
  notes?: string | null
  filePath?: string | null
}

export const incidentColumns = {
  id: safetyIncidents.id,
  incidentNo: safetyIncidents.incidentNo,
  incidentType: safetyIncidents.incidentType,
  severity: safetyIncidents.severity,
  description: safetyIncidents.description,
  occurredAt: safetyIncidents.occurredAt,
  machineId: safetyIncidents.machineId,
  employeeId: safetyIncidents.employeeId,
  reportedBy: safetyIncidents.reportedBy,
  correctiveAction: safetyIncidents.correctiveAction,
  status: safetyIncidents.status,
  closedAt: safetyIncidents.closedAt,
  createdAt: safetyIncidents.createdAt,
}

export const documentColumns = {
  id: safetyDocuments.id,
  docType: safetyDocuments.docType,
  docNo: safetyDocuments.docNo,
  title: safetyDocuments.title,
  filePath: safetyDocuments.filePath,
  validFrom: safetyDocuments.validFrom,
  validUntil: safetyDocuments.validUntil,
  issuedBy: safetyDocuments.issuedBy,
  notes: safetyDocuments.notes,
  isActive: safetyDocuments.isActive,
  createdAt: safetyDocuments.createdAt,
}

export type ExpiryStatus = 'PERMANENT' | 'EXPIRED' | 'EXPIRING_30' | 'EXPIRING_90' | 'VALID'
