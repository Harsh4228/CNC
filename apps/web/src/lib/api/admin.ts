// API calls: Company admin and notifications. Import from '@/lib/api', not from this file.
import api, { uploadPhoto } from './client'
import type { WorkTimer } from '@/types/production'
import type { StopReason } from '@/types/production'

// ─── AI usage (Admin → AI usage): what this company's AI use cost, in ₹ billed ───

export interface AiUsageReport {
  month: string; current: boolean; enabled: boolean
  totals: { calls: number; inputTokens: number; outputTokens: number; unpriced: number; billedInr: number }
  budget: { limitInr: number | null; usedInr: number; leftInr: number | null }
  byKind: { kind: string; calls: number; billedInr: number }[]
  byUser: { name: string; calls: number; billedInr: number }[]
  byDay: { day: string; calls: number; billedInr: number }[]
  recent: { at: string; who: string; feature: string; step: string; inputTokens: number; outputTokens: number; billedInr: number }[]
  months: string[]
}
export const aiUsageApi = {
  report: (month?: string): Promise<AiUsageReport> => api.get('/admin/ai-usage', { params: month ? { month } : {} }).then((r) => r.data),
}

// ─── Top bar search (Ctrl+K) ─────────────────────────────────────────────────

export interface SearchHit { kind: string; id: string; title: string; subtitle: string | null; status: string | null; href: string }

export const searchApi = {
  search: (q: string, signal?: AbortSignal): Promise<{ q: string; hits: SearchHit[] }> =>
    api.get('/search', { params: { q }, signal }).then((r) => r.data),
}

// ─── Notifications ────────────────────────────────────────────────────────────

export const notificationsApi = {
  list: (params?: Record<string, unknown>) =>
    api.get('/notifications', { params }).then((r) => r.data),
  markRead: (id: string) =>
    api.post(`/notifications/${id}/read`).then((r) => r.data),
  markAllRead: () =>
    api.post('/notifications/read-all').then((r) => r.data),
  getUnreadCount: () =>
    api.get('/notifications/unread-count').then((r) => r.data),
  deleteNotification: (id: string) =>
    api.delete(`/notifications/${id}`).then((r) => r.data),
}

// ─── Admin / SaaS Management ──────────────────────────────────────────────────

export const adminApi = {
  // Company rules (numbering, salary, attendance, invoicing)
  getCompanyRules: () => api.get('/admin/company-rules').then((r) => r.data),
  saveCompanyRules: (group: string, value: unknown) => api.put(`/admin/company-rules/${group}`, value).then((r) => r.data),
  resetCompanyRules: (group: string) => api.delete(`/admin/company-rules/${group}`).then((r) => r.data),
  /** Every auto counter (documents, batches, master codes) with its last and next number */
  getCounters: () => api.get('/admin/counters').then((r) => r.data),
  /** Sets a counter; setting it back works only past numbers that no longer exist */
  setCounter: (key: string, lastNumber: number) => api.put('/admin/counters', { key, lastNumber }).then((r) => r.data),
  // WhatsApp alerts (module "whatsapp")
  getWhatsApp: () => api.get('/admin/whatsapp').then((r) => r.data),
  saveWhatsApp: (data: unknown) => api.put('/admin/whatsapp', data).then((r) => r.data),
  testWhatsApp: (phone: string) => api.post('/admin/whatsapp/test', { phone }).then((r) => r.data),
  getWhatsAppMessages: () => api.get('/admin/whatsapp/messages').then((r) => r.data),
  getUsers: (params?: Record<string, unknown>) =>
    api.get('/admin/users', { params }).then((r) => r.data),
  getUser: (id: string) =>
    api.get(`/admin/users/${id}`).then((r) => r.data),
  nextUserCode: (role: string): Promise<{ code: string }> =>
    api.get('/admin/users/next-code', { params: { role } }).then((r) => r.data),
  checkUserCode: (code: string, employeeId?: string): Promise<{ available: boolean; message: string | null }> =>
    api.get('/admin/users/check-code', { params: { code, employeeId } }).then((r) => r.data),
  createUser: (data: unknown) =>
    api.post('/admin/users', data).then((r) => r.data),
  updateUser: (id: string, data: unknown) =>
    api.put(`/admin/users/${id}`, data).then((r) => r.data),
  deactivateUser: (id: string) =>
    api.post(`/admin/users/${id}/deactivate`).then((r) => r.data),
  resetUserPassword: (id: string) =>
    api.post(`/admin/users/${id}/reset-password`).then((r) => r.data),
  /** Lost phone: switches the user's two-step sign-in off */
  resetUserMfa: (id: string) =>
    api.post(`/admin/users/${id}/mfa-reset`, {}).then((r) => r.data),
  uploadUserPhoto: (id: string, file: File): Promise<{ photoUrl: string }> => uploadPhoto(`/admin/users/${id}/photo`, file),
  removeUserPhoto: (id: string) => api.delete(`/admin/users/${id}/photo`).then((r) => r.data),

  /** The one profile picture all operator badges show (stored file path, or null) */
  getOperatorAvatar: (): Promise<{ path: string | null }> =>
    api.get('/admin/operator-avatar').then((r) => r.data),
  uploadOperatorAvatar: (file: File): Promise<{ path: string }> => {
    const fd = new FormData()
    fd.append('file', file)
    return api.post('/admin/operator-avatar', fd).then((r) => r.data)
  },
  removeOperatorAvatar: (): Promise<{ path: null }> =>
    api.delete('/admin/operator-avatar').then((r) => r.data),
  getTenantSettings: () =>
    api.get('/admin/tenant/settings').then((r) => r.data),
  updateTenantSettings: (data: unknown) =>
    api.put('/admin/tenant/settings', data).then((r) => r.data),
  saveWorkTimers: (timers: WorkTimer[]): Promise<WorkTimer[]> =>
    api.put('/admin/work-timers', { timers }).then((r) => r.data),
  saveStopReasons: (reasons: StopReason[]): Promise<StopReason[]> =>
    api.put('/admin/stop-reasons', { reasons }).then((r) => r.data),

  getAuditLogs: (params?: Record<string, unknown>) =>
    api.get('/admin/audit-logs', { params }).then((r) => r.data),
  getModuleToggles: () =>
    api.get('/admin/modules').then((r) => r.data),
  updateModuleToggles: (data: unknown) =>
    api.put('/admin/modules', data).then((r) => r.data),
}
