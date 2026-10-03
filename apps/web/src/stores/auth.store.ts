import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { User } from '@/types'

/** The server's view of this sign-in (no token — the refresh token lives in an HttpOnly cookie). */
export interface SessionInfo {
  id: string
  /** Shop-floor PC / tablet: signed out after idleTimeoutSec without anyone using it */
  sharedDevice: boolean
  idleTimeoutSec: number
  /** Absolute end (30 days after sign-in), in THIS browser's clock (corrected for a wrong PC clock) */
  expiresAt: number
}

interface AuthState {
  // ── Persisted: who is signed in (survives a reload; the session itself is re-checked on load) ──
  user: User | null
  isAuthenticated: boolean
  /** staff = session with cookie refresh; portal = customer portal token (no refresh) */
  kind: 'staff' | 'portal' | null
  session: SessionInfo | null

  // ── Memory only (never written to storage) ──
  accessToken: string | null
  /** When the access token expires, in this browser's clock */
  accessExpiresAt: number | null
  /** checking = verifying the session after a page load (the app waits) */
  status: 'checking' | 'ready'
  /** The server cannot be reached — still signed in, requests retry */
  offline: boolean
  /** Sign-in dialog over the current page: the session ended (work kept) or the user renews early */
  reauth: { reason: 'expired' | 'renew' } | null
  /** Shared device about to sign out for inactivity: the moment it will */
  idleSignOutAt: number | null

  signIn: (p: { user: User; kind: 'staff' | 'portal'; session: SessionInfo | null; accessToken: string; accessExpiresAt: number }) => void
  setAccess: (accessToken: string, accessExpiresAt: number) => void
  setUser: (user: User) => void
  clear: () => void
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set) => ({
      user: null,
      isAuthenticated: false,
      kind: null,
      session: null,
      accessToken: null,
      accessExpiresAt: null,
      status: 'ready',
      offline: false,
      reauth: null,
      idleSignOutAt: null,

      signIn: ({ user, kind, session, accessToken, accessExpiresAt }) =>
        set({ user, kind, session, accessToken, accessExpiresAt, isAuthenticated: true, offline: false, reauth: null }),
      setAccess: (accessToken, accessExpiresAt) => set({ accessToken, accessExpiresAt }),
      setUser: (user) => set({ user }),
      clear: () =>
        set({
          user: null, isAuthenticated: false, kind: null, session: null, accessToken: null, accessExpiresAt: null,
          reauth: null, idleSignOutAt: null,
        }),
    }),
    {
      name: 'auth-store',
      // v2: tokens are no longer stored (older versions kept them in localStorage)
      version: 2,
      partialize: (s) => ({ user: s.user, isAuthenticated: s.isAuthenticated, kind: s.kind, session: s.session }),
      migrate: (persisted) => {
        const old = (persisted ?? {}) as { user?: User | null; isAuthenticated?: boolean }
        // An old login has no session cookie: the check on load signs it out cleanly
        return { user: old.user ?? null, isAuthenticated: !!old.isAuthenticated, kind: 'staff' as const, session: null }
      },
    }
  )
)

// Several tabs share one sign-in: take another tab's persisted changes (sign-out, user details). Tokens are
// passed between tabs by lib/session.ts (BroadcastChannel), never through storage.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === 'auth-store') void useAuthStore.persist.rehydrate()
  })
}
