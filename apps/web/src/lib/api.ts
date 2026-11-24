import axios, { type AxiosError, type InternalAxiosRequestConfig } from 'axios'
import type { MeasureSheet, WorkTimer } from '@/types/production'
import axiosRetry from 'axios-retry'
import { useAuthStore } from '@/stores/auth.store'
import { getAccessToken, renewSession, signOut, setOffline, isBusyError, SessionEndedError, type SessionResponse } from '@/lib/session'
import { noteServerTime, serverNow } from '@/lib/serverClock'
import { sendOperatorAction, type Queued } from '@/lib/outbox'
import { getCompanyCode } from '@/lib/company'
import type {
  UserSession, PermissionGroup, RoleInfo, PieceCost, QuotationDocument, QuoteTerms,
  ActivityType, JobPieces, JobTimeline, ProductionLot, TimeAnalysis, LotOption, MeasurementUploadResult, PieceSearchHit, PieceHistory,
} from '@/types'
import type {
  WorkOrderBoard, PiecesMatrix, MachineQueues, MyQueue, TaskDetail, FirstOffRequest, ReleaseResult, CompleteTaskResult,
  PieceResultResponse, SplitResult, FinishedGoodsResult, PieceResult, DowntimeReason, TimerTap, TimerAnswer,
  OperatorBreak, StartBreakInput, HandoverInput, StopReason,
} from '@/types/production'
import type { MaterialRequest, MaterialRequestReason, MaterialRequestStatus, Paged, RequestMaterialOptions } from '@/types/materialRequests'
/** Two-step sign-in (authenticator app) */
export interface MfaChallenge { mfaRequired: true; mfaToken: string }
export interface MfaStatus { enabled: boolean; enabledAt: string | null; recoveryCodesLeft: number }
export interface MfaEnrolment { uri: string; qr: string; secret: string }
export const isMfaChallenge = (r: unknown): r is MfaChallenge => !!(r as MfaChallenge)?.mfaRequired

/**
 * Deleting sensitive master data: the user's own password, checked by the server (X-Confirm-Password, URI-encoded
 * because headers are Latin-1 only). Never retried.
 */
const confirmWith = (password: string) => ({
  headers: { 'X-Confirm-Password': encodeURIComponent(password) },
  'axios-retry': { retries: 0 },
} as object)

// ─── Axios Instance ───────────────────────────────────────────────────────────

const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || '/api/v1',
  headers: {
    'Content-Type': 'application/json',
    'X-App-Version': import.meta.env.VITE_APP_VERSION || '1.0.0',
  },
  timeout: 30_000,
  withCredentials: true,          // the HttpOnly session cookie (login sets it; lib/session.ts renews with it)
})

// ─── Retry on Network Errors (not 4xx) ───────────────────────────────────────
// Only requests that are safe to repeat: a POST / PUT / PATCH / DELETE whose answer was lost may already have
// been applied (e.g. pieces recorded), so re-sending it could count twice.

const RETRYABLE_METHODS = ['get', 'head', 'options']

axiosRetry(api, {
  retries: 2,
  retryDelay: axiosRetry.exponentialDelay,
  retryCondition: (err) =>
    RETRYABLE_METHODS.includes((err.config?.method ?? 'get').toLowerCase()) &&
    (axiosRetry.isNetworkError(err) ||
      (err.response?.status !== undefined && err.response.status >= 500)),
})

// ─── Request Interceptor ─────────────────────────────────────────────────────

/** When the request left — with the answer's X-Server-Time it gives the server clock (lib/serverClock.ts) */
type TimedConfig = InternalAxiosRequestConfig & { _sentAt?: number }

/** Endpoints that work without an access token */
const PUBLIC_PATH = /\/(auth\/(login|login\/mfa|refresh|logout|forgot-password|reset-password)|portal\/auth|health)\/?$/

const FIELD_LABELS: Record<string, string> = { gstNumber: 'GST number', gst_number: 'GST number', hsnCode: 'HSN code', ifsc: 'IFSC', aadharNo: 'Aadhaar' }
/** "items.0.qtyReceived" → "Line 1 · Qty received" */
export const fieldLabel = (path: string) => {
  const parts = path.split('.')
  const name = [...parts].reverse().find((p) => !/^\d+$/.test(p)) ?? path
  const index = parts.find((p) => /^\d+$/.test(p))
  const label = FIELD_LABELS[name] ?? name.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().replace(/^./, (c) => c.toUpperCase())
  return index !== undefined ? `Line ${Number(index) + 1} · ${label}` : label
}
/**
 * The server refused a form ("Validation failed" + the field problems): screens show `message` in their toast, so it
 * is replaced by which fields are wrong and why — every form then says e.g. "GST number: … has a typo".
 */
export const explainValidation = (status: number | undefined, data: unknown) => {
  const d = data as { message?: string; errors?: { field?: string; message?: string }[] } | undefined
  if (status !== 422 || d?.message !== 'Validation failed' || !Array.isArray(d.errors) || !d.errors.length) return
  d.message = d.errors.slice(0, 3).map((e) => (e.field ? `${fieldLabel(e.field)}: ${e.message}` : e.message)).join(' · ')
}

api.interceptors.request.use(async (config: InternalAxiosRequestConfig) => {
  // A valid access token for every signed-in request — renewed first when it is about to run out, so requests
  // normally never meet an expired token (lib/session.ts)
  if (!PUBLIC_PATH.test(config.url ?? '') && useAuthStore.getState().isAuthenticated) {
    let token: string
    try {
      token = await getAccessToken()
    } catch (e) {
      // A plain error, not the renewal call's AxiosError: axios-retry must not re-send that call
      if (e instanceof SessionEndedError) throw e
      // Renewal refused with 429: the server is up but busy — not a lost connection (no offline banner)
      if (isBusyError(e)) throw Object.assign(new Error('The server is busy — please try again in a moment'), { busy: true })
      throw Object.assign(new Error('Cannot reach the server — check the connection'), { offline: true })
    }
    config.headers.Authorization = `Bearer ${token}`
  }

  // The company to sign in to (signed-in requests carry it in their token; the server prefers that)
  const company = getCompanyCode()
  if (company) config.headers['X-Tenant'] = company

  ;(config as TimedConfig)._sentAt = Date.now()
  return config
})

// ─── Response Interceptor ────────────────────────────────────────────────────

/** Server message (middleware/auth.ts) while the user still has an initial password */
const PASSWORD_CHANGE_REQUIRED = 'Password change required'
/** Messages of the permission middleware (api middleware/rbac.ts: requirePermission / requireAny / requireInternal) */
const PERMISSION_DENIED = ['You do not have permission for this', 'Insufficient permissions']

type RetryConfig = InternalAxiosRequestConfig & { _authRetry?: boolean }

api.interceptors.response.use(
  (response) => {
    setOffline(false)
    const sentAt = (response.config as TimedConfig)._sentAt
    const serverTime = Number(response.headers['x-server-time'])
    if (sentAt && serverTime) noteServerTime(serverTime, sentAt, Date.now())
    // Unwrap `{ success, data }` envelope
    if (response.data && typeof response.data === 'object' && 'data' in response.data) {
      return { ...response, data: response.data.data }
    }
    return response
  },
  async (error: AxiosError<{ message?: string; code?: string }>) => {
    if (error instanceof SessionEndedError) return Promise.reject(error)
    explainValidation(error.response?.status, error.response?.data)
    const originalRequest = error.config as RetryConfig | undefined
    const status = error.response?.status
    const code = error.response?.data?.code

    // No answer at all (network down, server restarting — after axios-retry gave up): stay signed in
    if (!error.response && error.code !== 'ERR_CANCELED' && !(error as { busy?: boolean }).busy) setOffline(true)

    if (status === 401 && originalRequest && !PUBLIC_PATH.test(originalRequest.url ?? '')) {
      const { kind, isAuthenticated } = useAuthStore.getState()
      if (!isAuthenticated) return Promise.reject(error)
      if (kind === 'portal') {
        signOut('expired')
        return Promise.reject(error)
      }
      if (code === 'SESSION_REVOKED') {
        signOut('revoked')
        return Promise.reject(error)
      }
      // Already retried with a fresh token: report the error, but never sign out over it
      if (originalRequest._authRetry) return Promise.reject(error)

      // Expired / stale token (role changed) / session timed out: renew (or sign in again over the page) and
      // send the request once more. Requests arriving meanwhile wait for the same renewal.
      originalRequest._authRetry = true
      const failedToken = String(originalRequest.headers.Authorization ?? '').replace(/^Bearer /, '')
      try {
        await renewSession({ failedToken })
      } catch (renewError) {
        return Promise.reject(renewError instanceof SessionEndedError ? renewError : error)
      }
      return api(originalRequest)
    }

    // The company was suspended / removed while someone was signed in: sign out with the reason
    if ((code === 'TENANT_INACTIVE' || code === 'TENANT_UNKNOWN') && useAuthStore.getState().isAuthenticated) {
      signOut('company')
      return Promise.reject(error)
    }
    // The plan / trial has ended: the workspace is read-only (the banner explains it)
    if (status === 402 && code === 'PLAN_ENDED') window.dispatchEvent(new CustomEvent('app:plan-ended'))

    if (status === 403) {
      const message = error.response?.data?.message
      if (message === PASSWORD_CHANGE_REQUIRED) {
        // Initial password still in use: flag the session and open the set-password screen
        const { user, setUser } = useAuthStore.getState()
        if (user) setUser({ ...user, mustChangePassword: true })
        if (window.location.pathname !== '/change-password') window.location.replace('/change-password')
        return Promise.reject(error)
      }
      // The role may not open this screen: only a page load (GET) refused by the permission middleware opens the
      // 403 page. A refused action (POST / PUT …) or a business-rule 403 ("task is assigned to Ravi") is just
      // rejected, so the screen stays and its toast shows the server's message.
      const method = (originalRequest?.method ?? 'get').toLowerCase()
      if (method === 'get' && PERMISSION_DENIED.includes(message ?? '')) {
        window.dispatchEvent(new CustomEvent('app:forbidden'))
      }
    }

    if (status === 429) {
      // Rate-limited — notify UI
      window.dispatchEvent(new CustomEvent('app:rate-limited'))
    }

    return Promise.reject(error)
  }
)

export default api

// ─── AI jobs ──────────────────────────────────────────────────────────────────
// Never auto-retry AI calls: every retry is another paid run.

const NO_RETRY = { 'axios-retry': { retries: 0 } }
const AI_UPLOAD = { ...NO_RETRY, headers: { 'Content-Type': 'multipart/form-data' }, timeout: 120_000 }

export type AiJobStart = { jobId: string; kind: string; status: string }
/** What a STEP / STL model measures (apps/api services/model3d) */
export interface ModelGeometry {
  format: 'STEP' | 'STL'
  partName: string | null
  sizeMm: { x: number; y: number; z: number }
  volumeCm3: number | null
  diameters: Array<{ mm: number; faces: number }>
  notes: string[]
}
type AiJobState = { jobId: string; status: 'running' | 'done' | 'failed'; elapsedSec: number; result?: unknown; error?: string }

/** The client stops waiting for an AI job after this long */
const AI_JOB_DEADLINE_MS = 25 * 60_000

/** Starts an AI job and resolves with its result; rejects with the server's message (as err.response.data.message). */
export async function runAiJob<T>(
  start: () => Promise<AiJobStart>,
  onProgress?: (elapsedSec: number) => void,
): Promise<T> {
  const { jobId } = await start()
  const begun = Date.now()
  for (;;) {
    await new Promise((r) => setTimeout(r, 2500))
    // Overall limit, also while the job still says "running" (a stuck job must not spin forever).
    // Well above the server's own per-call AI timeout (10 min), so a genuine slow run is never cut off.
    if (Date.now() - begun > AI_JOB_DEADLINE_MS) {
      const message = 'The AI task is taking too long. Please try again.'
      throw Object.assign(new Error(message), { response: { data: { message } } })
    }
    let state: AiJobState
    try {
      state = await api.get(`/engineering/ai-jobs/${jobId}`).then((r) => r.data as AiJobState)
    } catch (err) {
      // Ride out network blips while polling; a 404 means the job is gone (server restart)
      if ((err as AxiosError)?.response?.status === 404 || Date.now() - begun > 20 * 60_000) throw err
      continue
    }
    onProgress?.(state.elapsedSec)
    if (state.status === 'done') return state.result as T
    if (state.status === 'failed') {
      throw Object.assign(new Error(state.error), { response: { data: { message: state.error } } })
    }
  }
}

/** A file of a master record (photo, setup sheet…) */
const uploadPhoto = (url: string, file: File) => {
  const form = new FormData()
  form.append('file', file)
  return api.post(url, form, { headers: { 'Content-Type': 'multipart/form-data' }, timeout: 60_000 }).then((r) => r.data)
}

// ─── Auth ─────────────────────────────────────────────────────────────────────

export const authApi = {
  /**
   * Username = employee ID (e.g. OPI323232); an email also works (customer portal / older accounts).
   * Starts a session (HttpOnly cookie) — hand the result to startSession() (lib/session.ts).
   */
  /** A session — or, when two-step sign-in is on, { mfaRequired, mfaToken } for loginMfa */
  login: (username: string, password: string, sharedDevice = false): Promise<SessionResponse | MfaChallenge> =>
    api.post('/auth/login', { username, password, sharedDevice }).then((r) => r.data),
  /** Second step: the code from the authenticator app (or a recovery code) */
  loginMfa: (mfaToken: string, code: string): Promise<SessionResponse> =>
    api.post('/auth/login/mfa', { mfaToken, code }, { 'axios-retry': { retries: 0 } } as object).then((r) => r.data),
  /** The user's own e-mail for password resets (empty = remove); needs the current password */
  setOwnEmail: (email: string, password: string): Promise<{ email: string | null }> =>
    api.post('/auth/me/email', { email, password }).then((r) => r.data),
  mfaStatus: (): Promise<MfaStatus> => api.get('/auth/mfa').then((r) => r.data),
  mfaSetup: (): Promise<MfaEnrolment> => api.post('/auth/mfa/setup', {}).then((r) => r.data),
  mfaEnable: (code: string): Promise<{ recoveryCodes: string[] }> => api.post('/auth/mfa/enable', { code }).then((r) => r.data),
  mfaDisable: (password: string): Promise<void> => api.post('/auth/mfa/disable', { password }).then(() => undefined),
  mfaRecoveryCodes: (password: string): Promise<{ recoveryCodes: string[] }> => api.post('/auth/mfa/recovery-codes', { password }).then((r) => r.data),
  me: () => api.get('/auth/me').then((r) => r.data),
  /** Signed-in devices of the current user (Profile) */
  sessions: (): Promise<UserSession[]> => api.get('/auth/sessions').then((r) => r.data),
  revokeSession: (id: string) => api.delete(`/auth/sessions/${id}`).then((r) => r.data),
  /** Keep only this device */
  revokeOtherSessions: () => api.post('/auth/sessions/revoke-others', {}).then((r) => r.data),
  /** Returns a fresh { accessToken, accessExpiresIn } for this session — other devices were signed out */
  changePassword: (currentPassword: string, newPassword: string) =>
    api.post('/auth/change-password', { currentPassword, newPassword }).then((r) => r.data),
  /** First login / after an HR reset: only the new password; returns a fresh { accessToken, accessExpiresIn } */
  setInitialPassword: (newPassword: string) =>
    api.post('/auth/set-initial-password', { newPassword }).then((r) => r.data),
  /** Forgot password: always answers the same (it never tells whether the login exists) */
  forgotPassword: (login: string): Promise<void> =>
    api.post('/auth/forgot-password', { login }).then(() => undefined),
  resetLinkValid: (token: string): Promise<boolean> =>
    api.get('/auth/reset-password', { params: { token } }).then((r) => !!(r.data as { valid: boolean }).valid),
  resetPassword: (token: string, newPassword: string) =>
    api.post('/auth/reset-password', { token, newPassword }).then((r) => r.data),
  tabletMachines: (): Promise<{ id: string; code: string; name: string; machineType: string; currentStatus: string }[]> =>
    api.get('/auth/tablet/machines').then((r) => r.data),
  tabletOperators: (): Promise<{ id: string; code: string; name: string; designation?: string }[]> =>
    api.get('/auth/tablet/operators').then((r) => r.data),
  tabletLogin: (machineId: string, machinePin: string, employeeId: string, operatorPin: string): Promise<any> =>
    api.post('/auth/tablet/login', { machineId, machinePin, employeeId, operatorPin }).then((r) => r.data),
}

// ─── Roles & Permissions (Admin → Roles & Permissions) ──────────────────────

export const accessApi = {
  /** Every permission, grouped by module */
  catalog: (): Promise<PermissionGroup[]> => api.get('/access/catalog').then((r) => r.data),
  roles: (): Promise<RoleInfo[]> => api.get('/access/roles').then((r) => r.data),
  createRole: (data: { code: string; name: string; idPrefix: string; description?: string | null; copyFrom?: string | null }): Promise<RoleInfo> =>
    api.post('/access/roles', data).then((r) => r.data),
  updateRole: (code: string, data: { name?: string; description?: string | null }): Promise<RoleInfo> =>
    api.put(`/access/roles/${code}`, data).then((r) => r.data),
  deleteRole: (code: string) => api.delete(`/access/roles/${code}`).then((r) => r.data),
  setPermissions: (code: string, permissions: string[]): Promise<RoleInfo> =>
    api.put(`/access/roles/${code}/permissions`, { permissions }).then((r) => r.data),
}

// ─── Master Data ──────────────────────────────────────────────────────────────

export const masterApi = {
  // Customers
  getCustomers: (params?: Record<string, unknown>) =>
    api.get('/master/customers', { params }).then((r) => r.data),
  getCustomer: (id: string) =>
    api.get(`/master/customers/${id}`).then((r) => r.data),
  createCustomer: (data: unknown) =>
    api.post('/master/customers', data).then((r) => r.data),
  updateCustomer: (id: string, data: unknown) =>
    api.put(`/master/customers/${id}`, data).then((r) => r.data),
  deleteCustomer: (id: string, password: string) =>
    api.delete(`/master/customers/${id}`, confirmWith(password)).then((r) => r.data),
  getCustomerOrders: (id: string) =>
    api.get(`/master/customers/${id}/orders`).then((r) => r.data),
  getCustomerComplaints: (id: string) =>
    api.get(`/master/customers/${id}/complaints`).then((r) => r.data),
  getCustomerPayments: (id: string) =>
    api.get(`/master/customers/${id}/payments`).then((r) => r.data),
  getCustomerItems: (id: string) =>
    api.get(`/master/customers/${id}/items`).then((r) => r.data),
  getCustomerQuotations: (id: string) =>
    api.get(`/master/customers/${id}/quotations`).then((r) => r.data),
  getCustomerDispatchNotes: (id: string) =>
    api.get(`/master/customers/${id}/dispatch-notes`).then((r) => r.data),
  getCustomerActiveProduction: (id: string) =>
    api.get(`/master/customers/${id}/active-production`).then((r) => r.data),
  // Other documents of an item (not drawings): name + file
  getItemDocuments: (itemId: string) => api.get(`/master/items/${itemId}/documents`).then((r) => r.data),
  addItemDocument: (itemId: string, data: FormData) =>
    api.post(`/master/items/${itemId}/documents`, data, { headers: { 'Content-Type': 'multipart/form-data' } }).then((r) => r.data),
  deleteItemDocument: (itemId: string, docId: string) => api.delete(`/master/items/${itemId}/documents/${docId}`).then((r) => r.data),
  getCustomerSummary: (id: string) =>
    api.get(`/master/customers/${id}/summary`).then((r) => r.data),

  // Vendors
  getVendors: (params?: Record<string, unknown>) =>
    api.get('/master/vendors', { params }).then((r) => r.data),
  getVendor: (id: string) =>
    api.get(`/master/vendors/${id}`).then((r) => r.data),
  createVendor: (data: unknown) =>
    api.post('/master/vendors', data).then((r) => r.data),
  updateVendor: (id: string, data: unknown) =>
    api.put(`/master/vendors/${id}`, data).then((r) => r.data),
  deleteVendor: (id: string, password: string) =>
    api.delete(`/master/vendors/${id}`, confirmWith(password)).then((r) => r.data),
  getVendorPOs: (id: string) =>
    api.get(`/master/vendors/${id}/purchase-orders`).then((r) => r.data),
  getVendorGRNs: (id: string) =>
    api.get(`/master/vendors/${id}/grns`).then((r) => r.data),
  getVendorSummary: (id: string) =>
    api.get(`/master/vendors/${id}/summary`).then((r) => r.data),

  // Employees — read-only lookup for pickers; adding / editing employees and logins is in hrApi
  getEmployees: (params?: Record<string, unknown>) =>
    api.get('/master/employees', { params }).then((r) => r.data),
  getEmployee: (id: string) =>
    api.get(`/master/employees/${id}`).then((r) => r.data),

  // Machines
  getMachines: (params?: Record<string, unknown>) =>
    api.get('/master/machines', { params }).then((r) => r.data),
  getMachine: (id: string) =>
    api.get(`/master/machines/${id}`).then((r) => r.data),
  createMachine: (data: unknown) =>
    api.post('/master/machines', data).then((r) => r.data),
  updateMachine: (id: string, data: unknown) =>
    api.put(`/master/machines/${id}`, data).then((r) => r.data),
  getMachineHistory: (id: string) =>
    api.get(`/master/machines/${id}/history`).then((r) => r.data),
  getMachineOEE: (id: string, params?: Record<string, unknown>) =>
    api.get(`/master/machines/${id}/oee`, { params }).then((r) => r.data),
  calculateMachineRate: (data: unknown) =>
    api.post('/master/machines/calculate-rate', data).then((r) => r.data),
  /** Quoting rate per machine type: fixed, else the average of the type's active machines */
  getMachineTypeRates: () =>
    api.get('/master/machine-type-rates').then((r) => r.data),
  setMachineTabletPin: (id: string, pin: string | null) =>
    api.post(`/master/machines/${id}/tablet-pin`, { pin }).then((r) => r.data),
  /** Removes an unused machine, deactivates one with history; needs the user's password */
  deleteMachine: (id: string, password: string): Promise<{ deleted: boolean }> =>
    api.delete(`/master/machines/${id}`, confirmWith(password)).then((r) => r.data),
  setMachineTypeRate: (machineType: string, hourlyRate: number | null, setupHourlyRate: number | null) =>
    api.put(`/master/machine-type-rates/${machineType}`, { hourlyRate, setupHourlyRate }).then((r) => r.data),

  // Items
  getItems: (params?: Record<string, unknown>) =>
    api.get('/master/items', { params }).then((r) => r.data),
  getItem: (id: string) =>
    api.get(`/master/items/${id}`).then((r) => r.data),
  createItem: (data: unknown) =>
    api.post('/master/items', data).then((r) => r.data),
  updateItem: (id: string, data: unknown) =>
    api.put(`/master/items/${id}`, data).then((r) => r.data),
  deleteItem: (id: string, password: string) =>
    api.delete(`/master/items/${id}`, confirmWith(password)).then((r) => r.data),
  /** DRAFT → RELEASED (approved primary drawing + approved routing); only released items are quoted / made */
  releaseItem: (id: string) =>
    api.post(`/master/items/${id}/release`).then((r) => r.data),
  /** Admin only: Released → Draft, reason kept in the audit log */
  unreleaseItem: (id: string, reason: string) =>
    api.post(`/master/items/${id}/unrelease`, { reason }).then((r) => r.data),
  /** Items already using this code / customer part no / drawing no */
  findItemDuplicates: (params: { code?: string; customerPartNo?: string; drawingNo?: string; excludeId?: string }) =>
    api.get('/master/items/duplicates', { params }).then((r) => r.data),
  /** The item's one routing (created empty as Draft the first time), with steps, tools and gauges */
  getItemRouting: (id: string) =>
    api.get(`/master/items/${id}/routing`).then((r) => r.data),
  getItemProductionAnalytics: (id: string) =>
    api.get(`/master/items/${id}/production-analytics`).then((r) => r.data),

  // Cost Heads
  getCostHeads: (params?: Record<string, unknown>) =>
    api.get('/master/cost-heads', { params }).then((r) => r.data),
  createCostHead: (data: unknown) =>
    api.post('/master/cost-heads', data).then((r) => r.data),
  updateCostHead: (id: string, data: unknown) =>
    api.put(`/master/cost-heads/${id}`, data).then((r) => r.data),
  deleteCostHead: (id: string, password: string) =>
    api.delete(`/master/cost-heads/${id}`, confirmWith(password)).then((r) => r.data),

  // Operations
  getOperations: (params?: Record<string, unknown>) =>
    api.get('/master/operations', { params }).then((r) => r.data),
  createOperation: (data: unknown) =>
    api.post('/master/operations', data).then((r) => r.data),
  updateOperation: (id: string, data: unknown) =>
    api.put(`/master/operations/${id}`, data).then((r) => r.data),
  deleteOperation: (id: string, password: string) =>
    api.delete(`/master/operations/${id}`, confirmWith(password)).then((r) => r.data),

  // Routings
  getRoutings: (params?: Record<string, unknown>) =>
    api.get('/master/routings', { params }).then((r) => r.data),
  getRouting: (id: string) =>
    api.get(`/master/routings/${id}`).then((r) => r.data),
  updateRoutingOperations: (id: string, data: unknown) =>
    api.put(`/master/routings/${id}/operations`, data).then((r) => r.data),
  uploadRoutingFile: (stepId: string, kind: string, file: File): Promise<{ path: string }> =>
    uploadPhoto(`/master/routing-operations/${stepId}/files/${kind}`, file),
  removeRoutingFile: (stepId: string, kind: string) =>
    api.delete(`/master/routing-operations/${stepId}/files/${kind}`).then((r) => r.data),
  getRoutingDimensions: (id: string) =>
    api.get(`/master/routings/${id}/dimensions`).then((r) => r.data),
  approveRouting: (id: string) =>
    api.post(`/master/routings/${id}/approve`).then((r) => r.data),
  /** Drawing changed but the process didn't: keep the routing, point it at the current drawing revision. */
  markRoutingReviewed: (id: string) =>
    api.post(`/master/routings/${id}/mark-reviewed`).then((r) => r.data),
  /** Approved versions of the routing (steps frozen at each approval), newest first */
  /** Admin only: Approved → Draft, reason kept in the audit log */
  revertRoutingApproval: (id: string, reason: string) =>
    api.post(`/master/routings/${id}/revert-approval`, { reason }).then((r) => r.data),
  getRoutingHistory: (id: string) =>
    api.get(`/master/routings/${id}/history`).then((r) => r.data),

  // Materials
  getMaterials: (params?: Record<string, unknown>) =>
    api.get('/master/materials', { params }).then((r) => r.data),
  createMaterial: (data: unknown) =>
    api.post('/master/materials', data).then((r) => r.data),
  updateMaterial: (id: string, data: unknown) =>
    api.put(`/master/materials/${id}`, data).then((r) => r.data),
  deleteMaterial: (id: string, password: string) =>
    api.delete(`/master/materials/${id}`, confirmWith(password)).then((r) => r.data),

  // Tools
  getTools: (params?: Record<string, unknown>) =>
    api.get('/master/tools', { params }).then((r) => r.data),
  createTool: (data: unknown) =>
    api.post('/master/tools', data).then((r) => r.data),
  updateTool: (id: string, data: unknown) =>
    api.put(`/master/tools/${id}`, data).then((r) => r.data),
  deleteTool: (id: string, password: string) =>
    api.delete(`/master/tools/${id}`, confirmWith(password)).then((r) => r.data),
  uploadToolPhoto: (id: string, file: File) => uploadPhoto(`/master/tools/${id}/photo`, file),
  removeToolPhoto: (id: string) => api.delete(`/master/tools/${id}/photo`).then((r) => r.data),

  // Gauges
  getGauges: (params?: Record<string, unknown>) =>
    api.get('/master/gauges', { params }).then((r) => r.data),
  createGauge: (data: unknown) =>
    api.post('/master/gauges', data).then((r) => r.data),
  updateGauge: (id: string, data: unknown) =>
    api.put(`/master/gauges/${id}`, data).then((r) => r.data),
  deleteGauge: (id: string, password: string) =>
    api.delete(`/master/gauges/${id}`, confirmWith(password)).then((r) => r.data),

  // Shifts
  getShifts: () => api.get('/master/shifts').then((r) => r.data),
  createShift: (data: unknown) => api.post('/master/shifts', data).then((r) => r.data),
  updateShift: (id: string, data: unknown) =>
    api.put(`/master/shifts/${id}`, data).then((r) => r.data),

  // Cutting Inserts
  getCuttingInserts: (params?: { lowStock?: boolean; page?: number; limit?: number; search?: string }) =>
    api.get('/master/cutting-inserts', { params }).then((r) => r.data),
  getCuttingInsert: (id: string) =>
    api.get(`/master/cutting-inserts/${id}`).then((r) => r.data),
  createCuttingInsert: (data: unknown) =>
    api.post('/master/cutting-inserts', data).then((r) => r.data),
  updateCuttingInsert: (id: string, data: unknown) =>
    api.put(`/master/cutting-inserts/${id}`, data).then((r) => r.data),
  uploadInsertPhoto: (id: string, file: File) => uploadPhoto(`/master/cutting-inserts/${id}/photo`, file),
  removeInsertPhoto: (id: string) => api.delete(`/master/cutting-inserts/${id}/photo`).then((r) => r.data),
  adjustInsertStock: (id: string, delta: number, reason: string) =>
    api.post(`/master/cutting-inserts/${id}/stock`, { delta, reason }).then((r) => r.data),
}

// ─── Sales ────────────────────────────────────────────────────────────────────

export const salesApi = {
  // Delivery schedules: dated quantities per order line
  getOrderSchedules: (soId: string) =>
    api.get(`/sales/orders/${soId}/schedules`).then((r) => r.data),
  saveOrderSchedule: (soId: string, soItemId: string, lines: { dueDate: string; qty: number; notes: string | null }[]) =>
    api.put(`/sales/orders/${soId}/items/${soItemId}/schedule`, { lines }).then((r) => r.data),
  getDeliverySchedule: (params: { to?: string; state?: string }) =>
    api.get('/sales/delivery-schedule', { params }).then((r) => r.data),

  // RFQs
  getRFQs: (params?: Record<string, unknown>) =>
    api.get('/sales/rfq', { params }).then((r) => r.data),
  getRFQ: (id: string) =>
    api.get(`/sales/rfq/${id}`).then((r) => r.data),
  createRFQ: (data: unknown) =>
    api.post('/sales/rfq', data).then((r) => r.data),
  updateRFQ: (id: string, data: unknown) =>
    api.put(`/sales/rfq/${id}`, data).then((r) => r.data),
  addRfqItems: (id: string, data: unknown) =>
    api.post(`/sales/rfq/${id}/items`, data).then((r) => r.data),
  removeRfqItem: (rfqId: string, itemId: string) =>
    api.delete(`/sales/rfq/${rfqId}/items/${itemId}`).then((r) => r.data),

  // Quotations
  getQuotations: (params?: Record<string, unknown>) =>
    api.get('/sales/quotations', { params }).then((r) => r.data),
  getQuotation: (id: string) =>
    api.get(`/sales/quotations/${id}`).then((r) => r.data),
  createQuotation: (data: unknown) =>
    api.post('/sales/quotations', data).then((r) => r.data),
  createQuotationFromRfq: (rfqId: string) =>
    api.post(`/sales/quotations/from-rfq/${rfqId}`).then((r) => r.data),
  updateQuotation: (id: string, data: unknown) =>
    api.put(`/sales/quotations/${id}`, data).then((r) => r.data),
  sendQuotation: (id: string) =>
    api.post(`/sales/quotations/${id}/send`).then((r) => r.data),
  acceptQuotation: (id: string) =>
    api.post(`/sales/quotations/${id}/accept`).then((r) => r.data),
  /** Lost: { reason: PRICE|DELIVERY|TECHNICAL|NO_RESPONSE|OTHER, note?, competitorPrice? } */
  rejectQuotation: (id: string, data: unknown) =>
    api.post(`/sales/quotations/${id}/reject`, data).then((r) => r.data),
  /** New revision R(n+1); the current one becomes SUPERSEDED */
  reviseQuotation: (id: string) =>
    api.post(`/sales/quotations/${id}/revise`).then((r) => r.data),
  /** Re-cost every routing-costed line from today's rates / routing / tools */
  recostQuotation: (id: string) =>
    api.post(`/sales/quotations/${id}/recost`).then((r) => r.data),
  /** Routing cost build-up of an item for a qty / lot size (preview) */
  estimateItem: (params: { itemId: string; qty: number; lotSize?: number }) =>
    api.get('/sales/quotations/estimate', { params }).then((r) => r.data),
  /** Piece cost + suggested price of an item from its routing (needs costing.view) */
  itemCost: (itemId: string, params: { qty: number; lotSize?: number }): Promise<PieceCost> =>
    api.get(`/master/items/${itemId}/cost`, { params }).then((r) => r.data),
  /** The customer's quotation: prices and terms only */
  quotationDocument: (id: string): Promise<QuotationDocument> =>
    api.get(`/sales/quotations/${id}/document`).then((r) => r.data),
  getQuoteTerms: (): Promise<QuoteTerms> => api.get('/sales/quote-terms').then((r) => r.data),
  updateQuoteTerms: (data: Partial<QuoteTerms>): Promise<QuoteTerms> => api.put('/sales/quote-terms', data).then((r) => r.data),
  getCostingSettings: () =>
    api.get('/sales/costing-settings').then((r) => r.data),
  updateCostingSettings: (data: unknown) =>
    api.put('/sales/costing-settings', data).then((r) => r.data),
  addQuotationItem: (id: string, data: unknown) =>
    api.post(`/sales/quotations/${id}/items`, data).then((r) => r.data),
  updateQuotationItem: (quotId: string, itemId: string, data: unknown) =>
    api.put(`/sales/quotations/${quotId}/items/${itemId}`, data).then((r) => r.data),
  removeQuotationItem: (quotId: string, itemId: string) =>
    api.delete(`/sales/quotations/${quotId}/items/${itemId}`).then((r) => r.data),
  /** Server-side pricing preview for a quotation line (nothing is saved) */
  calculateQuotationItem: (data: unknown) =>
    api.post('/sales/quotations/calculate', data).then((r) => r.data),

  // Sales Orders
  getOrders: (params?: Record<string, unknown>) =>
    api.get('/sales/orders', { params }).then((r) => r.data),
  getOrder: (id: string) =>
    api.get(`/sales/orders/${id}`).then((r) => r.data),
  createOrder: (data: unknown) =>
    api.post('/sales/orders', data).then((r) => r.data),
  updateOrder: (id: string, data: unknown) =>
    api.put(`/sales/orders/${id}`, data).then((r) => r.data),
  cancelOrder: (id: string) =>
    api.post(`/sales/orders/${id}/cancel`).then((r) => r.data),
  closeOrder: (id: string) =>
    api.post(`/sales/orders/${id}/close`).then((r) => r.data),
  addSoItem: (id: string, data: unknown) =>
    api.post(`/sales/orders/${id}/items`, data).then((r) => r.data),
  removeSoItem: (soId: string, itemId: string) =>
    api.delete(`/sales/orders/${soId}/items/${itemId}`).then((r) => r.data),

  // Complaints
  getComplaints: (params?: Record<string, unknown>) =>
    api.get('/sales/complaints', { params }).then((r) => r.data),
  getComplaint: (id: string) =>
    api.get(`/sales/complaints/${id}`).then((r) => r.data),
  createComplaint: (data: unknown) =>
    api.post('/sales/complaints', data).then((r) => r.data),
  updateComplaint: (id: string, data: unknown) =>
    api.put(`/sales/complaints/${id}`, data).then((r) => r.data),
  closeComplaint: (id: string) =>
    api.post(`/sales/complaints/${id}/close`).then((r) => r.data),
}

// ─── Engineering ──────────────────────────────────────────────────────────────

export const engineeringApi = {
  // Drawings
  getDrawings: (params?: Record<string, unknown>) =>
    api.get('/engineering/drawings', { params }).then((r) => r.data),
  getDrawing: (id: string) =>
    api.get(`/engineering/drawings/${id}`).then((r) => r.data),
  /** Edit drawing details / item link (itemId null = Unassigned); isPrimary makes it the item's primary drawing. */
  updateDrawing: (id: string, data: { drawingNo?: string; title?: string | null; drawingType?: string; itemId?: string | null; isPrimary?: boolean }) =>
    api.put(`/engineering/drawings/${id}`, data).then((r) => r.data),
  /**
   * The one drawing upload (multipart, file required). New drawing: drawingNo, title?, drawingType?, itemId?, isPrimary?.
   * Revision: isRevision=true + drawingId (+ itemId). Both: revision, changeNotes?, receivedDate?, customerRef?, file.
   */
  uploadDrawing: (data: FormData) =>
    api.post('/engineering/drawings', data, {
      headers: { 'Content-Type': 'multipart/form-data' },
    }).then((r) => r.data),
  approveDrawingRevision: (revId: string) =>
    api.put(`/engineering/drawings/revisions/${revId}/approve`).then((r) => r.data),
  /** Admin only: approved → pending approval, reason kept in the audit log */
  revertDrawingApproval: (revId: string, reason: string) =>
    api.post(`/engineering/drawings/revisions/${revId}/revert-approval`, { reason }).then((r) => r.data),
  /** Dimensions tab Save: every pending edit / new row / deleted row / verify tick of a revision */
  saveDimensionBatch: (revId: string, batch: { updates: { id: string; data: Record<string, unknown> }[]; creates: Record<string, unknown>[]; deletes: string[]; verify: string[]; unverify: string[] }) =>
    api.post(`/engineering/drawings/revisions/${revId}/dimensions/batch`, batch).then((r) => r.data),

  // Engineering flow: drawing → dimensions → routing → NC.
  // AI steps return { jobId } at once — wrap them in runAiJob() to wait for the result.
  getAiStatus: () =>
    api.get('/engineering/ai-status').then((r) => r.data),
  getItemFlowStatus: (itemId: string) =>
    api.get(`/engineering/items/${itemId}/flow-status`).then((r) => r.data),

  /** Reads the drawing (AI job); `support` = what the casting drawing and the 3D model said, for a more accurate reading */
  analyzeDrawing: (file: File, support?: { casting?: Record<string, unknown> | null; model?: ModelGeometry | null }) => {
    const fd = new FormData()
    fd.append('file', file)
    if (support && (support.casting || support.model)) fd.append('support', JSON.stringify(support))
    return api.post('/engineering/drawings/analyze', fd, AI_UPLOAD).then((r) => r.data as AiJobStart)
  },
  /** A STEP / STL model → overall size, volume, round faces (no AI; the server does not keep this copy) */
  readModel: (file: File) => {
    const fd = new FormData()
    fd.append('file', file)
    return api.post('/engineering/drawings/read-model', fd, AI_UPLOAD).then((r) => r.data as ModelGeometry)
  },
  createItemFromDrawing: (data: unknown) =>
    api.post('/engineering/items-from-drawing', data, NO_RETRY).then((r) => r.data),
  /** Casting / forging drawing → weight, material, number / revision, size, heat treatment, tests (AI job) */
  readCastingDrawing: (file: File) => {
    const fd = new FormData()
    fd.append('file', file)
    return api.post('/engineering/drawings/read-casting', fd, AI_UPLOAD).then((r) => r.data as AiJobStart)
  },
  /** Re-read a saved casting / forging drawing revision (AI job) */
  readCastingRevision: (revisionId: string) =>
    api.post(`/engineering/drawings/revisions/${revisionId}/read-casting`, {}, NO_RETRY).then((r) => r.data as AiJobStart),
  /** Package link: the casting / forging revision a finish revision is made from (null = none) */
  setRevisionCasting: (revisionId: string, castingRevisionId: string | null) =>
    api.put(`/engineering/drawings/revisions/${revisionId}/casting`, { castingRevisionId }).then((r) => r.data),
  /** 3D model of a drawing revision (same number and revision letter) */
  uploadRevisionModel: (revisionId: string, file: File) => {
    const fd = new FormData()
    fd.append('file', file)
    return api.post(`/engineering/drawings/revisions/${revisionId}/model`, fd, { headers: { 'Content-Type': 'multipart/form-data' } }).then((r) => r.data)
  },

  extractDrawingDimensions: (revId: string) =>
    api.post(`/engineering/drawings/revisions/${revId}/extract`, undefined, NO_RETRY).then((r) => r.data as AiJobStart),
  setDrawingVariant: (revId: string, size: string) =>
    api.put(`/engineering/drawings/revisions/${revId}/variant`, { size }).then((r) => r.data),
  setDrawingDefaultTolerance: (revId: string, data: { linear: string; angular: string }) =>
    api.put(`/engineering/drawings/revisions/${revId}/default-tolerance`, data).then((r) => r.data),
  setCurrentDrawingRevision: (revId: string) =>
    api.put(`/engineering/drawings/revisions/${revId}/set-current`).then((r) => r.data),
  getRevisionRoutings: (revId: string) =>
    api.get(`/engineering/drawings/revisions/${revId}/routings`).then((r) => r.data),
  getDrawingExtraction: (revId: string) =>
    api.get(`/engineering/drawings/revisions/${revId}/extraction`).then((r) => r.data),
  createDimension: (revId: string, data: Record<string, unknown>) =>
    api.post(`/engineering/drawings/revisions/${revId}/dimensions`, data).then((r) => r.data),
  updateDimension: (dimId: string, data: Record<string, unknown>) =>
    api.put(`/engineering/drawings/dimensions/${dimId}`, data).then((r) => r.data),
  deleteDimension: (dimId: string) =>
    api.delete(`/engineering/drawings/dimensions/${dimId}`).then((r) => r.data),
  /** AI / text / Excel rows are suggestions until verified; no ids = verify all of the revision */
  verifyDimensions: (revId: string, ids?: string[]) =>
    api.post(`/engineering/drawings/revisions/${revId}/dimensions/verify`, { ids }).then((r) => r.data),
  unverifyDimensions: (revId: string, ids: string[]) =>
    api.post(`/engineering/drawings/revisions/${revId}/dimensions/unverify`, { ids }).then((r) => r.data),
  /** The .xlsx (Blob): blank template, or with current = true the revision's dimensions to edit and upload again */
  downloadDimensionTemplate: (revId: string, current = false) =>
    api.get(`/engineering/drawings/revisions/${revId}/dimensions/template.xlsx`, { params: current ? { current: true } : undefined, responseType: 'blob' }).then((r) => r.data as Blob),
  /** confirm = false → preview (new / updated / unchanged / removed / errors); true → apply (refused while rows have errors) */
  importDimensions: (revId: string, file: File, confirm: boolean) => {
    const fd = new FormData()
    fd.append('file', file)
    fd.append('confirm', String(confirm))
    return api.post(`/engineering/drawings/revisions/${revId}/dimensions/import`, fd, { ...NO_RETRY, headers: { 'Content-Type': 'multipart/form-data' } }).then((r) => r.data)
  },
  /** Drawing vs Item: primary drawing's reading compared with the item */
  getDrawingConflicts: (itemId: string) =>
    api.get(`/engineering/items/${itemId}/drawing-conflicts`).then((r) => r.data),
  applyDrawingFields: (itemId: string, fields: string[]) =>
    api.post(`/engineering/items/${itemId}/drawing-conflicts/apply`, { fields }).then((r) => r.data),

  planProcess: (revId: string) =>
    api.post(`/engineering/drawings/revisions/${revId}/plan-process`, undefined, NO_RETRY).then((r) => r.data as AiJobStart),
  confirmPlan: (revId: string, data: unknown) =>
    api.post(`/engineering/drawings/revisions/${revId}/confirm-plan`, data, NO_RETRY).then((r) => r.data),
  generateNcCode: (routingOpId: string, data: { machineId?: string | null; controller?: string | null; programRef?: string | null; ncVersionId?: string | null }) =>
    api.post(`/engineering/routing-operations/${routingOpId}/generate-nc-code`, data, NO_RETRY).then((r) => r.data as AiJobStart),
  saveNcProgram: (routingOpId: string, data: unknown) =>
    api.post(`/engineering/routing-operations/${routingOpId}/nc-program`, data, NO_RETRY).then((r) => r.data),

  // NC Programs
  getNCPrograms: (params?: Record<string, unknown>) =>
    api.get('/engineering/nc-programs', { params }).then((r) => r.data),
  getNCProgram: (id: string) =>
    api.get(`/engineering/nc-programs/${id}`).then((r) => r.data),
  uploadNCProgram: (data: FormData) =>
    api.post('/engineering/nc-programs/upload', data, {
      headers: { 'Content-Type': 'multipart/form-data' },
    }).then((r) => r.data),
  /** Prove-out: DRAFT → PROVEN (first piece OK) → RELEASED (operators get it) */
  proveNcVersion: (programId: string, versionId: string) =>
    api.put(`/engineering/nc-programs/${programId}/versions/${versionId}/prove`).then((r) => r.data),
  releaseNcVersion: (programId: string, versionId: string) =>
    api.put(`/engineering/nc-programs/${programId}/versions/${versionId}/release`).then((r) => r.data),
  /** Admin only: Released → Proven, reason kept in the audit log */
  revertNcRelease: (programId: string, versionId: string, reason: string) =>
    api.post(`/engineering/nc-programs/${programId}/versions/${versionId}/revert-release`, { reason }).then((r) => r.data),

  // Setup plan + programmer verification workflow
  generateSetupPlan: (routingOpId: string, data: { machineId?: string | null; ncVersionId?: string | null }) =>
    api.post(`/engineering/routing-operations/${routingOpId}/generate-setup-plan`, data, NO_RETRY).then((r) => r.data as AiJobStart),
  approveSetupPlan: (programId: string, versionId: string, setupPlan: unknown) =>
    api.post(`/engineering/nc-programs/${programId}/versions/${versionId}/approve-setup-plan`, { setupPlan }, NO_RETRY).then((r) => r.data),
  /** Prove-out: the next work order runs the verified draft; the first-off approval of that run proves it */
  sendForProveOut: (programId: string, versionId: string) =>
    api.post(`/engineering/nc-programs/${programId}/versions/${versionId}/send-for-prove-out`, {}, NO_RETRY).then((r) => r.data),
  withdrawProveOut: (programId: string, versionId: string) =>
    api.post(`/engineering/nc-programs/${programId}/versions/${versionId}/withdraw-prove-out`, {}, NO_RETRY).then((r) => r.data),
  /** Tool room fixtures in service, for the setup plan */
  getFixtureOptions: (search?: string) =>
    api.get('/engineering/fixture-options', { params: { search: search || undefined } }).then((r) => r.data),
  /** Code into a draft version (kept with its setup plan): from the editor / AI, or the CAM system's posted file */
  saveVersionCode: (programId: string, versionId: string, data: { code: string; source: 'AI' | 'MANUAL' }) =>
    api.put(`/engineering/nc-programs/${programId}/versions/${versionId}/code`, data, NO_RETRY).then((r) => r.data),
  uploadVersionFile: (programId: string, versionId: string, data: FormData) =>
    api.post(`/engineering/nc-programs/${programId}/versions/${versionId}/file`, data, { ...NO_RETRY, headers: { 'Content-Type': 'multipart/form-data' } }).then((r) => r.data),
  fillPlaceholder: (programId: string, versionId: string, data: { featureId: string; code: string }) =>
    api.post(`/engineering/nc-programs/${programId}/versions/${versionId}/fill-placeholder`, data, NO_RETRY).then((r) => r.data),
  recordSimulation: (programId: string, versionId: string, data: FormData) =>
    api.post(`/engineering/nc-programs/${programId}/versions/${versionId}/simulation`, data, { ...NO_RETRY, headers: { 'Content-Type': 'multipart/form-data' } }).then((r) => r.data),
  getSetupSheet: (programId: string, versionId: string) =>
    api.get(`/engineering/nc-programs/${programId}/versions/${versionId}/setup-sheet`).then((r) => r.data),
  getToolOffsetSheet: (programId: string, versionId: string) =>
    api.get(`/engineering/nc-programs/${programId}/versions/${versionId}/tool-offset-sheet`).then((r) => r.data),
  /** The full NC workflow of a routing step: its open draft, else a new empty draft (setup plan first) */
  startNcWorkflow: (opId: string, data: { programNo: string; controller?: string | null; machineId?: string | null }) =>
    api.post(`/engineering/routing-operations/${opId}/nc-workflow`, data, NO_RETRY)
      .then((r) => r.data as { programId: string; versionId: string; version: number; reused: boolean }),
  /** Edit as new version: a proven / released version's code + setup plan → a new DRAFT (or the open draft) */
  newDraftFromVersion: (programId: string, versionId: string) =>
    api.post(`/engineering/nc-programs/${programId}/versions/${versionId}/new-draft`, {}, NO_RETRY)
      .then((r) => r.data as { programId: string; versionId: string; version: number; reused: boolean }),
  /** "Download for NX": zip with the part model, program, setup plan, tools and the NX setup journal */
  downloadNxPackage: (programId: string, versionId: string) =>
    api.get(`/engineering/nc-programs/${programId}/versions/${versionId}/nx-package`, { responseType: 'blob' })
      .then((r) => ({ blob: r.data as Blob, fileName: /filename="([^"]+)"/.exec(String(r.headers?.['content-disposition'] ?? ''))?.[1] ?? 'spindleiq_nx_package.zip' })),
  updateDncProgramNo: (opId: string, dncProgramNo: string | null) =>
    api.put(`/engineering/routing-operations/${opId}/dnc-program-no`, { dncProgramNo }).then((r) => r.data),

  // PPAP Documents
  getPPAPDocuments: (params?: Record<string, unknown>) =>
    api.get('/engineering/ppap-documents', { params }).then((r) => r.data),
  // Alias used by ItemDetail.tsx
  getPPAP: (params?: Record<string, unknown>) =>
    api.get('/engineering/ppap-documents', { params }).then((r) => r.data),
  createPPAPDocument: (data: FormData) =>
    api.post('/engineering/ppap-documents', data, {
      headers: { 'Content-Type': 'multipart/form-data' },
    }).then((r) => r.data),
  updatePPAPDocument: (id: string, data: FormData | Record<string, unknown>) => {
    if (data instanceof FormData) {
      return api.put(`/engineering/ppap-documents/${id}`, data, {
        headers: { 'Content-Type': 'multipart/form-data' },
      }).then((r) => r.data)
    }
    return api.put(`/engineering/ppap-documents/${id}`, data).then((r) => r.data)
  },
}

// ─── Procurement ──────────────────────────────────────────────────────────────

export const procurementApi = {
  // Purchase RFQs: ask vendors, compare rates, award → draft POs
  getPurchaseRfqs: (params?: Record<string, unknown>) =>
    api.get('/procurement/rfqs', { params }).then((r) => r.data),
  getPurchaseRfq: (id: string) =>
    api.get(`/procurement/rfqs/${id}`).then((r) => r.data),
  createPurchaseRfq: (data: unknown) =>
    api.post('/procurement/rfqs', data).then((r) => r.data),
  addRfqVendor: (id: string, vendorId: string) =>
    api.post(`/procurement/rfqs/${id}/vendors`, { vendorId }).then((r) => r.data),
  saveRfqQuotes: (id: string, data: unknown) =>
    api.put(`/procurement/rfqs/${id}/quotes`, data).then((r) => r.data),
  awardRfq: (id: string, data: unknown) =>
    api.post(`/procurement/rfqs/${id}/award`, data).then((r) => r.data),
  cancelRfq: (id: string) =>
    api.post(`/procurement/rfqs/${id}/cancel`, {}).then((r) => r.data),

  // Purchase Orders
  getPurchaseOrders: (params?: Record<string, unknown>) =>
    api.get('/procurement/purchase-orders', { params }).then((r) => r.data),
  getPurchaseOrder: (id: string) =>
    api.get(`/procurement/purchase-orders/${id}`).then((r) => r.data),
  createPurchaseOrder: (data: unknown) =>
    api.post('/procurement/purchase-orders', data).then((r) => r.data),
  updatePurchaseOrder: (id: string, data: unknown) =>
    api.put(`/procurement/purchase-orders/${id}`, data).then((r) => r.data),
  // Line items
  addPoItem: (poId: string, data: unknown) =>
    api.post(`/procurement/purchase-orders/${poId}/items`, data).then((r) => r.data),
  removePoItem: (poId: string, itemId: string) =>
    api.delete(`/procurement/purchase-orders/${poId}/items/${itemId}`).then((r) => r.data),
  // Status transitions
  sendPO: (id: string) =>
    api.post(`/procurement/purchase-orders/${id}/send`).then((r) => r.data),
  cancelPO: (id: string) =>
    api.post(`/procurement/purchase-orders/${id}/cancel`).then((r) => r.data),
  closePO: (id: string) =>
    api.post(`/procurement/purchase-orders/${id}/close`).then((r) => r.data),
  receiveGRN: (poId: string, data: unknown) =>
    api.post(`/procurement/purchase-orders/${poId}/receive`, data).then((r) => r.data),

  // GRNs
  /** Receive on the vendor's challan with no PO. */
  receiveDirectGRN: (data: unknown) =>
    api.post('/procurement/grn/direct', data).then((r) => r.data),
  getGRNs: (params?: Record<string, unknown>) =>
    api.get('/procurement/grn', { params }).then((r) => r.data),
  getGRN: (id: string) =>
    api.get(`/procurement/grn/${id}`).then((r) => r.data),

  // Vendor analytics
  getVendorPoHistory: (vendorId: string) =>
    api.get(`/procurement/vendors/${vendorId}/po-history`).then((r) => r.data),
  getVendorPerformance: (vendorId: string) =>
    api.get(`/procurement/vendors/${vendorId}/performance`).then((r) => r.data),

  // Debit notes (to vendors)
  getDebitNotes: (params?: Record<string, unknown>) =>
    api.get('/procurement/debit-notes', { params }).then((r) => r.data),
  getDebitNote: (id: string) =>
    api.get(`/procurement/debit-notes/${id}`).then((r) => r.data),
  getDebitableGrnLines: (grId: string) =>
    api.get('/procurement/debit-notes/grn-lines', { params: { grId } }).then((r) => r.data),
  createDebitNote: (data: unknown) =>
    api.post('/procurement/debit-notes', data).then((r) => r.data),
  issueDebitNote: (id: string) =>
    api.post(`/procurement/debit-notes/${id}/issue`, {}).then((r) => r.data),
  cancelDebitNote: (id: string, reason?: string) =>
    api.post(`/procurement/debit-notes/${id}/cancel`, { reason: reason || null }).then((r) => r.data),
}

// ─── Stores ───────────────────────────────────────────────────────────────────

export const scrapApi = {
  // Scrap types (names + reference prices)
  getTypes: () => api.get('/scrap/types').then((r) => r.data),
  createType: (data: unknown) => api.post('/scrap/types', data).then((r) => r.data),
  updateType: (id: string, data: unknown) => api.put(`/scrap/types/${id}`, data).then((r) => r.data),
  // The inventory
  getStock: () => api.get('/scrap/stock').then((r) => r.data),
  getLedger: (params?: Record<string, unknown>) => api.get('/scrap/ledger', { params }).then((r) => r.data),
  adjust: (data: unknown) => api.post('/scrap/adjustments', data).then((r) => r.data),
  // Per sales order: expected against produced
  getOrders: (params?: Record<string, unknown>) => api.get('/scrap/orders', { params }).then((r) => r.data),
  getOrder: (soId: string) => api.get(`/scrap/orders/${soId}`).then((r) => r.data),
  // Sales
  getSales: (params?: Record<string, unknown>) => api.get('/scrap/sales', { params }).then((r) => r.data),
  createSale: (data: unknown) => api.post('/scrap/sales', data).then((r) => r.data),
}

export const storesApi = {
  // Items that arrive to be machined: vendor challan (own stock) or customer challan (job work)
  receiveItems: (data: unknown) => api.post('/stores/item-receipts', data).then((r) => r.data),
  getItemReceipts: (params?: Record<string, unknown>) => api.get('/stores/item-receipts', { params }).then((r) => r.data),
  getItemReceipt: (id: string) => api.get(`/stores/item-receipts/${id}`).then((r) => r.data),
  getItemLots: (params?: Record<string, unknown>) => api.get('/stores/item-lots', { params }).then((r) => r.data),
  issueItem: (data: unknown) => api.post('/stores/item-issues', data).then((r) => r.data),
  returnItem: (data: { lotId: string; woId: string; qty: number; reason: string }) => api.post('/stores/item-issues/return', data).then((r) => r.data),
  adjustItemLot: (lotId: string, delta: number, reason: string) => api.post(`/stores/item-lots/${lotId}/adjust`, { delta, reason }).then((r) => r.data),
  getItemStockLedger: (params?: Record<string, unknown>) => api.get('/stores/item-stock-ledger', { params }).then((r) => r.data),
  getWorkOrderItemReconciliation: (woId: string) => api.get(`/stores/item-stock/work-orders/${woId}`).then((r) => r.data),
  getCustomerItemLedger: (customerId: string) => api.get(`/stores/item-ledger/customers/${customerId}`).then((r) => r.data),
  getStock: (params?: Record<string, unknown>) =>
    api.get('/stores/stock', { params }).then((r) => r.data),
  getMaterialLots: (params?: Record<string, unknown>) =>
    api.get('/stores/lots', { params }).then((r) => r.data),
  getLot: (id: string) =>
    api.get(`/stores/lots/${id}`).then((r) => r.data),
  uploadLotCertificate: (kind: 'material' | 'item', lotId: string, file: File) =>
    uploadPhoto(`/stores/${kind === 'item' ? 'item-lots' : 'lots'}/${lotId}/certificate`, file),
  removeLotCertificate: (kind: 'material' | 'item', lotId: string) =>
    api.delete(`/stores/${kind === 'item' ? 'item-lots' : 'lots'}/${lotId}/certificate`).then((r) => r.data),
  getLotsForMaterial: (materialId: string) =>
    api.get(`/stores/stock/${materialId}/lots`).then((r) => r.data),
  updateLotStatus: (id: string, status: string) =>
    api.put(`/stores/lots/${id}/status`, { status }).then((r) => r.data),
  adjustStock: (id: string, data: unknown) =>
    api.post(`/stores/lots/${id}/adjust`, data).then((r) => r.data),
  getStockLedger: (params?: Record<string, unknown>) =>
    api.get('/stores/ledger', { params }).then((r) => r.data),
  getMaterialIssues: (params?: Record<string, unknown>) =>
    api.get('/stores/issuance', { params }).then((r) => r.data),
  issueMaterial: (data: unknown) =>
    api.post('/stores/issuance', data).then((r) => r.data),
  returnMaterial: (data: unknown) =>
    api.post('/stores/returns', data).then((r) => r.data),
  getIssuesByJobCard: (jobCardId: string) =>
    api.get(`/stores/issuance/by-job/${jobCardId}`).then((r) => r.data),
  // Material requests — operators ask, stores / admin issue (stock comes out) or reject
  getMaterialRequests: (params?: { status?: MaterialRequestStatus; mine?: boolean; search?: string; page?: number; pageSize?: number }): Promise<Paged<MaterialRequest>> =>
    api.get('/stores/material-requests', { params }).then((r) => r.data),
  getMaterialRequestSummary: (mine?: boolean): Promise<Record<MaterialRequestStatus, number>> =>
    api.get('/stores/material-requests/summary', { params: mine ? { mine: 'true' } : undefined }).then((r) => r.data),
  getRequestMaterials: (params: { taskId?: string; search?: string }): Promise<RequestMaterialOptions> =>
    api.get('/stores/material-requests/materials', { params }).then((r) => r.data),
  createMaterialRequest: (data: { taskId: string; materialId: string; qty: number; reason: MaterialRequestReason; notes?: string }): Promise<MaterialRequest> =>
    api.post('/stores/material-requests', data).then((r) => r.data),
  issueMaterialRequest: (id: string, data: { materialId?: string; qty: number; materialLotId?: string | null; note?: string }): Promise<MaterialRequest> =>
    api.post(`/stores/material-requests/${id}/issue`, data).then((r) => r.data),
  rejectMaterialRequest: (id: string, note: string): Promise<MaterialRequest> =>
    api.post(`/stores/material-requests/${id}/reject`, { note }).then((r) => r.data),
  cancelMaterialRequest: (id: string): Promise<MaterialRequest> =>
    api.post(`/stores/material-requests/${id}/cancel`, {}).then((r) => r.data),
  generateLotPieces: (lotId: string) =>
    api.post(`/stores/lots/${lotId}/generate-pieces`).then((r) => r.data),
  getLotPieces: (lotId: string, params?: Record<string, unknown>) =>
    api.get(`/stores/lots/${lotId}/pieces`, { params }).then((r) => r.data),
  getJobCardPieces: (jobCardId: string) =>
    api.get(`/stores/job-cards/${jobCardId}/pieces`).then((r) => r.data),
}

// ─── Production ───────────────────────────────────────────────────────────────

export const productionApi = {
  /** Production lots of a work order (pieces numbered 1…n) */
  getLots: (woId: string): Promise<ProductionLot[]> => api.get(`/production/work-orders/${woId}/lots`).then((r) => r.data),
  createLot: (woId: string, data: { qty: number; materialLotId?: string | null; notes?: string; allowExcess?: boolean }) =>
    api.post(`/production/work-orders/${woId}/lots`, data).then((r) => r.data),
  /** Actual time per operation vs the routing plan */
  getWorkOrderJobCards: (woId: string) => api.get(`/production/work-orders/${woId}/job-cards`).then((r) => r.data),
  getTimeAnalysis: (woId: string): Promise<TimeAnalysis> => api.get(`/production/work-orders/${woId}/time-analysis`).then((r) => r.data),
  getWorkOrders: (params?: Record<string, unknown>) =>
    api.get('/production/work-orders', { params }).then((r) => r.data),
  getStockToPlan: (itemId: string, soId?: string) =>
    api.get('/production/work-orders/stock-to-plan', { params: { itemId, soId: soId || undefined } }).then((r) => r.data),
  /** The bar of a work order whose item starts from bar: needed and issued so far */
  getWorkOrderMaterial: (id: string) => api.get(`/production/work-orders/${id}/material`).then((r) => r.data),
  getWorkOrder: (id: string) =>
    api.get(`/production/work-orders/${id}`).then((r) => r.data),
  createWorkOrder: (data: unknown) =>
    api.post('/production/work-orders', data).then((r) => r.data),
  updateWorkOrder: (id: string, data: unknown) =>
    api.put(`/production/work-orders/${id}`, data).then((r) => r.data),
  /** Creates the operations, 1 lot (whole qty) and 1 task per operation */
  releaseWorkOrder: (id: string): Promise<ReleaseResult> =>
    api.post(`/production/work-orders/${id}/release`).then((r) => r.data),
  cancelWorkOrder: (id: string, reason?: string) =>
    api.post(`/production/work-orders/${id}/cancel`, { reason }).then((r) => r.data),
  holdWorkOrder: (id: string) =>
    api.post(`/production/work-orders/${id}/hold`).then((r) => r.data),
  /** Un-hold: back to RELEASED / IN_PROGRESS */
  resumeWorkOrder: (id: string) =>
    api.post(`/production/work-orders/${id}/resume`).then((r) => r.data),

  // ── Tasks: board, pieces matrix, planning, machine queues, first-off, outsourcing (docs/production-tasks.md) ──
  /**
   * Quality report data: setting approval (first n pieces) or in-process (all) of one setup — a job card, or a routing
   * step before release — or the final inspection of the work order ('final', every drawing dimension)
   */
  getInspectionSheet: (woId: string, setup: { jobCardId?: string | null; routingOperationId?: string | null }, pieces: number | 'all' | 'final') =>
    api.get(`/production/work-orders/${woId}/inspection-sheet`, {
      params: { ...(setup.jobCardId ? { jobCardId: setup.jobCardId } : setup.routingOperationId ? { routingOperationId: setup.routingOperationId } : {}), pieces },
    }).then((r) => r.data),
  /** The setups quality reports are made for: job cards once released, else the item's routing steps */
  getQualitySetups: (woId: string): Promise<{ setupNo: number; jobCardId: string | null; routingOperationId: string | null; label: string; jcNo: string | null; machine: string | null }[]> =>
    api.get(`/production/work-orders/${woId}/quality-setups`).then((r) => r.data),
  getBoard: (woId: string): Promise<WorkOrderBoard> =>
    api.get(`/production/work-orders/${woId}/board`).then((r) => r.data),
  getPiecesMatrix: (woId: string): Promise<PiecesMatrix> =>
    api.get(`/production/work-orders/${woId}/pieces`).then((r) => r.data),
  /** Pieces OK at the last operation → finished goods; qty omitted = all available; expectedMoved = FG total shown (a retry is refused) */
  moveToFinishedGoods: (woId: string, data: { qty?: number; storageLocation?: string; expectedMoved?: number } = {}): Promise<FinishedGoodsResult> =>
    api.post(`/production/work-orders/${woId}/finished-goods`, data).then((r) => r.data),
  /** null clears the machine / operator; omitted leaves it */
  assignTask: (taskId: string, data: { machineId?: string | null; operatorId?: string | null; queueRank?: number }) =>
    api.post(`/production/tasks/${taskId}/assign`, data).then((r) => r.data),
  /** Not-started pieces (or a count — the highest piece numbers) to a new task of the same operation; expectedPieceCount = pieces shown (a retry is refused) */
  splitTask: (taskId: string, data: { pieceIds?: string[]; count?: number; machineId?: string | null; operatorId?: string | null; expectedPieceCount?: number }): Promise<SplitResult> =>
    api.post(`/production/tasks/${taskId}/split`, data).then((r) => r.data),
  /** Plan machines: one operation (job card) onto machines; machineId null = any machine. Counts add up to its pieces not started */
  // ── Changing a released work order's route (this order only; the item's routing stays) ──
  /** Skip operations: their open work is cancelled, pieces go from the operation before to the one after */
  skipOperations: (woId: string, data: { jobCardIds: string[]; reason: string }) =>
    api.post(`/production/work-orders/${woId}/operations/skip`, data).then((r) => r.data),
  /** Every operation after this one is skipped: pieces OK here are the finished pieces */
  finishAfterOperation: (woId: string, data: { jobCardId: string; reason: string }) =>
    api.post(`/production/work-orders/${woId}/operations/finish-after`, data).then((r) => r.data),
  restoreOperation: (woId: string, jobCardId: string) =>
    api.post(`/production/work-orders/${woId}/operations/${jobCardId}/restore`).then((r) => r.data),
  addWoOperation: (woId: string, data: { operationId: string; afterJobCardId: string | null; workType?: 'MACHINE' | 'MANUAL' | 'OUTSIDE'; vendorId?: string | null }) =>
    api.post(`/production/work-orders/${woId}/operations`, data).then((r) => r.data),
  holdOperation: (woId: string, jobCardId: string, reason?: string) =>
    api.post(`/production/work-orders/${woId}/operations/${jobCardId}/hold`, { reason }).then((r) => r.data),
  releaseOperation: (woId: string, jobCardId: string) =>
    api.post(`/production/work-orders/${woId}/operations/${jobCardId}/release-hold`).then((r) => r.data),
  planMachines: (jobCardId: string, data: { parts: { machineId: string | null; count: number }[]; expectedPieceCount?: number }) =>
    api.post(`/production/job-cards/${jobCardId}/plan-machines`, data).then((r) => r.data),
  /** A task onto one or more machines at once; the counts must add up to its pieces not started */
  distributeTask: (taskId: string, data: { parts: { machineId: string; count: number }[]; expectedPieceCount?: number }) =>
    api.post(`/production/tasks/${taskId}/distribute`, data).then((r) => r.data),
  moveTaskPieces: (taskId: string, data: { pieceIds: string[]; toTaskId: string }) =>
    api.post(`/production/tasks/${taskId}/move-pieces`, data).then((r) => r.data),
  /** All not-started pieces of `fromTaskId` into this task */
  mergeTasks: (taskId: string, fromTaskId: string) =>
    api.post(`/production/tasks/${taskId}/merge`, { fromTaskId }).then((r) => r.data),
  getMachineQueues: (machineType?: string): Promise<MachineQueues> =>
    api.get('/production/machine-queues', { params: machineType ? { machineType } : undefined }).then((r) => r.data),
  /** The listed tasks first, in this order */
  reorderMachineQueue: (machineId: string, taskIds: string[]) =>
    api.post('/production/machine-queues/reorder', { machineId, taskIds }).then((r) => r.data),
  getFirstOffRequests: (): Promise<FirstOffRequest[]> =>
    api.get('/production/first-off-requests').then((r) => r.data),
  /** QC; a note is required to reject */
  decideFirstOff: (taskId: string, data: { approved: boolean; note?: string }) =>
    api.post(`/production/tasks/${taskId}/first-off/decide`, data).then((r) => r.data),
  overrideFirstOff: (taskId: string, reason: string) =>
    api.post(`/production/tasks/${taskId}/first-off/override`, { reason }).then((r) => r.data),
  /** Outsourced step: pieceIds omitted = all ready pieces */
  sendTaskToVendor: (taskId: string, data: { pieceIds?: string[]; vendorId?: string | null; challanNo?: string; expectedReturn?: string | null; vehicleNo?: string }) =>
    api.post(`/production/tasks/${taskId}/send`, data).then((r) => r.data),

  // Job work: challans of outsourced steps, ITC-04
  getJobWorkChallans: (params?: Record<string, unknown>) =>
    api.get('/production/job-work/challans', { params }).then((r) => r.data),
  getJobWorkChallan: (id: string) =>
    api.get(`/production/job-work/challans/${id}`).then((r) => r.data),
  updateJobWorkChallan: (id: string, data: unknown) =>
    api.put(`/production/job-work/challans/${id}`, data).then((r) => r.data),
  addJobWorkChallan: (data: unknown) =>
    api.post('/production/job-work/challans', data).then((r) => r.data),
  receiveJobWorkChallan: (id: string, data: unknown) =>
    api.post(`/production/job-work/challans/${id}/receive`, data).then((r) => r.data),
  getItc04: (from: string, to: string) =>
    api.get('/production/job-work/itc04', { params: { from, to } }).then((r) => r.data),
  receiveTaskFromVendor: (taskId: string, data: { okPieceIds: string[]; rejectedPieceIds: string[]; reason?: string }) =>
    api.post(`/production/tasks/${taskId}/receive`, data).then((r) => r.data),

  getJobCards: (params?: Record<string, unknown>) =>
    api.get('/production/job-cards', { params }).then((r) => r.data),
  getJobCard: (id: string) =>
    api.get(`/production/job-cards/${id}`).then((r) => r.data),
  updateJobCard: (id: string, data: unknown) =>
    api.put(`/production/job-cards/${id}`, data).then((r) => r.data),
  assignJobCard: (id: string, data: unknown) =>
    api.post(`/production/job-cards/${id}/assign`, data).then((r) => r.data),

  getSchedule: (params?: Record<string, unknown>) =>
    api.get('/production/scheduling', { params }).then((r) => r.data),
  getCapacity: (params?: Record<string, unknown>) =>
    api.get('/production/capacity', { params }).then((r) => r.data),

  getLiveBoard: (): Promise<import('@/types/production').MachineLiveSnapshot[]> =>
    api.get('/production/live').then((r) => r.data),
}

// ─── Shopfloor ────────────────────────────────────────────────────────────────

export const shopfloorApi = {
  scan: (qrCode: string) =>
    api.post('/shopfloor/scan', { qrCode }).then((r) => r.data),
  getAvailableJobs: () =>
    api.get('/shopfloor/available-jobs').then((r) => r.data),
  getMyJobs: () =>
    api.get('/shopfloor/my-jobs').then((r) => r.data),
  getMyHistory: () =>
    api.get('/shopfloor/my-history').then((r) => r.data),
  getMySummary: () =>
    api.get('/shopfloor/my-summary').then((r) => r.data),
  getJobCardStatus: (jobCardId: string) =>
    api.get(`/shopfloor/job-cards/${jobCardId}/status`).then((r) => r.data),
  startJob: (jobCardId: string, data?: unknown) =>
    api.post(`/shopfloor/${jobCardId}/start`, data ?? {}).then((r) => r.data),
  pauseJob: (jobCardId: string, data: unknown) =>
    api.post(`/shopfloor/${jobCardId}/pause`, data).then((r) => r.data),
  resumeJob: (jobCardId: string, data?: unknown) =>
    api.post(`/shopfloor/${jobCardId}/resume`, data ?? {}).then((r) => r.data),
  completeJob: (jobCardId: string, data?: unknown) =>
    api.post(`/shopfloor/${jobCardId}/complete`, data ?? {}).then((r) => r.data),
  reopenJob: (jobCardId: string, data?: unknown) =>
    api.post(`/shopfloor/${jobCardId}/reopen`, data ?? {}).then((r) => r.data),
  logPieces: (jobCardId: string, data: unknown) =>
    api.post(`/shopfloor/${jobCardId}/log-pieces`, data).then((r) => r.data),
  // ── Lots, pieces and activity timers (one timer per job card; starting one ends the previous) ──
  getJobPieces: (jobCardId: string): Promise<JobPieces> =>
    api.get(`/shopfloor/job-cards/${jobCardId}/pieces`).then((r) => r.data),
  getJobTimeline: (jobCardId: string): Promise<JobTimeline> =>
    api.get(`/shopfloor/job-cards/${jobCardId}/timeline`).then((r) => r.data),
  startActivity: (jobCardId: string, data: { activity: ActivityType; pieceId?: string | null; notes?: string }) =>
    api.post(`/shopfloor/job-cards/${jobCardId}/activity`, data).then((r) => r.data),
  stopActivity: (jobCardId: string) =>
    api.post(`/shopfloor/job-cards/${jobCardId}/activity/stop`, {}).then((r) => r.data),
  completePiece: (jobCardId: string, pieceId: string, data: { result: 'OK' | 'REJECTED' | 'REWORK'; rejectReason?: string | null; notes?: string }) =>
    api.post(`/shopfloor/job-cards/${jobCardId}/pieces/${pieceId}/complete`, data).then((r) => r.data),
  // ── Tasks (docs/production-tasks.md). operatorId: supervisors acting on behalf; operators are themselves ──
  /** On a tablet, the machine it is signed in at comes first with its whole queue */
  getMyQueue: (operatorId?: string): Promise<MyQueue> => {
    const machineId = (() => { try { return sessionStorage.getItem('tablet-machine-id') || undefined } catch { return undefined } })()
    return api.get('/shopfloor/my-queue', { params: { ...(operatorId ? { operatorId } : {}), ...(machineId ? { machineId } : {}) } }).then((r) => r.data)
  },
  getTask: (taskId: string): Promise<TaskDetail> =>
    api.get(`/shopfloor/tasks/${taskId}`).then((r) => r.data),
  takeTask: (taskId: string, data: { machineId?: string | null; operatorId?: string } = {}) =>
    api.post(`/shopfloor/tasks/${taskId}/take`, data).then((r) => r.data),
  startTask: (taskId: string, data: { machineId?: string | null; operatorId?: string } = {}) =>
    api.post(`/shopfloor/tasks/${taskId}/start`, data).then((r) => r.data),
  // Operator actions go through the tablet's outbox (lib/outbox): saved on the device, sent in order, kept while offline
  pauseTask: (taskId: string, data: { reason: DowntimeReason; notes?: string; operatorId?: string }) =>
    sendOperatorAction<unknown>(`/shopfloor/tasks/${taskId}/pause`, data, { label: 'Pause', taskId }),
  resumeTask: (taskId: string, data: { operatorId?: string } = {}) =>
    sendOperatorAction<unknown>(`/shopfloor/tasks/${taskId}/resume`, data, { label: 'Resume', taskId }),
  // ── Shift floor: breaks, handover, urgent stop, P1 pre-empt (api: shiftFloor.controller.ts) ──
  getCurrentBreak: (operatorId?: string): Promise<OperatorBreak | null> =>
    api.get('/shopfloor/breaks/current', { params: operatorId ? { operatorId } : undefined }).then((r) => r.data),
  startBreak: (data: StartBreakInput) => api.post('/shopfloor/breaks/start', data).then((r) => r.data),
  endBreak: (data: { operatorId?: string; endedAt?: string } = {}) => api.post('/shopfloor/breaks/end', data).then((r) => r.data),
  handover: (data: HandoverInput) => api.post('/shopfloor/handover', data).then((r) => r.data),
  /** Pause / stop reasons for the operator's popup (Admin → Settings) */
  getStopReasons: (): Promise<StopReason[]> => api.get('/shopfloor/stop-reasons').then((r) => r.data),
  /** The work timer buttons of the job screen (Admin → Settings → Work timers) */
  getWorkTimers: (): Promise<WorkTimer[]> => api.get('/shopfloor/work-timers').then((r) => r.data),
  urgentStop: (taskId: string, data: { reason: string; piece: 'KEEP' | 'REWORK'; operatorId?: string }) =>
    api.post(`/shopfloor/tasks/${taskId}/urgent-stop`, data).then((r) => r.data),
  preemptTask: (runningTaskId: string, data: { p1TaskId: string; notes?: string }) =>
    api.post(`/shopfloor/tasks/${runningTaskId}/preempt`, data).then((r) => r.data),
  /** completed = false: pieces still to do (remainingPieces) — split them or keep the task open; splitRemaining moves them to a new task */
  completeTask: (taskId: string, data: { splitRemaining?: boolean; operatorId?: string } = {}): Promise<CompleteTaskResult> =>
    api.post(`/shopfloor/tasks/${taskId}/complete`, data).then((r) => r.data),
  /** Measuring on the tablet: this setup's dimensions with limits, readings so far, which pieces are setting pieces */
  getMeasureSheet: (taskId: string): Promise<MeasureSheet> =>
    api.get(`/shopfloor/tasks/${taskId}/measure-sheet`).then((r) => r.data),
  /** expectedMeasuredAt: the piece's last save the screen showed — someone else saving in between is refused (409) */
  saveTaskMeasurements: (taskId: string, pieceId: string, rows: { dimensionId: string; measured?: number | null; measuredText?: string | null }[], expectedMeasuredAt?: string | null): Promise<{ result: 'OK' | 'NG'; outOfLimits: string[]; setting: boolean }> =>
    api.post(`/shopfloor/tasks/${taskId}/pieces/${pieceId}/measurements`, { rows, expectedMeasuredAt: expectedMeasuredAt ?? null }).then((r) => r.data),
  /** Setter / programmer passes the setup himself (setting pieces measured, all in limits) */
  selfApproveSetup: (taskId: string, pieceId?: string | null) =>
    api.post(`/shopfloor/tasks/${taskId}/first-off/self-approve`, { pieceId: pieceId ?? null }).then((r) => r.data),
  startTaskPieces: (taskId: string, pieceIds: string[], operatorId?: string) =>
    sendOperatorAction<{ started: number; skipped: number }>(`/shopfloor/tasks/${taskId}/pieces/start`, { pieceIds, operatorId }, { label: 'Start pieces', taskId }),
  /** Bulk result; reason required for REJECTED; OK needs the first-off cleared */
  /** startFirst: pieces not started yet are started and recorded in the same request */
  completeTaskPieces: (taskId: string, data: { pieceIds: string[]; result: PieceResult; reason?: string | null; notes?: string; operatorId?: string; startFirst?: boolean }): Promise<PieceResultResponse | Queued> =>
    sendOperatorAction<PieceResultResponse>(`/shopfloor/tasks/${taskId}/pieces/complete`, { ...data, clientAt: new Date(serverNow()).toISOString() }, { label: `${data.pieceIds.length} piece${data.pieceIds.length === 1 ? '' : 's'} ${data.result}`, taskId }),
  /** The first N pieces (trial batch) are made: send them for setting approval */
  sendTrial: (taskId: string, operatorId?: string): Promise<{ id: string; taskNo: string; settingApprovalId: string; approvalNo: string; qty: number }> =>
    api.post(`/shopfloor/tasks/${taskId}/trial/send`, { operatorId }).then((r) => r.data),
  requestFirstOff: (taskId: string, pieceId: string, operatorId?: string) =>
    api.post(`/shopfloor/tasks/${taskId}/first-off/request`, { pieceId, operatorId }).then((r) => r.data),
  /** clientAt: the tap on the server clock (lib/serverClock); the answer has the task's new timeline */
  startTaskActivity: (taskId: string, data: TimerTap & { activity: ActivityType; label?: string | null; pieceId?: string | null; notes?: string; operatorId?: string }): Promise<TimerAnswer | Queued> =>
    sendOperatorAction<TimerAnswer>(`/shopfloor/tasks/${taskId}/activity`, { clientAt: new Date(serverNow()).toISOString(), ...data }, { label: `Timer: ${data.label ?? data.activity}`, taskId }),
  stopTaskActivity: (taskId: string, data: TimerTap & { operatorId?: string } = {}): Promise<TimerAnswer | Queued> =>
    sendOperatorAction<TimerAnswer>(`/shopfloor/tasks/${taskId}/activity/stop`, { clientAt: new Date(serverNow()).toISOString(), ...data }, { label: 'Timer stop', taskId }),
  getDailyProductionReport: (params?: Record<string, unknown>) =>
    api.get('/shopfloor/reports/daily-production', { params }).then((r) => r.data),
  getDowntimeReport: (params?: Record<string, unknown>) =>
    api.get('/shopfloor/reports/downtime', { params }).then((r) => r.data),
}

// ─── Quality ──────────────────────────────────────────────────────────────────

export const qualityApi = {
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
  getToolingLedger: (kind: string, id: string) => api.get(`/toolroom/stock/${kind}/${id}/ledger`).then((r) => r.data),
  receiveTooling: (kind: string, id: string, data: unknown) => api.post(`/toolroom/stock/${kind}/${id}/receive`, data).then((r) => r.data),
  issueTooling: (kind: string, id: string, data: unknown) => api.post(`/toolroom/stock/${kind}/${id}/issue`, data).then((r) => r.data),
  countTooling: (kind: string, id: string, data: unknown) => api.post(`/toolroom/stock/${kind}/${id}/count`, data).then((r) => r.data),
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

// ─── Dispatch ─────────────────────────────────────────────────────────────────

export const dispatchApi = {
  // Finished Goods
  getFinishedGoods: (params?: Record<string, unknown>) =>
    api.get('/dispatch/finished-goods', { params }).then((r) => r.data),
  getFinishedGood: (id: string) =>
    api.get(`/dispatch/finished-goods/${id}`).then((r) => r.data),
  holdFinishedGood: (id: string, reason: string) =>
    api.post(`/dispatch/finished-goods/${id}/hold`, { reason }).then((r) => r.data),
  releaseFinishedGood: (id: string) =>
    api.post(`/dispatch/finished-goods/${id}/release`).then((r) => r.data),

  // Dispatch Notes
  getDispatchNotes: (params?: Record<string, unknown>) =>
    api.get('/dispatch/notes', { params }).then((r) => r.data),
  getDispatchNote: (id: string) =>
    api.get(`/dispatch/notes/${id}`).then((r) => r.data),
  createDispatchNote: (data: unknown) =>
    api.post('/dispatch/notes', data).then((r) => r.data),
  updateDispatchNote: (id: string, data: unknown) =>
    api.put(`/dispatch/notes/${id}`, data).then((r) => r.data),
  markDispatched: (id: string) =>
    api.post(`/dispatch/notes/${id}/dispatch`).then((r) => r.data),
  markDelivered: (id: string) =>
    api.post(`/dispatch/notes/${id}/deliver`).then((r) => r.data),

  // Invoices
  getInvoices: (params?: Record<string, unknown>) =>
    api.get('/dispatch/invoices', { params }).then((r) => r.data),
  getInvoice: (id: string) =>
    api.get(`/dispatch/invoices/${id}`).then((r) => r.data),
  createInvoice: (data: unknown) =>
    api.post('/dispatch/invoices', data).then((r) => r.data),
  updateInvoice: (id: string, data: unknown) =>
    api.put(`/dispatch/invoices/${id}`, data).then((r) => r.data),
  sendInvoice: (id: string) =>
    api.post(`/dispatch/invoices/${id}/send`).then((r) => r.data),
  cancelInvoice: (id: string, reason: string) =>
    api.post(`/dispatch/invoices/${id}/cancel`, { reason }).then((r) => r.data),
  recordPayment: (data: unknown) =>
    api.post('/dispatch/invoices/payments', data).then((r) => r.data),

  // Credit notes (to customers, against an invoice)
  getCreditNotes: (params?: Record<string, unknown>) =>
    api.get('/dispatch/credit-notes', { params }).then((r) => r.data),
  getCreditNote: (id: string) =>
    api.get(`/dispatch/credit-notes/${id}`).then((r) => r.data),
  getCreditableLines: (invoiceId: string) =>
    api.get('/dispatch/credit-notes/invoice-lines', { params: { invoiceId } }).then((r) => r.data),
  createCreditNote: (data: unknown) =>
    api.post('/dispatch/credit-notes', data).then((r) => r.data),
  issueCreditNote: (id: string) =>
    api.post(`/dispatch/credit-notes/${id}/issue`, {}).then((r) => r.data),
  cancelCreditNote: (id: string, reason?: string) =>
    api.post(`/dispatch/credit-notes/${id}/cancel`, { reason: reason || null }).then((r) => r.data),

  // Customer returns (goods sent back against a dispatch note)
  getCustomerReturns: (params?: Record<string, unknown>) =>
    api.get('/dispatch/customer-returns', { params }).then((r) => r.data),
  getCustomerReturn: (id: string) =>
    api.get(`/dispatch/customer-returns/${id}`).then((r) => r.data),
  getReturnableLines: (dnId: string) =>
    api.get('/dispatch/customer-returns/dispatch-lines', { params: { dnId } }).then((r) => r.data),
  createCustomerReturn: (data: unknown) =>
    api.post('/dispatch/customer-returns', data).then((r) => r.data),
  decideCustomerReturn: (id: string, lines: { id: string; okQty: number; reworkQty: number; scrapQty: number; replaceQty: number }[]) =>
    api.post(`/dispatch/customer-returns/${id}/decide`, { lines }).then((r) => r.data),

  // E-invoice / e-way bill: government JSON out, the portal's answer back in
  getEinvoiceJson: (kind: 'invoices' | 'credit-notes', id: string) =>
    api.get(`/dispatch/${kind}/${id}/einvoice`).then((r) => r.data),
  getEwayBillJson: (id: string) =>
    api.get(`/dispatch/invoices/${id}/eway-bill`).then((r) => r.data),
  saveIrn: (kind: 'invoices' | 'credit-notes', id: string, data: { response?: string; irn?: string; ackNo?: string; ackDate?: string }) =>
    api.post(`/dispatch/${kind}/${id}/irn`, data).then((r) => r.data),
  markIrnCancelled: (id: string, reason?: string) =>
    api.post(`/dispatch/invoices/${id}/irn/cancel`, { reason: reason || null }).then((r) => r.data),
}

// ─── Finance ──────────────────────────────────────────────────────────────────

export const financeApi = {
  /** Tally import file (XML) for a period; the server remembers the ledger names */
  exportTally: (data: unknown) =>
    api.post('/finance/export/tally', data, { responseType: 'blob' }).then((r) => ({ blob: r.data as Blob, vouchers: Number(r.headers['x-voucher-count'] ?? 0) })),
  getTallyLedgers: () =>
    api.get('/finance/export/tally/ledgers').then((r) => r.data),
  getReceivables: (params?: Record<string, unknown>) =>
    api.get('/finance/ar', { params }).then((r) => r.data),
  getARSummary: () =>
    api.get('/finance/ar/summary').then((r) => r.data),
  getARAgeing: () =>
    api.get('/finance/ar/ageing').then((r) => r.data),
  recordPayment: (data: unknown) =>
    api.post('/finance/ar/payments', data).then((r) => r.data),
  getCostAnalysis: (params?: Record<string, unknown>) =>
    api.get('/finance/cost-analysis', { params }).then((r) => r.data),
  getCostReport: (params?: Record<string, unknown>) =>
    api.get('/finance/cost-analysis/report', { params }).then((r) => r.data),
  exportReport: (type: string, params?: Record<string, unknown>) =>
    api.get(`/finance/export/${type}`, { params, responseType: 'blob' }).then((r) => r.data),
  // Shop costs (salaries, rent, power…) → overhead per day / hour / minute / machine hour
  getShopCosts: () => api.get('/finance/shop-costs').then((r) => r.data),
  getShopOverhead: () => api.get('/finance/shop-costs/summary').then((r) => r.data),
  createShopCost: (data: unknown) => api.post('/finance/shop-costs', data).then((r) => r.data),
  updateShopCost: (id: string, data: unknown) => api.put(`/finance/shop-costs/${id}`, data).then((r) => r.data),
  deleteShopCost: (id: string) => api.delete(`/finance/shop-costs/${id}`).then((r) => r.data),
  updateShopCalendar: (data: unknown) => api.put('/finance/shop-costs/calendar', data).then((r) => r.data),
}

// ─── HR ───────────────────────────────────────────────────────────────────────

export const hrApi = {
  // Employees + logins (username = employee ID; HR sets the initial password, changed at first login)
  /** Roles for the Add Employee dropdown (static for now) */
  getRoles: () => api.get('/hr/roles').then((r) => r.data),
  getEmployees: (params?: Record<string, unknown>) =>
    api.get('/hr/employees', { params }).then((r) => r.data),
  getEmployee: (id: string) =>
    api.get(`/hr/employees/${id}`).then((r) => r.data),
  createEmployee: (data: unknown) =>
    api.post('/hr/employees', data).then((r) => r.data),
  updateEmployee: (id: string, data: unknown) =>
    api.put(`/hr/employees/${id}`, data).then((r) => r.data),
  deactivateEmployee: (id: string) =>
    api.post(`/hr/employees/${id}/deactivate`).then((r) => r.data),
  /** Login for an employee added before logins were issued (username = their code) */
  createEmployeeLogin: (id: string, data: { role: string; password?: string; tabletPin?: string }) =>
    api.post(`/hr/employees/${id}/login`, data).then((r) => r.data),
  /** Forgot password: new initial password, changed at next login */
  setEmployeeTabletPin: (id: string, pin: string | null) =>
    api.post(`/hr/employees/${id}/tablet-pin`, { pin }).then((r) => r.data),
  setEmployeePassword: (id: string, password: string) =>
    api.post(`/hr/employees/${id}/set-password`, { password }).then((r) => r.data),
  getEmployeeCertifications: (id: string) =>
    api.get(`/hr/employees/${id}/certifications`).then((r) => r.data),
  addCertification: (id: string, data: unknown) =>
    api.post(`/hr/employees/${id}/certifications`, data).then((r) => r.data),
  deleteCertification: (employeeId: string, certId: string) =>
    api.delete(`/hr/employees/${employeeId}/certifications/${certId}`).then((r) => r.data),
  getEmployeeProductivity: (id: string) =>
    api.get(`/hr/employees/${id}/productivity`).then((r) => r.data),

  getProductivity: (params?: Record<string, unknown>) =>
    api.get('/hr/productivity', { params }).then((r) => r.data),

  getIncentives: (params?: Record<string, unknown>) =>
    api.get('/hr/incentives', { params }).then((r) => r.data),
  calculateIncentives: (data: unknown) =>
    api.post('/hr/incentives/calculate', data).then((r) => r.data),
  approveIncentive: (id: string) =>
    api.post(`/hr/incentives/${id}/approve`).then((r) => r.data),
  payIncentive: (id: string) =>
    api.post(`/hr/incentives/${id}/pay`).then((r) => r.data),

  getTrainingRecords: (params?: Record<string, unknown>) =>
    api.get('/hr/training', { params }).then((r) => r.data),
  getTrainingRecord: (id: string) =>
    api.get(`/hr/training/${id}`).then((r) => r.data),
  createTrainingRecord: (data: unknown) =>
    api.post('/hr/training', data).then((r) => r.data),
  updateTrainingRecord: (id: string, data: unknown) =>
    api.put(`/hr/training/${id}`, data).then((r) => r.data),
  deleteTrainingRecord: (id: string) =>
    api.delete(`/hr/training/${id}`).then((r) => r.data),
  getExpiringTraining: () =>
    api.get('/hr/training/expiring').then((r) => r.data),

  /** Attendance register of one plant day (marks + first / last tablet activity) */
  getAttendanceDay: (date: string) =>
    api.get('/hr/attendance', { params: { date } }).then((r) => r.data),
  /** Saves the changed rows of one day; status null removes a mark */
  saveAttendance: (data: { date: string; entries: AttendanceEntryInput[] }) =>
    api.put('/hr/attendance', data).then((r) => r.data),
  getAttendanceSummary: (month: number, year: number) =>
    api.get('/hr/attendance/summary', { params: { month, year } }).then((r) => r.data),
  // Salary (pay data: hr.pii)
  getPaySettings: () => api.get('/hr/salary/pay').then((r) => r.data),
  savePay: (employeeId: string, data: unknown) => api.put(`/hr/salary/pay/${employeeId}`, data).then((r) => r.data),
  getSalaryRuns: () => api.get('/hr/salary/runs').then((r) => r.data),
  getSalaryRun: (id: string) => api.get(`/hr/salary/runs/${id}`).then((r) => r.data),
  calculateSalary: (month: number, year: number) => api.post('/hr/salary/runs', { month, year }).then((r) => r.data),
  updateSalaryLine: (runId: string, lineId: string, data: unknown) => api.put(`/hr/salary/runs/${runId}/lines/${lineId}`, data).then((r) => r.data),
  finalizeSalary: (runId: string) => api.post(`/hr/salary/runs/${runId}/finalize`, {}).then((r) => r.data),
  /** Attendance-machine export: preview (commit false) or save (commit true) */
  importAttendance: (file: File, opts: { commit: boolean; overwrite: boolean }) => {
    const form = new FormData()
    form.append('file', file)
    return api.post('/hr/attendance/import', form, { params: { commit: opts.commit, overwrite: opts.overwrite } }).then((r) => r.data)
  },
}

export type AttendanceStatus = 'PRESENT' | 'HALF_DAY' | 'ABSENT' | 'LEAVE' | 'WEEK_OFF' | 'HOLIDAY'
export interface AttendanceEntryInput {
  employeeId: string
  status: AttendanceStatus | null
  inTime?: string | null
  outTime?: string | null
  overtimeMin?: number
  notes?: string | null
  source?: 'MANUAL' | 'TABLET'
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

// ─── Dashboard ────────────────────────────────────────────────────────────────

export const dashboardApi = {
  getManagement: () =>
    api.get('/dashboard/management').then((r) => r.data),
  getOwner: () =>
    api.get('/dashboard/owner').then((r) => r.data),
  getShopFloor: () =>
    api.get('/dashboard/shopfloor').then((r) => r.data),
  getOEE: (machineId?: string, params?: Record<string, unknown>) =>
    api.get('/dashboard/oee', { params: { machineId, ...params } }).then((r) => r.data),
  getDeliveryRisk: () =>
    api.get('/dashboard/delivery-risk').then((r) => r.data),
  getOrderPipeline: (params?: Record<string, unknown>) =>
    api.get('/dashboard/order-pipeline', { params }).then((r) => r.data),
  getMachineStatus: () =>
    api.get('/dashboard/machine-status').then((r) => r.data),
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

// ─── Reports ──────────────────────────────────────────────────────────────────

export const reportsApi = {
  /** OEE per machine per day */
  getOEE: (params?: Record<string, unknown>) =>
    api.get('/reports/oee', { params }).then((r) => r.data),
  /** The entries behind a report number: who logged what, when, where — and the downtime */
  getDetail: (params: Record<string, unknown>) =>
    api.get('/reports/detail', { params }).then((r) => r.data),
  /** One operator, one shift: where the time went, jobs, pieces, breaks, handovers */
  operatorShift: (params: { operatorId: string; date: string; shiftId: string }) =>
    api.get('/reports/operator-shift', { params }).then((r) => r.data as import('@/types/shiftReports').OperatorShiftReport),
  /** One machine, one shift, hour by hour */
  machineHourly: (params: { machineId: string; date: string; shiftId: string }) =>
    api.get('/reports/machine-hourly', { params }).then((r) => r.data as import('@/types/shiftReports').MachineHourlyReport),
  /** The same report as an Excel file */
  /** The signed-in operator's own shift report (shop-floor screen) */
  myShift: (params: { date: string; shiftId: string }) =>
    api.get('/reports/my-shift', { params }).then((r) => r.data as import('@/types/shiftReports').OperatorShiftReport),
  shiftReportExcel: (kind: 'operator-shift' | 'machine-hourly' | 'my-shift', params: Record<string, string>) =>
    api.get(`/reports/${kind}`, { params: { ...params, format: 'xlsx' }, responseType: 'blob' }).then((r) => r.data as Blob),
}

// ─── Portal (Customer-facing) ─────────────────────────────────────────────────

export const portalApi = {
  login: (customerCode: string, accessToken: string) =>
    api.post('/portal/auth', { customerCode, accessToken }).then((r) => r.data),
  getOrders: () =>
    api.get('/portal/orders').then((r) => r.data),
  getOrder: (id: string) =>
    api.get(`/portal/orders/${id}`).then((r) => r.data),
  getInvoices: () =>
    api.get('/portal/invoices').then((r) => r.data),
  raiseComplaint: (data: unknown) =>
    api.post('/portal/complaints', data).then((r) => r.data),
}

// ─── Admin / SaaS Management ──────────────────────────────────────────────────

export const adminApi = {
  // Company rules (numbering, salary, attendance, invoicing)
  getCompanyRules: () => api.get('/admin/company-rules').then((r) => r.data),
  saveCompanyRules: (group: string, value: unknown) => api.put(`/admin/company-rules/${group}`, value).then((r) => r.data),
  resetCompanyRules: (group: string) => api.delete(`/admin/company-rules/${group}`).then((r) => r.data),
  // WhatsApp alerts (module "whatsapp")
  getWhatsApp: () => api.get('/admin/whatsapp').then((r) => r.data),
  saveWhatsApp: (data: unknown) => api.put('/admin/whatsapp', data).then((r) => r.data),
  testWhatsApp: (phone: string) => api.post('/admin/whatsapp/test', { phone }).then((r) => r.data),
  getWhatsAppMessages: () => api.get('/admin/whatsapp/messages').then((r) => r.data),
  getUsers: (params?: Record<string, unknown>) =>
    api.get('/admin/users', { params }).then((r) => r.data),
  getUser: (id: string) =>
    api.get(`/admin/users/${id}`).then((r) => r.data),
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
