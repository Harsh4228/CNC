// API calls: Maintenance and safety. Import from '@/lib/api', not from this file.
import api from './client'

// ─── Maintenance ──────────────────────────────────────────────────────────────

export const maintenanceApi = {
  // Tickets
  getTickets: (params?: Record<string, unknown>) =>
    api.get('/maintenance/tickets', { params }).then((r) => r.data),
  getTicket: (id: string) =>
    api.get(`/maintenance/tickets/${id}`).then((r) => r.data),
  createTicket: (data: unknown) =>
    api.post('/maintenance/tickets', data).then((r) => r.data),
  updateTicket: (id: string, data: unknown) =>
    api.put(`/maintenance/tickets/${id}`, data).then((r) => r.data),
  startTicket: (id: string) =>
    api.post(`/maintenance/tickets/${id}/start`).then((r) => r.data),
  logWork: (id: string, data: unknown) =>
    api.post(`/maintenance/tickets/${id}/work-log`, data).then((r) => r.data),
  resolveTicket: (id: string, data: unknown) =>
    api.post(`/maintenance/tickets/${id}/resolve`, data).then((r) => r.data),
  closeTicket: (id: string, data: unknown) =>
    api.post(`/maintenance/tickets/${id}/close`, data).then((r) => r.data),

  // PM Schedules
  getPMSchedules: (params?: Record<string, unknown>) =>
    api.get('/maintenance/pm-schedules', { params }).then((r) => r.data),
  getPMSchedule: (id: string) =>
    api.get(`/maintenance/pm-schedules/${id}`).then((r) => r.data),
  createPMSchedule: (data: unknown) =>
    api.post('/maintenance/pm-schedules', data).then((r) => r.data),
  updatePMSchedule: (id: string, data: unknown) =>
    api.put(`/maintenance/pm-schedules/${id}`, data).then((r) => r.data),
  completePM: (id: string, data?: unknown) =>
    api.post(`/maintenance/pm-schedules/${id}/complete`, data ?? {}).then((r) => r.data),
  deletePMSchedule: (id: string) =>
    api.delete(`/maintenance/pm-schedules/${id}`).then((r) => r.data),

  // Spare Parts
  getSpareParts: (params?: Record<string, unknown>) =>
    api.get('/maintenance/spare-parts', { params }).then((r) => r.data),
  getSparePart: (id: string) =>
    api.get(`/maintenance/spare-parts/${id}`).then((r) => r.data),
  createSparePart: (data: unknown) =>
    api.post('/maintenance/spare-parts', data).then((r) => r.data),
  updateSparePart: (id: string, data: unknown) =>
    api.put(`/maintenance/spare-parts/${id}`, data).then((r) => r.data),
  adjustSparePartQty: (id: string, data: unknown) =>
    api.post(`/maintenance/spare-parts/${id}/adjust`, data).then((r) => r.data),
  deleteSparePart: (id: string) =>
    api.delete(`/maintenance/spare-parts/${id}`).then((r) => r.data),
}

// ─── Safety ───────────────────────────────────────────────────────────────────

export const safetyApi = {
  getIncidents: (params?: Record<string, unknown>) =>
    api.get('/safety/incidents', { params }).then((r) => r.data),
  getIncident: (id: string) =>
    api.get(`/safety/incidents/${id}`).then((r) => r.data),
  createIncident: (data: unknown) =>
    api.post('/safety/incidents', data).then((r) => r.data),
  updateIncident: (id: string, data: unknown) =>
    api.put(`/safety/incidents/${id}`, data).then((r) => r.data),
  closeIncident: (id: string, data: unknown) =>
    api.post(`/safety/incidents/${id}/close`, data).then((r) => r.data),

  getDocuments: (params?: Record<string, unknown>) =>
    api.get('/safety/documents', { params }).then((r) => r.data),
  getDocument: (id: string) =>
    api.get(`/safety/documents/${id}`).then((r) => r.data),
  createDocument: (data: unknown) =>
    api.post('/safety/documents', data).then((r) => r.data),
  uploadDocument: (data: FormData) =>
    api.post('/safety/documents/upload', data, {
      headers: { 'Content-Type': 'multipart/form-data' },
    }).then((r) => r.data),
  updateDocument: (id: string, data: unknown) =>
    api.put(`/safety/documents/${id}`, data).then((r) => r.data),
  deleteDocument: (id: string) =>
    api.delete(`/safety/documents/${id}`).then((r) => r.data),
  getExpiringDocuments: () =>
    api.get('/safety/documents/expiring').then((r) => r.data),
}
