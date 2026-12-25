import { useEffect } from 'react'
import { isRouteErrorResponse, useRouteError } from 'react-router-dom'
import { AlertTriangle, RefreshCw, Home, LogOut } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useAuthStore } from '@/stores/auth.store'
import { logout } from '@/lib/session'
import { isChunkLoadError, reloadOnceForNewVersion } from '@/lib/chunkReload'

/**
 * Shown by the router when a layout (sidebar, top bar, operator frame) itself fails — instead of react-router's
 * raw developer page. Loaded with the app (not lazily): it must work when loading code is what failed.
 */
export default function RouteError() {
  const error = useRouteError()
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated)
  const chunk = isChunkLoadError(error)

  // New version deployed while the tab was open: fetch it (once)
  useEffect(() => {
    if (chunk) reloadOnceForNewVersion()
    else console.error('[RouteError]', error)
  }, [chunk, error])

  const detail = isRouteErrorResponse(error)
    ? `${error.status} ${error.statusText}`
    : error instanceof Error ? `${error.message}\n\n${error.stack ?? ''}` : String(error)

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-background p-6 text-center">
      <div className="w-full max-w-md space-y-6">
        <div className="flex justify-center">
          <div className="rounded-full bg-destructive/10 p-6">
            <AlertTriangle className="h-12 w-12 text-destructive" />
          </div>
        </div>
        <div>
          <h2 className="text-2xl font-semibold">{chunk ? 'A new version is ready' : 'This screen could not open'}</h2>
          <p className="mt-3 text-muted-foreground">
            {chunk
              ? 'A new version of the app is available. Reload the page to continue.'
              : 'This screen could not be shown. Reloading usually helps; your saved work is not affected.'}
          </p>
        </div>
        {/* Developers only (dev build), closed by default: users never see code or stack traces */}
        {!import.meta.env.PROD && (
          <details className="text-left text-xs text-muted-foreground">
            <summary className="cursor-pointer select-none">Technical details (developers)</summary>
            <pre className="mt-2 max-h-60 overflow-auto rounded bg-muted p-3 text-destructive whitespace-pre-wrap">{detail}</pre>
          </details>
        )}
        <div className="flex flex-col justify-center gap-3 sm:flex-row">
          <Button onClick={() => window.location.reload()}>
            <RefreshCw className="mr-2 h-4 w-4" />
            Reload
          </Button>
          <Button variant="outline" onClick={() => window.location.assign('/')}>
            <Home className="mr-2 h-4 w-4" />
            Home
          </Button>
          {isAuthenticated && (
            <Button variant="outline" onClick={() => { void logout() }}>
              <LogOut className="mr-2 h-4 w-4" />
              Logout
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}
