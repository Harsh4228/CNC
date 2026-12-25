// The API client: axios instance, sign-in renewal, retries, validation messages and AI job polling.
// Screens import from '@/lib/api'.
import { LIVE_CLIENT_ID } from '@/lib/liveClientId'
import { noteOwnWrite } from '@/lib/ownChanges'
import axios, { type AxiosError, type InternalAxiosRequestConfig } from 'axios'
import axiosRetry from 'axios-retry'
import { useAuthStore } from '@/stores/auth.store'
import { getAccessToken, renewSession, signOut, setOffline, isBusyError, SessionEndedError } from '@/lib/session'
import { noteServerTime } from '@/lib/serverClock'
import { getCompanyCode } from '@/lib/company'
import { plainErrorText } from '@/lib/errors'
/** Two-step sign-in (authenticator app) */
export interface MfaChallenge { mfaRequired: true; mfaToken: string }
export interface MfaStatus { enabled: boolean; enabledAt: string | null; recoveryCodesLeft: number }
export interface MfaEnrolment { uri: string; qr: string; secret: string }
export const isMfaChallenge = (r: unknown): r is MfaChallenge => !!(r as MfaChallenge)?.mfaRequired

/**
 * Deleting sensitive master data: the user's own password, checked by the server (X-Confirm-Password, URI-encoded
 * because headers are Latin-1 only). Never retried.
 */
export const confirmWith = (password: string) => ({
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

/**
 * Endpoints that work without an access token. Anchored at the start: a company route that only ENDS like one
 * (e.g. /chat-quotes/link/health) still gets the token.
 */
export const PUBLIC_PATH = /^\/?(auth\/(login|login\/mfa|refresh|logout|forgot-password|reset-password)|portal\/auth|health)\/?$/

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
  // Changes carry this tab's id: the live "data changed" echo of its own change is skipped (lib/live.ts)
  if (config.method && config.method.toLowerCase() !== 'get') config.headers['X-Live-Client'] = LIVE_CLIENT_ID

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
    // This tab changed something: the screens read it again (safety net for pages that do not refresh themselves)
    noteOwnWrite(response.config.method, response.config.url, response.status)
    // Unwrap `{ success, data }` envelope
    if (response.data && typeof response.data === 'object' && 'data' in response.data) {
      return { ...response, data: response.data.data }
    }
    return response
  },
  async (error: AxiosError<{ message?: string; code?: string }>) => {
    if (error instanceof SessionEndedError) return Promise.reject(error)
    explainValidation(error.response?.status, error.response?.data)
    // Screens that show error.message get the server's words, or plain words for the browser's own texts
    // ("Network Error", "Request failed with status code 500") — lib/errors.ts
    error.message = error.response?.data?.message || plainErrorText(error.message)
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

export const NO_RETRY = { 'axios-retry': { retries: 0 } }
export const AI_UPLOAD = { ...NO_RETRY, headers: { 'Content-Type': 'multipart/form-data' }, timeout: 120_000 }

export type AiJobStart = { jobId: string; kind: string; status: string }
/** What a 3D model measures (apps/api services/model3d): STEP, IGES, Parasolid / NX / SolidWorks / Solid Edge, STL, OBJ */
export interface ModelGeometry {
  format: 'STEP' | 'STL' | 'IGES' | 'PARASOLID' | 'OBJ'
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
  /** Where the job is asked about (a module that works without Engineering has its own address) */
  jobsUrl = '/engineering/ai-jobs',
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
      state = await api.get(`${jobsUrl}/${jobId}`).then((r) => r.data as AiJobState)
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
export const uploadPhoto = (url: string, file: File) => {
  const form = new FormData()
  form.append('file', file)
  return api.post(url, form, { headers: { 'Content-Type': 'multipart/form-data' }, timeout: 60_000 }).then((r) => r.data)
}
