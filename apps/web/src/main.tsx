import React from 'react'
import ReactDOM from 'react-dom/client'
import { RouterProvider } from 'react-router-dom'
import { QueryClientProvider } from '@tanstack/react-query'
import { ReactQueryDevtools } from '@tanstack/react-query-devtools'
import { queryClient } from '@/lib/queryClient'
import { router } from '@/router'
import { toast } from '@/components/ui/use-toast'
import { reloadOnceForNewVersion } from '@/lib/chunkReload'
import { keepFocusedFieldVisible } from '@/lib/touchKeyboard'
import { useAuthStore } from '@/stores/auth.store'
import '@/index.css'

keepFocusedFieldVisible()

// Global event handlers for security events fired from axios interceptors
window.addEventListener('app:forbidden', () => {
  // Replace the refused page in the history, so "Go back" on the 403 page does not land on it again
  if (window.location.pathname !== '/403') router.navigate('/403', { replace: true })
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
