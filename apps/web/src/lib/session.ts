// Browser side of the login session (API: modules/auth/session.service.ts).
//
//  - The refresh token is an HttpOnly cookie the page never sees. The access token (15 min) lives in memory only.
//  - Renewal happens BEFORE the token expires (≈1 min ahead) while someone uses the app, and on demand when a
//    request needs a token. One renewal at a time across all tabs (Web Locks); the result is shared with the
//    other tabs (BroadcastChannel), so tabs never race each other.
//  - Every failure has one clear outcome:
//      server unreachable          → still signed in, "reconnecting" banner, requests retry later
//      session timed out           → sign-in dialog over the current page: unsaved work stays, requests resume
//                                    (shared devices sign out instead — the next person must not see it)
//      session ended on purpose    → signed out in every tab, with the reason on the login page
//  - Shared shop-floor devices sign out after their idle time without use (warning a minute before).
import axios, { type AxiosError } from 'axios'
import { useAuthStore, type SessionInfo } from '@/stores/auth.store'
import { queryClient } from '@/lib/queryClient'
import { lastActivity, markActivity, startActivityTracking } from '@/lib/activity'
import type { User } from '@/types'

const API_URL = import.meta.env.VITE_API_URL || '/api/v1'
/** Separate client for auth calls: no interceptors (they would recurse), cookie included */
const authHttp = axios.create({ baseURL: API_URL, withCredentials: true, timeout: 20_000 })

/** Renew this long before the access token expires */
const RENEW_AHEAD_MS = 60_000
/** A token with less life left than this is renewed before a request uses it */
const MIN_VALIDITY_MS = 20_000
/** Shared device: warning shown this long before the idle sign-out */
const IDLE_WARNING_MS = 60_000
const PORTAL_TOKEN_KEY = 'portal-token'
const PORTAL_CUSTOMER_KEY = 'portal-customer'

export type SignOutReason = 'logout' | 'expired' | 'revoked' | 'idle' | 'company'

/** Thrown to a request when there is no session to send it with (the user is being signed out). */
export class SessionEndedError extends Error {
  constructor() { super('You are signed out') }
}

/** Server response of login / refresh */
export interface SessionResponse {
  accessToken: string
  accessExpiresAt: string
  accessExpiresIn: number
  session: { id: string; sharedDevice: boolean; idleTimeoutSec: number; expiresAt: string }
  user: User
}

const store = () => useAuthStore.getState()

// ── Applying a session ───────────────────────────────────────────────────────

/**
 * Server times → this browser's clock. The server says how many seconds the token has left; the difference to
 * its absolute expiry is the clock offset, applied to the session end as well.
 */
const toLocal = (r: Pick<SessionResponse, 'accessExpiresAt' | 'accessExpiresIn' | 'session'>) => {
  const accessExpiresAt = Date.now() + r.accessExpiresIn * 1000
  const offset = Date.parse(r.accessExpiresAt) - accessExpiresAt
  const session: SessionInfo = {
    id: r.session.id,
    sharedDevice: r.session.sharedDevice,
    idleTimeoutSec: r.session.idleTimeoutSec,
    expiresAt: Date.parse(r.session.expiresAt) - offset,
  }
  return { accessExpiresAt, session }
}

type TabMessage =
  | { type: 'session'; data: SessionResponse; sentAt: number }
  | { type: 'signed-out'; reason: SignOutReason }

const channel: BroadcastChannel | null =
  typeof window !== 'undefined' && 'BroadcastChannel' in window ? new BroadcastChannel('cnc-auth') : null

const applySession = (data: SessionResponse, { broadcast }: { broadcast: boolean }) => {
  const { accessExpiresAt, session } = toLocal(data)
  store().signIn({ user: data.user, kind: 'staff', session, accessToken: data.accessToken, accessExpiresAt })
  lastRenewalAt = Date.now()
  scheduleRenewal()
  startIdleGuard()
  if (broadcast) channel?.postMessage({ type: 'session', data, sentAt: Date.now() } satisfies TabMessage)
}

/** After the login form (or the portal sign-in) succeeded. */
export const startSession = (data: SessionResponse) => {
  applySession(data, { broadcast: true })
}

export const startPortalSession = (token: string, user: User, customer: unknown) => {
  try {
    sessionStorage.setItem(PORTAL_TOKEN_KEY, token)
    sessionStorage.setItem(PORTAL_CUSTOMER_KEY, JSON.stringify(customer))
  } catch { /* ignore */ }
  // The portal token lasts the visit (8 h); no renewal
  store().signIn({ user, kind: 'portal', session: null, accessToken: token, accessExpiresAt: Number.MAX_SAFE_INTEGER })
}

/** New access token for the same session (after a password change). */
export const applyAccessToken = (r: { accessToken: string; accessExpiresIn: number }) => {
  store().setAccess(r.accessToken, Date.now() + r.accessExpiresIn * 1000)
  scheduleRenewal()
}

// ── Renewal ──────────────────────────────────────────────────────────────────

let renewing: Promise<string> | null = null
let lastRenewalAt = 0

const tokenLife = () => (store().accessExpiresAt ?? 0) - Date.now()

/** Runs `fn` while holding the cross-tab renewal lock (or directly where Web Locks are missing). */
const withRenewLock = <T>(fn: () => Promise<T>): Promise<T> =>
  typeof navigator !== 'undefined' && navigator.locks
    ? (navigator.locks.request('cnc-auth-renew', fn) as Promise<T>)
    : fn()

const isOfflineError = (e: unknown) => {
  const err = e as AxiosError
  return !err?.response || err.response.status >= 500
}

/** Too many requests (429): the server is up, only busy — not "can't reach the server" */
export const isBusyError = (e: unknown) => (e as AxiosError)?.response?.status === 429

/**
 * Fresh access token from the session cookie. One renewal at a time: concurrent callers share it.
 * `failedToken`: the token a request was just rejected with — a different, still valid token (another tab
 * renewed meanwhile) is used as is.
 */
export const renewSession = (opts: { failedToken?: string; force?: boolean } = {}): Promise<string> => {
  if (renewing) return renewing
  renewing = (async () => {
    try {
      return await withRenewLock(async () => {
        const s = store()
        const fresh = s.accessToken && tokenLife() > RENEW_AHEAD_MS
        if (fresh && !opts.force && s.accessToken !== opts.failedToken) return s.accessToken!
        const { data } = await authHttp.post('/auth/refresh', {})
        applySession(data.data as SessionResponse, { broadcast: true })
        setOffline(false)
        return (data.data as SessionResponse).accessToken
      })
    } catch (e) {
      if (isBusyError(e)) return onRenewalBusy(e, opts.failedToken)
      return await onRenewalFailed(e)
    } finally {
      renewing = null
    }
  })()
  return renewing
}

/** A busy refusal left requests without a token: reload the pages once a later renewal works */
let busyFailed = false

/**
 * Renewal refused with 429: no offline banner (it would flap on every busy answer). The current token is used
 * while it still works; the renewal is tried again in 10–20 s (spread out, so tablets do not retry together).
 */
const onRenewalBusy = (e: unknown, failedToken?: string): string => {
  clearTimeout(renewTimer)
  renewTimer = setTimeout(() => {
    const s = store()
    if (!s.isAuthenticated || s.kind !== 'staff') return
    renewSession().then(() => {
      if (!busyFailed) return
      busyFailed = false
      void queryClient.refetchQueries({ type: 'active' })
    }, () => { /* still busy: retried again from here, or on next use */ })
  }, 10_000 + Math.random() * 10_000)
  const s = store()
  if (s.accessToken && s.accessToken !== failedToken && tokenLife() > 0) return s.accessToken
  busyFailed = true
  throw e
}

const onRenewalFailed = async (e: unknown): Promise<string> => {
  if (isOfflineError(e)) {
    setOffline(true)
    throw e
  }
  const code = (e as AxiosError<{ code?: string }>).response?.data?.code
  const s = store()
  // Timed out (idle / 30 days) while the page is open: sign in again over the page so nothing typed is lost.
  // Not on a shared device (the next person must not land in someone else's work), not right after a reload.
  const keepPage = (code === 'SESSION_EXPIRED' || code === 'NO_SESSION') && s.status === 'ready' && !s.session?.sharedDevice
  if (keepPage) return requestReauth('expired')
  signOut(code === 'SESSION_REVOKED' ? 'revoked' : code === 'TENANT_INACTIVE' || code === 'TENANT_UNKNOWN' ? 'company' : 'expired')
  throw new SessionEndedError()
}

/** Access token for a request: the current one, renewed first when it is about to expire. */
export const getAccessToken = async (): Promise<string> => {
  const s = store()
  if (!s.isAuthenticated) throw new SessionEndedError()
  if (s.kind === 'portal') {
    if (!s.accessToken) throw new SessionEndedError()
    return s.accessToken
  }
  if (s.reauth?.reason === 'expired') return renewing ?? renewSession()
  if (s.accessToken && tokenLife() > MIN_VALIDITY_MS) return s.accessToken
  return renewSession()
}

let renewTimer: ReturnType<typeof setTimeout> | undefined

/** Renews about a minute before expiry — if the app was used since the last renewal (an untouched tab lets it lapse). */
const scheduleRenewal = () => {
  clearTimeout(renewTimer)
  const s = store()
  if (s.kind !== 'staff' || !s.accessExpiresAt) return
  const delay = Math.max(s.accessExpiresAt - Date.now() - RENEW_AHEAD_MS, 5_000)
  renewTimer = setTimeout(() => {
    if (lastActivity() > lastRenewalAt) renewSession().catch(() => { /* offline: retried on next use */ })
  }, delay)
}

// ── Sign-in dialog over the page ─────────────────────────────────────────────

let reauthWaiters: { resolve: (token: string) => void; reject: (e: unknown) => void }[] = []

/** Opens the sign-in dialog; resolves with a new access token once the user signed in again. */
export const requestReauth = (reason: 'expired' | 'renew'): Promise<string> => {
  const current = store().reauth
  if (!current || (current.reason === 'renew' && reason === 'expired')) useAuthStore.setState({ reauth: { reason } })
  return new Promise((resolve, reject) => reauthWaiters.push({ resolve, reject }))
}

/** The dialog signed in: continue every waiting request with the new session. */
export const completeReauth = (data: SessionResponse) => {
  const previousUser = store().user?.id
  applySession(data, { broadcast: true })
  useAuthStore.setState({ reauth: null })
  if (previousUser && previousUser !== data.user.id) {
    // Someone else signed in: nothing of the previous user's page may stay
    window.location.replace('/')
    return
  }
  reauthWaiters.forEach((w) => w.resolve(data.accessToken))
  reauthWaiters = []
}

/** The dialog was closed: an early renewal just closes; an ended session signs out. */
export const cancelReauth = () => {
  const reason = store().reauth?.reason
  useAuthStore.setState({ reauth: null })
  if (reason === 'expired') {
    reauthWaiters.forEach((w) => w.reject(new SessionEndedError()))
    reauthWaiters = []
    signOut('expired')
  }
}

// ── Sign-out ─────────────────────────────────────────────────────────────────

let signingOut = false

/**
 * Ends the session in this browser: every tab goes to the login page (full reload — nothing of the user's
 * data stays in memory). The server session is ended by logout(); here it is already over.
 */
export const signOut = (reason: SignOutReason, { notifyTabs = true }: { notifyTabs?: boolean } = {}) => {
  if (signingOut) return
  signingOut = true
  clearTimeout(renewTimer)
  stopIdleGuard()
  const kind = store().kind
  const isOperator = store().user?.role === 'OPERATOR'
  reauthWaiters.forEach((w) => w.reject(new SessionEndedError()))
  reauthWaiters = []
  store().clear()
  queryClient.clear()
  try {
    sessionStorage.removeItem(PORTAL_TOKEN_KEY)
    sessionStorage.removeItem(PORTAL_CUSTOMER_KEY)
    sessionStorage.removeItem('tablet-machine-id')
    sessionStorage.removeItem('tablet-machine-code')
    sessionStorage.removeItem('tablet-machine-name')
  } catch { /* ignore */ }
  if (notifyTabs) channel?.postMessage({ type: 'signed-out', reason } satisfies TabMessage)
  // Operators use the tablet PIN login — send them there instead of the password form
  const loginBase = isOperator ? '/t/login' : '/login'
  const target = kind === 'portal' ? '/portal/login' : reason === 'logout' ? loginBase : `${loginBase}${isOperator ? '' : `?reason=${reason}`}`
  window.location.replace(target)
}

/** The user signs out: the server session ends too. */
export const logout = async () => {
  if (store().kind === 'staff') {
    await authHttp.post('/auth/logout', {}, { timeout: 5_000 }).catch(() => { /* signed out locally anyway */ })
  }
  signOut('logout')
}

// ── Shared device: sign out after the idle time ─────────────────────────────

let idleTimer: ReturnType<typeof setInterval> | undefined

const checkIdle = () => {
  const s = store()
  if (!s.isAuthenticated || !s.session?.sharedDevice) return stopIdleGuard()
  const limit = s.session.idleTimeoutSec * 1000
  const signOutAt = lastActivity() + limit
  const left = signOutAt - Date.now()
  if (left <= 0) {
    // Session ends on the server too (best effort, briefly), then here
    stopIdleGuard()
    void authHttp.post('/auth/logout', {}, { timeout: 3_000 }).catch(() => {}).finally(() => signOut('idle'))
  } else if (left <= IDLE_WARNING_MS) {
    if (s.idleSignOutAt !== signOutAt) useAuthStore.setState({ idleSignOutAt: signOutAt })
  } else if (s.idleSignOutAt) {
    useAuthStore.setState({ idleSignOutAt: null })
  }
}

const startIdleGuard = () => {
  if (idleTimer || !store().session?.sharedDevice) return
  idleTimer = setInterval(checkIdle, 1_000)
}

const stopIdleGuard = () => {
  clearInterval(idleTimer)
  idleTimer = undefined
  if (store().idleSignOutAt) useAuthStore.setState({ idleSignOutAt: null })
}

/** "I'm still working" on the idle warning. */
export const stayActive = () => {
  markActivity()
  useAuthStore.setState({ idleSignOutAt: null })
}

// ── Offline ──────────────────────────────────────────────────────────────────

let offlineTimer: ReturnType<typeof setTimeout> | undefined
let offlineRun = 0

/** 0–3 s: every tablet on the floor sees the server come back at the same moment — spread their reloads out */
const jitter = () => Math.random() * 3_000

export const setOffline = (offline: boolean) => {
  if (store().offline === offline) return
  useAuthStore.setState({ offline })
  clearTimeout(offlineTimer)
  offlineTimer = undefined
  const run = ++offlineRun
  if (offline) {
    // Probe until the server answers (every ~10 s), then reload what the pages show
    const probe = async () => {
      try {
        await authHttp.get('/health', { timeout: 5_000 })
        setOffline(false)
        if (store().kind === 'staff' && tokenLife() < MIN_VALIDITY_MS) await renewSession().catch(() => {})
        await new Promise((r) => setTimeout(r, jitter()))
        void queryClient.refetchQueries({ type: 'active' })
      } catch {
        // still down (and no newer offline spell started its own probe meanwhile): probe again
        if (store().offline && run === offlineRun) offlineTimer = setTimeout(probe, 10_000 + jitter())
      }
    }
    offlineTimer = setTimeout(probe, 10_000 + jitter())
  }
}

// ── Start-up and other tabs ──────────────────────────────────────────────────

let started: Promise<void> | null = null

/** Once per page load: checks the session behind the stored sign-in before the app renders. */
export const initSession = (): Promise<void> => {
  if (started) return started
  started = (async () => {
    startActivityTracking()
    const s = store()
    if (!s.isAuthenticated) return
    if (s.kind === 'portal') {
      let token: string | null = null
      try { token = sessionStorage.getItem(PORTAL_TOKEN_KEY) } catch { /* ignore */ }
      if (token) store().setAccess(token, Number.MAX_SAFE_INTEGER)
      else signOut('expired', { notifyTabs: false })
      return
    }
    useAuthStore.setState({ status: 'checking' })
    try {
      await renewSession({ force: true })
    } catch {
      // Offline: stay signed in, the banner shows and requests renew once the server is back.
      // Session over: signOut() already moved to the login page.
    } finally {
      useAuthStore.setState({ status: 'ready' })
    }
  })()
  return started
}

channel?.addEventListener('message', (e: MessageEvent<TabMessage>) => {
  const msg = e.data
  const s = store()
  if (msg.type === 'signed-out') {
    if (s.isAuthenticated) signOut(msg.reason, { notifyTabs: false })
    return
  }
  if (msg.type === 'session') {
    // Another person signed in on this browser: reload so nothing of the previous user stays on screen
    if (s.isAuthenticated && s.user && s.user.id !== msg.data.user.id) {
      window.location.replace('/')
      return
    }
    // Same user (or this tab was on the login page): take the renewed session
    applySession(msg.data, { broadcast: false })
    if (s.reauth) {
      useAuthStore.setState({ reauth: null })
      reauthWaiters.forEach((w) => w.resolve(msg.data.accessToken))
      reauthWaiters = []
    }
  }
})

// Back to the tab / network back: renew if the token ran out meanwhile
if (typeof window !== 'undefined') {
  const wake = () => {
    const s = store()
    if (s.kind === 'staff' && s.isAuthenticated && s.status === 'ready' && tokenLife() < RENEW_AHEAD_MS) {
      renewSession().catch(() => {})
    }
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') wake() })
  window.addEventListener('online', () => { setOffline(false); wake() })
  // The browser knows it lost the network: show the banner now (requests / taps wait meanwhile), not only after
  // the next request fails. The /health probe and 'online' above end it as before.
  window.addEventListener('offline', () => { if (store().isAuthenticated) setOffline(true) })
}
