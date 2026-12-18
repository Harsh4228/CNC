import { useEffect, useState } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { AppTabsHost } from '@/components/shared/AppTabs'
import { useAuth } from '@/hooks/useAuth'
import { useSocket } from '@/hooks/useSocket'
import { Sidebar } from '@/components/shared/Sidebar'
import { Topbar } from '@/components/shared/Topbar'
import { PlanBanner } from '@/components/shared/PlanBanner'
import { isHiddenPath } from '@/hooks/usePermissions'
import { cn } from '@/lib/utils'
import { QuickCreateProvider } from '@/components/shared/quickCreate/QuickCreate'

const SIDEBAR_KEY = 'cnc-sidebar-open'
// The person's own choice wins; otherwise the full sidebar only where it leaves room for the page (laptops and up)
const readOpen = () => {
  let saved: string | null = null
  try { saved = localStorage.getItem(SIDEBAR_KEY) } catch { /* private mode */ }
  if (saved !== null) return saved !== '0'
  return typeof window === 'undefined' || window.innerWidth >= 1024
}

export function AppLayout() {
  const { isAuthenticated, user } = useAuth()
  const [sidebarOpen, setSidebarOpen] = useState(readOpen)
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const { pathname } = useLocation()

  useEffect(() => { setMobileNavOpen(false) }, [pathname])

  const toggleSidebar = () => {
    setSidebarOpen((o) => {
      try { localStorage.setItem(SIDEBAR_KEY, o ? '0' : '1') } catch { /* */ }
      return !o
    })
  }

  useSocket()

  if (!isAuthenticated) return <Navigate to="/login" replace />
  if (user?.mustChangePassword) return <Navigate to="/change-password" replace />
  if (user?.role === 'OPERATOR') return <Navigate to="/shopfloor" replace />
  if (user?.role === 'CUSTOMER') return <Navigate to="/portal/orders" replace />
  // A screen of a feature the company does not have (switched off by the super admin)
  if (isHiddenPath(user?.company?.hiddenPaths, pathname)) return <Navigate to="/403" replace />

  return (
    <div className="min-h-dvh min-w-0 bg-background">
      <Sidebar
        collapsed={!sidebarOpen && !mobileNavOpen}
        onToggle={mobileNavOpen ? () => setMobileNavOpen(false) : toggleSidebar}
        mobileOpen={mobileNavOpen}
      />

      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-20 bg-black/40 md:hidden"
          aria-hidden="true"
          onClick={() => setMobileNavOpen(false)}
        />
      )}

      <Topbar
        onMenuToggle={() => setMobileNavOpen((o) => !o)}
        mobileNavOpen={mobileNavOpen}
        sidebarOpen={sidebarOpen}
      />

      <main
        className={cn(
          'app-main min-w-0 pt-16 transition-[margin-left] duration-300 ease-out motion-reduce:transition-none',
          sidebarOpen ? 'md:ml-64' : 'md:ml-16',
        )}
      >
        <div className="mx-auto min-w-0 max-w-[1600px] p-4 md:p-6 lg:px-8">
          <PlanBanner className="mb-4" />
          {/* "Add new …" popups of every picker (type /new in a picker, or its "+") */}
          <QuickCreateProvider>
            {/* Tabs like a browser's: each open page stays as it was (components/shared/AppTabs) */}
            <AppTabsHost />
          </QuickCreateProvider>
        </div>
      </main>
    </div>
  )
}
