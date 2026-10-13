import { useEffect, useState } from 'react'
import { Outlet, Navigate, useLocation } from 'react-router-dom'
import { useAuth } from '@/hooks/useAuth'
import { useSocket } from '@/hooks/useSocket'
import { Sidebar } from '@/components/shared/Sidebar'
import { Topbar } from '@/components/shared/Topbar'
import { cn } from '@/lib/utils'

export function AppLayout() {
  const { isAuthenticated, user } = useAuth()
  // Phones / small tablets only: the sidebar is a drawer, closed until the menu button opens it.
  // From md up the sidebar is always shown (the menu button is hidden there), exactly as before.
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const { pathname } = useLocation()

  // Picking a screen in the drawer closes it
  useEffect(() => { setMobileNavOpen(false) }, [pathname])

  useSocket()

  if (!isAuthenticated) return <Navigate to="/login" replace />
  if (user?.mustChangePassword) return <Navigate to="/change-password" replace />
  if (user?.role === 'OPERATOR') return <Navigate to="/shopfloor" replace />
  if (user?.role === 'CUSTOMER') return <Navigate to="/portal/orders" replace />

  return (
    <div className="min-h-screen bg-background">
      <Sidebar mobileOpen={mobileNavOpen} />
      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-20 bg-black/40 md:hidden"
          aria-hidden="true"
          onClick={() => setMobileNavOpen(false)}
        />
      )}
      <Topbar onMenuToggle={() => setMobileNavOpen((o) => !o)} />
      <main className={cn('pt-16 transition-all duration-300', 'ml-0 md:ml-64')}>
        <div className="p-4 md:p-6">
          <Outlet />
        </div>
      </main>
    </div>
  )
}
