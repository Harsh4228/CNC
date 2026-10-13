import { useNavigate } from 'react-router-dom'
import { ShieldX, ArrowLeft, Home, LogOut } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/hooks/useAuth'
import { homePathFor } from '@/hooks/usePermissions'

export default function Forbidden() {
  const navigate = useNavigate()
  const { user, isAuthenticated, logout } = useAuth()
  // The first screen this role may open ("/" itself only redirects there)
  const home = homePathFor(user)

  // Back to the page before — or home when this tab opened on the refused page (nothing to go back to)
  const goBack = () => {
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0
    if (idx > 0) navigate(-1)
    else navigate(home, { replace: true })
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-background p-6 text-center">
      <div className="space-y-6 max-w-md">
        <div className="flex justify-center">
          <div className="rounded-full bg-destructive/10 p-6">
            <ShieldX className="h-12 w-12 text-destructive" />
          </div>
        </div>
        <div>
          <h1 className="text-8xl font-extrabold text-destructive">403</h1>
          <h2 className="mt-2 text-2xl font-semibold">Access Denied</h2>
          <p className="mt-3 text-muted-foreground">
            You don't have permission to access this page. Contact your administrator
            if you believe this is a mistake.
          </p>
        </div>
        <div className="flex flex-col sm:flex-row justify-center gap-3">
          <Button variant="outline" onClick={goBack}>
            <ArrowLeft className="mr-2 h-4 w-4" />
            Go back
          </Button>
          <Button onClick={() => navigate(home, { replace: true })}>
            <Home className="mr-2 h-4 w-4" />
            {home === '/dashboard' ? 'Dashboard' : 'Home'}
          </Button>
          {/* Way out when even the home screen is refused (e.g. a role without any screen) */}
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
