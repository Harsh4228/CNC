import { useState } from 'react'
import { Outlet, Navigate } from 'react-router-dom'
import { useAuth } from '@/hooks/useAuth'
import { useSocket } from '@/hooks/useSocket'
import { Sidebar } from '@/components/shared/Sidebar'
import { Topbar } from '@/components/shared/Topbar'
import { cn } from '@/lib/utils'

export function AppLayout() {
  const { isAuthenticated, user } = useAuth()
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)

  useSocket()

  if (!isAuthenticated) return <Navigate to="/login" replace />
  if (user?.mustChangePassword) return <Navigate to="/change-password" replace />
  if (user?.role === 'OPERATOR') return <Navigate to="/shopfloor" replace />
  if (user?.role === 'CUSTOMER') return <Navigate to="/portal/orders" replace />

  return (
    <div className="min-h-screen bg-background">
      <Sidebar collapsed={sidebarCollapsed} />
      <Topbar onMenuToggle={() => setSidebarCollapsed((c) => !c)} />
      <main
        className={cn(
          'pt-16 transition-all duration-300',
          sidebarCollapsed ? 'ml-0' : 'ml-64'
        )}
      >
        <div className="p-6">
          <Outlet />
        </div>
      </main>
    </div>
  )
}
