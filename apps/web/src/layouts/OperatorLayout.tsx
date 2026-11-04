import { Outlet, Navigate, NavLink } from 'react-router-dom'
import { useAuth } from '@/hooks/useAuth'
import { LogOut, LayoutDashboard, Package, ShieldCheck, Wrench, Cpu } from 'lucide-react'
import { cn } from '@/lib/utils'

const navItems = [
  { to: '/shopfloor',          label: 'Jobs',     icon: LayoutDashboard, end: true },
  { to: '/shopfloor/material', label: 'Material', icon: Package,         end: false },
  { to: '/shopfloor/quality',  label: 'Quality',  icon: ShieldCheck,     end: false },
  { to: '/shopfloor/issues',   label: 'Issues',   icon: Wrench,          end: false },
]

export function OperatorLayout() {
  const { isAuthenticated, user, logout } = useAuth()

  if (!isAuthenticated) return <Navigate to="/t/login" replace />
  if (user?.mustChangePassword) return <Navigate to="/change-password" replace />

  const machineCode = (() => { try { return sessionStorage.getItem('tablet-machine-code') } catch { return null } })()
  const machineName = (() => { try { return sessionStorage.getItem('tablet-machine-name') } catch { return null } })()

  const handleLogout = () => {
    try { sessionStorage.removeItem('tablet-machine-id'); sessionStorage.removeItem('tablet-machine-code'); sessionStorage.removeItem('tablet-machine-name') } catch { /* private mode */ }
    void logout()  // session.ts → signOut('logout') → window.location.replace('/t/login') for OPERATOR
  }

  return (
    <div className="operator-layout flex min-h-screen flex-col bg-background">
      {/* Machine code and operator name stay prominent. */}
      <header className="flex items-center justify-between gap-2 bg-card px-3 py-2.5 sm:px-5 sm:py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary sm:h-9 sm:w-9">
            <Cpu className="h-4 w-4 text-primary-foreground sm:h-5 sm:w-5" />
          </div>
          <div className="min-w-0">
            {machineCode ? (
              <>
                <p className="font-mono text-base font-bold leading-tight text-foreground sm:text-lg">{machineCode}</p>
                {machineName && <p className="truncate text-[11px] text-muted-foreground sm:text-xs">{machineName}</p>}
              </>
            ) : (
              <p className="text-base font-bold text-foreground sm:text-lg">Shop Floor</p>
            )}
          </div>
        </div>
        <div className="flex min-w-0 items-center gap-2 sm:gap-3">
          {user?.name && (
            <div className="hidden min-w-0 text-right sm:block">
              <p className="truncate text-sm font-semibold text-foreground">{user.name}</p>
              <p className="text-[11px] text-muted-foreground">{user.role}</p>
            </div>
          )}
          <button
            onClick={handleLogout}
            className="flex h-9 items-center gap-1.5 rounded-lg border border-border bg-muted px-3 text-sm font-medium text-foreground transition-colors hover:bg-accent active:scale-95 sm:h-10 sm:px-4"
            aria-label="Logout"
          >
            <LogOut className="h-4 w-4" />
            <span className="hidden sm:inline">Logout</span>
          </button>
        </div>
      </header>

      <main className="flex-1 pb-16">
        <Outlet />
      </main>

      {/* Bottom navigation bar */}
      <nav className="fixed bottom-0 left-0 right-0 z-20 grid grid-cols-4 border-t bg-card shadow-[0_-2px_8px_rgba(0,0,0,0.08)]">
        {navItems.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            className={({ isActive }) =>
              cn(
                'flex min-h-[3.5rem] flex-col items-center justify-center gap-0.5 py-1.5 text-[11px] font-semibold transition-colors sm:gap-1 sm:py-3 sm:text-xs',
                isActive
                  ? 'text-primary border-t-2 border-primary -mt-px bg-primary/10'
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
