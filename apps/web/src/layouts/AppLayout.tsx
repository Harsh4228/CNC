import { useEffect, useState } from 'react'
import { Outlet, Navigate, useLocation } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { useAuth } from '@/hooks/useAuth'
import { useSocket } from '@/hooks/useSocket'
import { Sidebar } from '@/components/shared/Sidebar'
import { Topbar } from '@/components/shared/Topbar'
import { cn } from '@/lib/utils'

const SIDEBAR_KEY = 'cnc-sidebar-open'
const readOpen = () => { try { return localStorage.getItem(SIDEBAR_KEY) !== '0' } catch { return true } }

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
          'min-w-0 pt-16 transition-all duration-300',
          sidebarOpen ? 'md:ml-64' : 'md:ml-16',
        )}
      >
        <div className="min-w-0 max-w-full p-4 md:p-6">
          <AnimatePresence mode="wait">
            <motion.div
              className="min-w-0 max-w-full"
              key={pathname}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.2, ease: 'easeOut' }}
            >
              <Outlet />
            </motion.div>
          </AnimatePresence>
        </div>
      </main>
    </div>
  )
}
