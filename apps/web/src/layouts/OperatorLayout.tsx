import { Outlet, Navigate, NavLink } from 'react-router-dom'
import { useAuth } from '@/hooks/useAuth'
import { Button } from '@/components/ui/button'
import { LogOut, LayoutDashboard, Package, ShieldCheck, Wrench } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { cn } from '@/lib/utils'

const navItems = [
  { to: '/shopfloor',   label: 'Jobs',     icon: LayoutDashboard, end: true },
  { to: '/shopfloor/material', label: 'Material', icon: Package,        end: false },
  { to: '/shopfloor/quality',  label: 'Quality',  icon: ShieldCheck,    end: false },
  { to: '/shopfloor/issues',   label: 'Issues',   icon: Wrench,         end: false },
]

export function OperatorLayout() {
  const { isAuthenticated, user, logout } = useAuth()
  const navigate = useNavigate()

  if (!isAuthenticated) return <Navigate to="/login" replace />
  if (user?.mustChangePassword) return <Navigate to="/change-password" replace />

  const handleLogout = () => {
    logout()
    navigate('/login')
  }

  return (
    <div className="operator-layout flex min-h-screen flex-col bg-slate-50">
      <header className="flex items-center justify-between bg-white border-b px-6 py-4 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded bg-blue-600 font-bold text-lg text-white">
            CNC
          </div>
          <div>
            <p className="font-semibold text-lg text-foreground">CNC MES — Shop Floor</p>
            <p className="text-sm text-muted-foreground">Manufacturing Execution System</p>
          </div>
        </div>
        <div className="flex items-center gap-4">
          <div className="text-right">
            <p className="font-semibold text-foreground">{user?.name ?? user?.email}</p>
            <p className="text-sm text-muted-foreground">Operator</p>
          </div>
          <Button variant="outline" size="lg" onClick={handleLogout} className="min-h-[48px]">
            <LogOut className="mr-2 h-5 w-5" />
            Logout
          </Button>
        </div>
      </header>

      <main className="flex-1 pb-16">
        <Outlet />
      </main>

      {/* Bottom navigation bar */}
      <nav className="fixed bottom-0 left-0 right-0 z-20 grid grid-cols-4 bg-white border-t shadow-[0_-1px_4px_rgba(0,0,0,0.06)]">
        {navItems.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            className={({ isActive }) =>
              cn(
                'flex flex-col items-center justify-center gap-1 py-3 text-xs font-medium transition-colors',
                isActive
                  ? 'text-primary border-t-2 border-primary -mt-px'
                  : 'text-muted-foreground hover:text-foreground'
              )
            }
          >
            {({ isActive }) => (
              <>
                <Icon className={cn('h-5 w-5', isActive ? 'text-primary' : 'text-muted-foreground')} />
                {label}
              </>
            )}
          </NavLink>
        ))}
      </nav>
    </div>
  )
}
