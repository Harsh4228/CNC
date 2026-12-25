import React from 'react'
import ReactDOM from 'react-dom/client'
import { RouterProvider } from 'react-router-dom'
import { QueryClientProvider } from '@tanstack/react-query'
import { ReactQueryDevtools } from '@tanstack/react-query-devtools'
import { queryClient } from '@/lib/queryClient'
import { router } from '@/router'
import { toast } from '@/components/ui/use-toast'
import { reloadOnceForNewVersion } from '@/lib/chunkReload'
import { startUpdateChecks, onUpdateFound, updatePending, applyUpdate } from '@/lib/appUpdate'
import { startLiveData } from '@/lib/live'
import { ToastAction } from '@/components/ui/toast'
import { keepFocusedFieldVisible } from '@/lib/touchKeyboard'
import { useAuthStore } from '@/stores/auth.store'
import { startOutbox, onOutboxDelivered } from '@/lib/outbox'
import '@/index.css'
import { z } from 'zod'
import { plainZodErrors } from '@/lib/plainErrors'

// Form messages in plain words (lib/plainErrors.ts), never the validation library's own wording
z.setErrorMap(plainZodErrors)

keepFocusedFieldVisible()

// The operator tablet's outbox: actions saved while offline are sent when the network is back (lib/outbox);
// the screens then reload what the server now has
startOutbox()

// Keep the app on the device (public/sw.js) so a tablet that reloads without network still opens — production only
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => { /* not available (plain http on a LAN): the app works online as before */ }) })
}
onOutboxDelivered((taskId) => {
  if (taskId) void queryClient.invalidateQueries({ queryKey: ['task', taskId] })
  void queryClient.invalidateQueries({ queryKey: ['my-queue'] })
})

// Global event handlers for security events fired from axios interceptors
window.addEventListener('app:forbidden', () => {
  // Replace the refused page in the history, so "Go back" on the 403 page does not land on it again
  if (window.location.pathname !== '/403') router.navigate('/403', { replace: true })
})

// A new version deployed while this page is open: switch to it at the next screen change (a half-typed form on
// this screen is never lost), and offer it at once in a small note
startUpdateChecks()
// Everything live: one connection per tab as soon as someone is signed in (lib/live.ts)
startLiveData()
// Scrolling the page over a number box being typed in must never change its value (the browser does that on
// a focused number input): the box lets go of the focus and the page scrolls on
document.addEventListener('wheel', (e) => {
  const el = document.activeElement
  if (el instanceof HTMLInputElement && el.type === 'number' && e.target === el) el.blur()
}, { passive: true, capture: true })
onUpdateFound(() => {
  toast({
    title: 'SpindleIQ was updated',
    description: 'The new version opens on your next screen change.',
    action: <ToastAction altText="Update now" onClick={applyUpdate}>Update now</ToastAction>,
  })
})
let lastPath = window.location.pathname
router.subscribe((state) => {
  if (state.navigation.state !== 'idle') return
  const path = state.location.pathname
  if (path !== lastPath && updatePending()) applyUpdate()
  lastPath = path
})

// Vite could not preload a screen's code (new version deployed since this tab opened): reload once. When it
// already reloaded just now, the error goes on to the page's error screen as before.
window.addEventListener('vite:preloadError', (event) => {
  if (reloadOnceForNewVersion()) event.preventDefault()
})

// One toast per burst: a screen with several queries can be refused many times at once
let rateLimitedAt = 0
window.addEventListener('app:rate-limited', () => {
  if (Date.now() - rateLimitedAt < 5_000) return
  rateLimitedAt = Date.now()
  toast({ title: 'Too many requests', description: 'Please wait a moment and try again.', variant: 'destructive' })
})

// A change was refused because the plan has ended: switch the session to read-only (the banner explains it)
window.addEventListener('app:plan-ended', () => {
  const { user, setUser } = useAuthStore.getState()
  if (user?.company && !user.company.readOnly) setUser({ ...user, company: { ...user.company, readOnly: true } })
})

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
      {import.meta.env.VITE_ENABLE_DEVTOOLS === 'true' && (
        <ReactQueryDevtools initialIsOpen={false} buttonPosition="bottom-left" />
      )}
    </QueryClientProvider>
  </React.StrictMode>
)
