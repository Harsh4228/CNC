// Super admin panel + company sign-up API (/api/v1/platform). Separate from the company app's client: the admin
// session is an HttpOnly cookie limited to /api/v1/platform, and every request carries X-Requested-With (the
// server refuses changes without it, so another site cannot post a form here).
import { apiMessage } from '@/lib/errors'
import axios, { type AxiosError } from 'axios'

const http = axios.create({
  baseURL: `${import.meta.env.VITE_API_URL || '/api/v1'}/platform`,
  withCredentials: true,
  timeout: 30_000,
  headers: { 'X-Requested-With': 'cnc-platform', 'Content-Type': 'application/json' },
})

http.interceptors.response.use(
  (r) => (r.data && typeof r.data === 'object' && 'data' in r.data ? { ...r, data: r.data.data } : r),
  (err: AxiosError<{ code?: string }>) => {
    // Admin session ended: back to the admin sign-in (not the company one)
    if (err.response?.status === 401 && err.response.data?.code === 'PLATFORM_AUTH' && !window.location.pathname.startsWith('/platform/login')) {
      window.location.replace(`/platform/login?next=${encodeURIComponent(window.location.pathname)}`)
    }
    return Promise.reject(err)
  },
)

export const errorMessage = (err: unknown, fallback = 'Something went wrong') => apiMessage(err) ?? fallback

export type TenantStatus = 'PENDING' | 'PROVISIONING' | 'ACTIVE' | 'SUSPENDED' | 'REJECTED' | 'FAILED'

export interface ModuleDef { key: string; label: string; description: string; core?: boolean }
export interface FeatureDef { key: string; module: string; label: string; required: boolean }

export interface Tenant {
  id: string
  slug: string
  name: string
  status: TenantStatus
  contactName: string
  contactEmail: string
  contactPhone: string | null
  gstNumber: string | null
  address: string | null
  city: string | null
  state: string | null
  country: string | null
  message: string | null
  plan: string
  modules: string[]
  disabledFeatures: string[]
  maxUsers: number | null
  maxMachines: number | null
  storageLimitGb: number | null
  storageUsedBytes: number
  accessEndsAt: string | null
  dbName: string | null
  notes: string | null
  statusReason: string | null
  approvedAt: string | null
  createdAt: string
  updatedAt: string
  pendingAdmin: { name: string; email: string; phone: string | null } | null
}

export interface AuditEntry {
  id: string
  action: string
  details: Record<string, unknown> | null
  ip: string | null
  createdAt: string
  tenantId?: string | null
  tenantName?: string | null
  adminName?: string | null
  adminId?: string | null
}

export interface TenantDetail extends Tenant {
  usage: { activeUsers: number; activeMachines: number; lastActivityAt: string | null } | null
  history: AuditEntry[]
}

export interface PlatformAdmin { id: string; email: string; name: string; isActive?: boolean; lastLoginAt?: string | null; createdAt?: string; mfaEnabledAt?: string | null }

export interface PlanInput {
  plan?: string
  modules?: string[]
  disabledFeatures?: string[]
  maxUsers?: number | null
  maxMachines?: number | null
  storageLimitGb?: number | null
  accessEndsAt?: string | null
}

export interface SignupInput {
  companyName: string
  companyCode: string
  contactName: string
  email: string
  phone: string
  password: string
  gstNumber?: string
  address?: string
  city?: string
  state?: string
  message?: string
  modules?: string[]
  website?: string
}

const d = <T,>(p: Promise<{ data: T }>) => p.then((r) => r.data)

export interface PlatformWhatsAppSender {
  phoneNumberId: string | null
  token: { set: boolean; last4: string | null }
  apiVersion: string | null
  language: string | null
  templates: Partial<Record<'breakdown' | 'dispatch' | 'paymentReminder' | 'dailySummary', string>>
  envFallback: boolean
  builtInTemplates: Record<'breakdown' | 'dispatch' | 'paymentReminder' | 'dailySummary', string>
}

// ── AI billing (super admin) ──
export interface AiPriceRow {
  model: string; provider: string; inputPerMtok: number; outputPerMtok: number; cacheReadPerMtok: number; cacheWritePerMtok: number
  adjustPct: number; note: string | null; updatedAt: string
}
export interface AiCompanyUsage {
  id: string; slug: string; name: string; adjustPct: number; monthlyCapInr: number | null; hasAi: boolean
  calls: number; inputTokens: number; outputTokens: number; costInr: number; billedInr: number; marginInr: number; unpriced: number; error?: boolean
  /** Chat quotations (companies with the chat_quotes module only); aiInr is a part of billedInr, not extra */
  chat?: AiCompanyChat | null
  /** The chat quote figures could not be read */
  chatError?: boolean
  /** AI billed + quotation fees */
  totalToBillInr?: number
}
export interface AiCompanyChat { quotesCharged: number; feesInr: number; aiCalls: number; aiInr: number }
export interface AiUsageMonth {
  month: string; usdInr: number
  totals: {
    calls: number; inputTokens: number; outputTokens: number; costInr: number; billedInr: number; marginInr: number
    quotesCharged?: number; feesInr?: number; chatAiCalls?: number; chatAiInr?: number; totalToBillInr?: number
  }
  companies: AiCompanyUsage[]
}
/** The quotation fee per chat quote request (charged when its first quotation PDF is sent) */
export interface ChatQuoteFee { feeInr: number; isDefault: boolean; updatedAt: string | null; defaultFeeInr: number; maxFeeInr: number; setupFeeInr: number }

export const platformApi = {
  // AI billing
  aiPrices: () => d<{ usdInr: number; defaultUsdInr: number; prices: AiPriceRow[] }>(http.get('/ai/prices')),
  saveAiPrice: (model: string, b: Omit<AiPriceRow, 'model' | 'updatedAt'>) => d<null>(http.put(`/ai/prices/${encodeURIComponent(model)}`, b)),
  removeAiPrice: (model: string) => d<null>(http.delete(`/ai/prices/${encodeURIComponent(model)}`)),
  saveUsdInr: (rate: number) => d<{ usdInr: number }>(http.put('/ai/usd-inr', { rate })),
  aiUsage: (month?: string) => d<AiUsageMonth>(http.get('/ai/usage', { params: month ? { month } : {} })),
  saveCompanyAi: (id: string, b: { adjustPct: number; monthlyCapInr: number | null }) => d<null>(http.put(`/ai/companies/${id}`, b)),
  chatQuoteFee: () => d<ChatQuoteFee>(http.get('/ai/chat-quote-fee')),
  saveChatQuoteFee: (feeInr: number) => d<{ feeInr: number }>(http.put('/ai/chat-quote-fee', { feeInr })),

  // Public
  signup: (input: SignupInput) => d<{ id: string; slug: string; status: TenantStatus }>(http.post('/public/signup', input)),
  publicModules: () => d<ModuleDef[]>(http.get('/public/modules')),
  checkCode: (code: string) => d<{ available: boolean; message: string | null }>(http.get('/public/check-code', { params: { code } })),

  // Super admin session
  /** The admin — or { mfaRequired, mfaToken } when two-step sign-in is on */
  login: (email: string, password: string) => d<PlatformAdmin | { mfaRequired: true; mfaToken: string }>(http.post('/auth/login', { email, password })),
  loginMfa: (mfaToken: string, code: string) => d<PlatformAdmin>(http.post('/auth/login/mfa', { mfaToken, code })),
  mfaStatus: () => d<{ enabled: boolean; enabledAt: string | null; recoveryCodesLeft: number }>(http.get('/auth/mfa')),
  mfaSetup: () => d<{ uri: string; qr: string; secret: string }>(http.post('/auth/mfa/setup', {})),
  mfaEnable: (code: string) => d<{ recoveryCodes: string[] }>(http.post('/auth/mfa/enable', { code })),
  mfaDisable: (password: string) => d<null>(http.post('/auth/mfa/disable', { password })).then(() => undefined),
  mfaRecoveryCodes: (password: string) => d<{ recoveryCodes: string[] }>(http.post('/auth/mfa/recovery-codes', { password })),
  resetAdminMfa: (id: string) => d<null>(http.post(`/admins/${id}/mfa-reset`, {})),
  resetCompanyAdminMfa: (tenantId: string, userId: string) => d<null>(http.post(`/tenants/${tenantId}/admins/mfa-reset`, { userId })),
  logout: () => d<null>(http.post('/auth/logout', {})),
  me: () => d<PlatformAdmin>(http.get('/auth/me')),
  changePassword: (currentPassword: string, newPassword: string) => d<null>(http.post('/auth/change-password', { currentPassword, newPassword })),
  forgotPassword: (email: string) => d<null>(http.post('/auth/forgot-password', { email })).then(() => undefined),
  resetLinkValid: (token: string) => d<{ valid: boolean }>(http.get('/auth/reset-password', { params: { token } })).then((r) => r.valid),
  resetPassword: (token: string, newPassword: string) => d<null>(http.post('/auth/reset-password', { token, newPassword })),

  // Platform settings: defaults for every company, shared WhatsApp sender
  companyDefaults: <T = Record<string, unknown>,>() => d<T>(http.get('/settings/company-defaults')),
  saveCompanyDefault: (group: string, value: unknown) => d<null>(http.put(`/settings/company-defaults/${group}`, value)),
  resetCompanyDefault: (group: string) => d<null>(http.delete(`/settings/company-defaults/${group}`)),
  whatsappSender: () => d<PlatformWhatsAppSender>(http.get('/settings/whatsapp-sender')),
  saveWhatsappSender: (input: unknown) => d<PlatformWhatsAppSender>(http.put('/settings/whatsapp-sender', input)),

  // Companies
  modules: () => d<ModuleDef[]>(http.get('/modules')),
  saveBranding: (input: { name: string; tagline?: string | null; logo?: string | null }) => d<{ name: string; logoUrl: string | null }>(http.put('/branding', input)),
  /** Help videos on the onboarding checklists: one https link per step */
  helpVideos: () => d<{ videos: Record<string, string>; keys: string[] }>(http.get('/help-videos')),
  saveHelpVideos: (videos: Record<string, string>) => d<{ videos: Record<string, string>; keys: string[] }>(http.put('/help-videos', { videos })),
  features: () => d<FeatureDef[]>(http.get('/features')),
  stats: () => d<{ byStatus: Partial<Record<TenantStatus, number>>; endingWithin7Days: number; total: number }>(http.get('/stats')),
  tenants: (params: { status?: TenantStatus; q?: string }) => d<Tenant[]>(http.get('/tenants', { params })),
  tenant: (id: string) => d<TenantDetail>(http.get(`/tenants/${id}`)),
  approve: (id: string, input: PlanInput & { trialDays?: number | null }) => d<Tenant>(http.post(`/tenants/${id}/approve`, input)),
  reject: (id: string, reason: string) => d<Tenant>(http.post(`/tenants/${id}/reject`, { reason })),
  suspend: (id: string, reason: string) => d<Tenant>(http.post(`/tenants/${id}/suspend`, { reason })),
  reactivate: (id: string) => d<Tenant>(http.post(`/tenants/${id}/reactivate`, {})),
  recountStorage: (id: string) => d<{ storageUsedBytes: number }>(http.post(`/tenants/${id}/recount-storage`, {})),
  update: (id: string, input: PlanInput & Partial<Pick<Tenant, 'name' | 'contactName' | 'contactEmail' | 'contactPhone' | 'gstNumber' | 'address' | 'city' | 'state' | 'notes'>>) =>
    d<Tenant>(http.patch(`/tenants/${id}`, input)),
  companyAdmins: (id: string) => d<{ id: string; username: string | null; email: string | null; isActive: boolean; name: string | null; mfaEnabledAt: string | null }[]>(http.get(`/tenants/${id}/admins`)),
  resetAdminPassword: (id: string, userId: string) => d<{ temporaryPassword: string }>(http.post(`/tenants/${id}/admins/reset-password`, { userId })),
  remove: (id: string, confirmCode: string) => d<null>(http.delete(`/tenants/${id}`, { data: { confirmCode } })),
  audit: (tenantId?: string) => d<AuditEntry[]>(http.get('/audit', { params: tenantId ? { tenantId } : {} })),

  // Super admins
  admins: () => d<PlatformAdmin[]>(http.get('/admins')),
  addAdmin: (input: { email: string; name: string; password: string }) => d<PlatformAdmin>(http.post('/admins', input)),
  setAdminActive: (id: string, isActive: boolean) => d<null>(http.patch(`/admins/${id}`, { isActive })),
}
