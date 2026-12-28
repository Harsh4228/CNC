// API calls: Quality. Import from '@/lib/api', not from this file.
import api from './client'
import type { LotOption, MeasurementUploadResult, PieceSearchHit, PieceHistory } from '@/types'

// ─── Quality ──────────────────────────────────────────────────────────────────

export const qualityApi = {
  // ── Quality's decision about pieces (OK / rework / reject) and the rework queue ──
  decisionSheet: (lotId: string) => api.get(`/quality/decisions/lots/${lotId}`).then((r) => r.data),
  pieceReadings: (pieceId: string) => api.get(`/quality/decisions/pieces/${pieceId}`).then((r) => r.data),
  /** Quality's own readings for one piece (stage FINAL) */
  saveReadings: (pieceId: string, rows: unknown[]) => api.post(`/quality/pieces/${pieceId}/measurements`, { rows }).then((r) => r.data),
  decidePieces: (data: unknown) => api.post('/quality/decisions', data).then((r) => r.data),
  reworkQueue: () => api.get('/quality/rework').then((r) => r.data),
  // ── Piece records: inspection upload per lot, history by serial ──
  searchLots: (search?: string): Promise<LotOption[]> => api.get('/quality/lots', { params: { search } }).then((r) => r.data),
  measurementTemplate: (lotId: string): Promise<Blob> =>
    api.get(`/quality/lots/${lotId}/measurement-template`, { responseType: 'blob' }).then((r) => r.data),
  uploadMeasurements: (data: FormData): Promise<MeasurementUploadResult> =>
    api.post('/quality/piece-measurements/upload', data, { headers: { 'Content-Type': 'multipart/form-data' } }).then((r) => r.data),
  searchPieces: (search: string): Promise<PieceSearchHit[]> => api.get('/quality/pieces', { params: { search } }).then((r) => r.data),
  pieceHistory: (serial: string): Promise<PieceHistory> => api.get(`/quality/pieces/${encodeURIComponent(serial)}`).then((r) => r.data),
  getInspections: (params?: Record<string, unknown>) =>
    api.get('/quality/inspections', { params }).then((r) => r.data),
  getInspection: (id: string) =>
    api.get(`/quality/inspections/${id}`).then((r) => r.data),
  createInspection: (data: unknown) =>
    api.post('/quality/inspections', data).then((r) => r.data),
  submitInspection: (id: string, data: unknown) =>
    api.put(`/quality/inspections/${id}`, data).then((r) => r.data),
  /** Server-side tolerance check for the entry form (nothing is saved). */
  evaluateInspection: (data: unknown) =>
    api.post('/quality/inspections/evaluate', data).then((r) => r.data),

  getNCRs: (params?: Record<string, unknown>) =>
    api.get('/quality/ncr', { params }).then((r) => r.data),
  getNCR: (id: string) =>
    api.get(`/quality/ncr/${id}`).then((r) => r.data),
  createNCR: (data: unknown) =>
    api.post('/quality/ncr', data).then((r) => r.data),
  updateNCRDisposition: (id: string, data: unknown) =>
    api.post(`/quality/ncr/${id}/dispose`, data).then((r) => r.data),
  closeNCR: (id: string) =>
    api.post(`/quality/ncr/${id}/close`).then((r) => r.data),

  getCAPAs: (params?: Record<string, unknown>) =>
    api.get('/quality/capa', { params }).then((r) => r.data),
  getCAPA: (id: string) =>
    api.get(`/quality/capa/${id}`).then((r) => r.data),
  createCAPA: (data: unknown) =>
    api.post('/quality/capa', data).then((r) => r.data),
  updateCAPA: (id: string, data: unknown) =>
    api.put(`/quality/capa/${id}`, data).then((r) => r.data),
  closeCAPA: (id: string, data: unknown) =>
    api.post(`/quality/capa/${id}/close`, data).then((r) => r.data),

  getQualityReport: (params?: Record<string, unknown>) =>
    api.get('/quality/reports/summary', { params }).then((r) => r.data),
  getTraceability: (params?: Record<string, unknown>) =>
    api.get('/quality/traceability', { params }).then((r) => r.data),

  // Setting Approval Report (F-QA-11)
  getSettingApprovals: (params?: Record<string, unknown>) =>
    api.get('/quality/setting-approvals', { params }).then((r) => r.data),
  /** Company name and logo for the printed quality forms (every staff member may read it) */
  getLetterhead: (): Promise<{ name: string | null; logoUrl: string | null }> =>
    api.get('/quality/letterhead').then((r) => r.data),
  /** A new report filled from a routing step (tooling, linked dimensions) or a job card */
  getSettingApprovalPrefill: (params: { routingOperationId?: string; jobCardId?: string }) =>
    api.get('/quality/setting-approvals/prefill', { params }).then((r) => r.data),
  getSettingApproval: (id: string) =>
    api.get(`/quality/setting-approvals/${id}`).then((r) => r.data),
  createSettingApproval: (data: unknown) =>
    api.post('/quality/setting-approvals', data).then((r) => r.data),
  updateSettingApproval: (id: string, data: unknown) =>
    api.put(`/quality/setting-approvals/${id}`, data).then((r) => r.data),
  inspectorApprove: (id: string, data?: unknown) =>
    api.post(`/quality/setting-approvals/${id}/inspector-approve`, data ?? {}).then((r) => r.data),
  qualityApprove: (id: string, data?: unknown) =>
    api.post(`/quality/setting-approvals/${id}/quality-approve`, data ?? {}).then((r) => r.data),
  rejectSettingApproval: (id: string, rejectionReason: string) =>
    api.post(`/quality/setting-approvals/${id}/reject`, { rejectionReason }).then((r) => r.data),
}
