import { useEffect, useState, type CSSProperties } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { AppTabsHost } from '@/components/shared/AppTabs'
import { useAuth } from '@/hooks/useAuth'
import { useSocket } from '@/hooks/useSocket'
import { Sidebar } from '@/components/shared/Sidebar'
import { SIDEBAR_CLOSED, readSidebarWidth, saveSidebarWidth } from '@/components/shared/sidebarSize'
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
  const [sidebarWidth, setSidebarWidth] = useState(readSidebarWidth)
  const changeSidebarWidth = (w: number) => { setSidebarWidth(w); saveSidebarWidth(w) }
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
    // --sidebar-w: the sidebar's width on desktop; the sidebar, top bar and page all follow it (sidebarSize.ts)
    <div data-app-shell className="min-h-dvh min-w-0 bg-[hsl(var(--page))]"
      style={{ '--sidebar-w': `${sidebarOpen ? sidebarWidth : SIDEBAR_CLOSED}px` } as CSSProperties}>
      <Sidebar
        collapsed={!sidebarOpen && !mobileNavOpen}
        onToggle={mobileNavOpen ? () => setMobileNavOpen(false) : toggleSidebar}
        mobileOpen={mobileNavOpen}
        width={sidebarWidth}
        onWidthChange={changeSidebarWidth}
      />

      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-[44] bg-black/40 md:hidden"
          aria-hidden="true"
          onClick={() => setMobileNavOpen(false)}
        />
      )}

      <Topbar
        onMenuToggle={() => setMobileNavOpen((o) => !o)}
        mobileNavOpen={mobileNavOpen}
      />

      <main
        className={cn(
          'app-main min-w-0 pt-16 transition-[margin-left] duration-200 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none',
          'sidebar-follow md:ml-[var(--sidebar-w)]',
        )}
      >
        {/* Full width on every screen size: big monitors use the whole screen (no centred column) */}
        <div className="min-w-0 p-4 md:p-6 lg:px-8">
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
