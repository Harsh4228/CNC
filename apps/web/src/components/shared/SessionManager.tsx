import { useEffect, useState, type ReactNode } from 'react'
import { Loader2, LogIn, WifiOff, Clock, Hand } from 'lucide-react'
import { useAuthStore } from '@/stores/auth.store'
import { authApi, isMfaChallenge } from '@/lib/api'
import { initSession, completeReauth, cancelReauth, requestReauth, stayActive, logout } from '@/lib/session'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { PasswordInput } from '@/components/auth/PasswordInput'
import { MfaCodeStep } from '@/components/auth/MfaCodeStep'

/** Show the "session ends soon" reminder this long before the 30-day limit */
const EXPIRY_NOTICE_MS = 15 * 60_000

/** Re-renders every `ms` while `active` (countdowns). */
function useTick(active: boolean, ms = 1_000) {
  const [, setNow] = useState(0)
  useEffect(() => {
    if (!active) return
    const t = setInterval(() => setNow(Date.now()), ms)
    return () => clearInterval(t)
  }, [active, ms])
}

const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

/**
 * Session around the whole app (mounted in RootLayout): checks the stored sign-in once per page load before
 * anything renders, and shows the session dialogs / banners on top of every page.
 */
export function SessionManager({ children }: { children: ReactNode }) {
  const status = useAuthStore((s) => s.status)
  const [booted, setBooted] = useState(false)

  useEffect(() => {
    void initSession().finally(() => setBooted(true))
  }, [])

  if (!booted || status === 'checking') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <MachineLoader label="Starting your session..." />
      </div>
    )
  }

  return (
    <>
      {children}
      <OfflineBanner />
      <SessionEndingNotice />
      <IdleWarningDialog />
      <ReauthDialog />
    </>
  )
}

/** Server unreachable: the user stays signed in and nothing is lost. */
function OfflineBanner() {
  const offline = useAuthStore((s) => s.offline)
  if (!offline) return null
  return (
    <div role="status" className="fixed left-1/2 top-3 z-[60] flex -translate-x-1/2 items-center gap-2 rounded-full border border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900 shadow-md">
      <WifiOff className="h-4 w-4 shrink-0" />
      Can't reach the server — reconnecting… You are still signed in.
    </div>
  )
}

/** Personal devices: 15 minutes before the 30-day limit, offer to sign in again so work isn't interrupted. */
function SessionEndingNotice() {
  const session = useAuthStore((s) => s.session)
  const kind = useAuthStore((s) => s.kind)
  const reauth = useAuthStore((s) => s.reauth)
  const [dismissedFor, setDismissedFor] = useState<string | null>(null)
  useTick(kind === 'staff' && !!session, 30_000)

  if (kind !== 'staff' || !session || session.sharedDevice || reauth || dismissedFor === session.id) return null
  const left = session.expiresAt - Date.now()
  if (left > EXPIRY_NOTICE_MS || left <= 0) return null

  return (
    <div role="status" className="fixed bottom-4 right-4 z-[60] w-80 rounded-lg border bg-background p-4 shadow-lg">
      <div className="flex items-start gap-3">
        <Clock className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
        <div className="space-y-2 text-sm">
          <p className="font-medium">Your sign-in ends at {clock(session.expiresAt)}</p>
          <p className="text-muted-foreground">Sessions last 30 days. Sign in again now — this page and anything you typed stay as they are.</p>
          <div className="flex gap-2">
            <Button size="sm" onClick={() => { void requestReauth('renew').catch(() => {}) }}>
              <LogIn className="mr-2 h-4 w-4" />Sign in again
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setDismissedFor(session.id)}>Later</Button>
          </div>
        </div>
      </div>
    </div>
  )
}

/** Shared device: a minute's warning before the idle sign-out. Any touch, key or mouse movement also cancels it. */
function IdleWarningDialog() {
  const signOutAt = useAuthStore((s) => s.idleSignOutAt)
  useTick(!!signOutAt)
  if (!signOutAt) return null
  const seconds = Math.max(Math.ceil((signOutAt - Date.now()) / 1000), 0)

  return (
    <Dialog open onOpenChange={(open) => { if (!open) stayActive() }}>
      <DialogContent className="max-w-sm" onPointerDownOutside={(e) => { e.preventDefault(); stayActive() }}>
        <DialogHeader>
          <DialogTitle>Are you still working?</DialogTitle>
          <DialogDescription>
            This is a shared device. Nobody has used it for a while, so it will sign out in{' '}
            <b className="tabular-nums text-foreground">{seconds} s</b> to protect your account.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => void logout()}>Sign out now</Button>
          <Button size="lg" onClick={stayActive}>
            <Hand className="mr-2 h-4 w-4" />I'm still working
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * Sign in again over the current page — the session timed out (or the user renews before the 30-day limit).
 * The page, its unsaved input and any waiting requests stay; they continue after signing in.
 */
function ReauthDialog() {
  const reauth = useAuthStore((s) => s.reauth)
  const user = useAuthStore((s) => s.user)
  const session = useAuthStore((s) => s.session)
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  // Two-step sign-in on: after the password, the code
  const [mfaToken, setMfaToken] = useState<string | null>(null)

  useEffect(() => {
    if (!reauth) { setPassword(''); setError(''); setMfaToken(null) }
  }, [reauth])

  if (!reauth || !user) return null
  const loginName = user.username ?? user.email ?? ''
  const expired = reauth.reason === 'expired'

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!password) { setError('Enter your password'); return }
    setBusy(true)
    setError('')
    try {
      const r = await authApi.login(loginName, password, session?.sharedDevice ?? false)
      if (isMfaChallenge(r)) { setMfaToken(r.mfaToken); return }
      completeReauth(r)
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Could not sign in — check the connection')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !expired) cancelReauth() }}>
      <DialogContent
        className={`max-w-sm ${expired ? '[&>button:last-child]:hidden' : ''}`}
        onPointerDownOutside={(e) => e.preventDefault()}
        onEscapeKeyDown={(e) => { if (expired) e.preventDefault() }}
      >
        {mfaToken ? (
          <MfaCodeStep
            onSubmit={async (code) => completeReauth(await authApi.loginMfa(mfaToken, code))}
            onCancel={() => setMfaToken(null)}
          />
        ) : (
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>{expired ? 'Your session has ended' : 'Sign in again'}</DialogTitle>
            <DialogDescription>
              {expired
                ? 'Sign in to continue. This page and anything you typed are kept — nothing is lost.'
                : 'Renew your sign-in now; this page stays as it is.'}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <p className="text-sm">
              Signed in as <b className="font-mono">{loginName}</b>{user.name ? <> · {user.name}</> : null}
            </p>
            <PasswordInput
              autoFocus
              autoComplete="current-password"
              placeholder="Password"
              aria-label="Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <a href="/forgot-password" target="_blank" rel="noopener" className="inline-block text-xs font-medium text-primary hover:underline">
              Forgot password? (opens in a new tab — this page stays)
            </a>
          </div>
          <DialogFooter className="gap-2">
            <Button type="button" variant="ghost" onClick={() => (expired ? void logout() : cancelReauth())}>
              {expired ? 'Sign out' : 'Cancel'}
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <LogIn className="mr-2 h-4 w-4" />}
              Sign in &amp; continue
            </Button>
          </DialogFooter>
        </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
