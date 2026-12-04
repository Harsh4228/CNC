// API calls: Tool room. Import from '@/lib/api', not from this file.
import api from './client'

// ─── Tool Room ────────────────────────────────────────────────────────────────

export const toolroomApi = {
  // Tools (with server-computed life % / low-life alert)
  getTools: (params?: Record<string, unknown>) =>
    api.get('/toolroom/tools', { params }).then((r) => r.data),
  // Gauges (with server-computed calibration due state)
  getGauges: (params?: Record<string, unknown>) =>
    api.get('/toolroom/gauges', { params }).then((r) => r.data),

  // Tooling stock (tools and inserts)
  getToolingStock: () => api.get('/toolroom/stock').then((r) => r.data),
  // Insert issue register
  getInsertIssues: (q: { status?: string; from?: string; to?: string }) => api.get('/toolroom/insert-issues', { params: q }).then((r) => r.data),
  returnInsertIssue: (id: string, data: { goodQty: number; scrapQty: number; receivedBy?: string | null; date?: string | null; notes?: string | null }) =>
    api.post(`/toolroom/insert-issues/${id}/return`, data).then((r) => r.data),
  // Tooling usage: all movements, what is fitted on the machines, the operators' changes
  getToolingMovements: (q: { from?: string; to?: string; kind?: string }) => api.get('/toolroom/usage/movements', { params: q }).then((r) => r.data),
  getToolingOnMachines: () => api.get('/toolroom/usage/on-machines').then((r) => r.data),
  getToolingChanges: (q: { from?: string; to?: string; kind?: string }) => api.get('/toolroom/usage/changes', { params: q }).then((r) => r.data),
  /** Every tool / insert used up (inserts used, tools rejected) with when, who, item, machine and cost */
  getToolingConsumption: (q: { from?: string; to?: string; kind?: string }) => api.get('/toolroom/consumption', { params: q }).then((r) => r.data),
  getToolingLedger: (kind: string, id: string) => api.get(`/toolroom/stock/${kind}/${id}/ledger`).then((r) => r.data),
  receiveTooling: (kind: string, id: string, data: unknown) => api.post(`/toolroom/stock/${kind}/${id}/receive`, data).then((r) => r.data),
  issueTooling: (kind: string, id: string, data: unknown) => api.post(`/toolroom/stock/${kind}/${id}/issue`, data).then((r) => r.data),
  countTooling: (kind: string, id: string, data: unknown) => api.post(`/toolroom/stock/${kind}/${id}/count`, data).then((r) => r.data),
  /** Spares found bad on the shelf: written off */
  scrapTooling: (kind: string, id: string, data: { qty: number; reason: string }) => api.post(`/toolroom/stock/${kind}/${id}/scrap`, data).then((r) => r.data),
  saveToolingSettings: (kind: string, id: string, data: unknown) => api.put(`/toolroom/stock/${kind}/${id}/settings`, data).then((r) => r.data),

  // Tool Issues
  getToolIssues: (params?: Record<string, unknown>) =>
    api.get('/toolroom/issues', { params }).then((r) => r.data),
  issueTool: (data: unknown) =>
    api.post('/toolroom/issues', data).then((r) => r.data),
  returnTool: (id: string, data: unknown) =>
    api.post(`/toolroom/issues/${id}/return`, data).then((r) => r.data),

  // Gauge Calibration
  getGaugeIssues: (params?: Record<string, unknown>) =>
    api.get('/toolroom/gauge-issues', { params }).then((r) => r.data),
  getCalibrationLogs: (params?: Record<string, unknown>) =>
    api.get('/toolroom/calibration-logs', { params }).then((r) => r.data),
  issueGauge: (gaugeId: string, data: { issuedTo: string; purpose?: string | null; jobCardId?: string | null }) =>
    api.post(`/toolroom/gauges/${gaugeId}/issue`, data).then((r) => r.data),
  returnGauge: (gaugeId: string, issueId: string) => api.post(`/toolroom/gauges/${gaugeId}/return`, { issueId }).then((r) => r.data),
  sendGaugeForCalibration: (gaugeId: string, data: { sentTo?: string | null; date?: string | null }) =>
    api.post(`/toolroom/gauges/${gaugeId}/send-calibration`, data).then((r) => r.data),
  recordCalibration: (gaugeId: string, data: unknown) =>
    api.post(`/toolroom/gauges/${gaugeId}/calibration`, data).then((r) => r.data),
  getDueCalibrations: () =>
    api.get('/toolroom/gauges/due-calibrations').then((r) => r.data),

  // Operation tools (for operators to see what tools are needed)
  getOperationTools: (routingOperationId: string) =>
    api.get(`/toolroom/operations/${routingOperationId}/tools`).then((r) => r.data),

  // Fixtures
  getFixtures: (params?: Record<string, unknown>) =>
    api.get('/toolroom/fixtures', { params }).then((r) => r.data),
  getFixture: (id: string) =>
    api.get(`/toolroom/fixtures/${id}`).then((r) => r.data),
  createFixture: (data: unknown) =>
    api.post('/toolroom/fixtures', data).then((r) => r.data),
  updateFixture: (id: string, data: unknown) =>
    api.put(`/toolroom/fixtures/${id}`, data).then((r) => r.data),
  deleteFixture: (id: string) =>
    api.delete(`/toolroom/fixtures/${id}`).then((r) => r.data),
  logFixtureMaintenance: (id: string, data: unknown) =>
    api.post(`/toolroom/fixtures/${id}/maintenance`, data).then((r) => r.data),
}
