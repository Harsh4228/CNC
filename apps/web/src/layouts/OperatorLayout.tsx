import { useState } from 'react'
import { Outlet, Navigate, NavLink } from 'react-router-dom'
import { OperatorHeaderSlot } from './operatorHeader'
import { useAuth } from '@/hooks/useAuth'
import { LogOut, LayoutDashboard, Package, ShieldCheck, Wrench, Cpu } from 'lucide-react'
import { cn } from '@/lib/utils'
import { PlanBanner } from '@/components/shared/PlanBanner'
import { LanguageSwitch } from '@/components/shopfloor/LanguageSwitch'
import { OutboxBanner } from '@/components/shopfloor/OutboxBanner'
import { useT, type MessageKey } from '@/lib/i18n'
import { StopReasonPrompt } from '@/components/machineState/StopReasonPrompt'

const navItems: { to: string; label: MessageKey; icon: typeof Wrench; end: boolean }[] = [
  { to: '/shopfloor',          label: 'nav.jobs',     icon: LayoutDashboard, end: true },
  { to: '/shopfloor/material', label: 'nav.material', icon: Package,         end: false },
  { to: '/shopfloor/quality',  label: 'nav.quality',  icon: ShieldCheck,     end: false },
  { to: '/shopfloor/issues',   label: 'nav.issues',   icon: Wrench,          end: false },
]

export function OperatorLayout() {
  const { isAuthenticated, user, logout } = useAuth()
  const t = useT()
  // A page (the job screen) puts its status here, next to the machine (operatorHeader.ts)
  const [slot, setSlot] = useState<HTMLElement | null>(null)

  if (!isAuthenticated) return <Navigate to="/t/login" replace />
  if (user?.mustChangePassword) return <Navigate to="/change-password" replace />

  const machineId = (() => { try { return sessionStorage.getItem('tablet-machine-id') } catch { return null } })()
  const machineCode = (() => { try { return sessionStorage.getItem('tablet-machine-code') } catch { return null } })()
  const machineName = (() => { try { return sessionStorage.getItem('tablet-machine-name') } catch { return null } })()
  // Machine connection: the tablet at a machine asks why it stopped (only an operator signed in at a machine)
  const askStopReasons = !!machineId && user?.role === 'OPERATOR' && !!user.company?.modules.includes('machine_connect')

  const handleLogout = () => {
    try { sessionStorage.removeItem('tablet-machine-id'); sessionStorage.removeItem('tablet-machine-code'); sessionStorage.removeItem('tablet-machine-name') } catch { /* private mode */ }
    void logout()  // session.ts → signOut('logout') → window.location.replace('/t/login') for OPERATOR
  }

  return (
    <div lang={t.lang} className="operator-layout flex h-dvh flex-col overflow-hidden bg-background">
      {/* Machine code and operator name stay prominent. */}
      <header className="flex shrink-0 items-center justify-between gap-2 border-b bg-card px-3 py-1.5 sm:px-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary">
            <Cpu className="h-4 w-4 text-primary-foreground" />
          </div>
          <div className="min-w-0">
            {machineCode ? (
              <>
                <p className="font-mono text-base font-bold leading-tight text-foreground">{machineCode}</p>
                {machineName && <p className="truncate text-2xs text-muted-foreground sm:text-xs">{machineName}</p>}
              </>
            ) : (
              <p className="text-base font-bold text-foreground sm:text-lg">{t('nav.shopFloor')}</p>
            )}
          </div>
          <div ref={setSlot} className="flex min-w-0 items-center gap-2" />
        </div>
        <div className="flex min-w-0 items-center gap-2 sm:gap-3">
          <LanguageSwitch />
          {user?.name && (
            <div className="hidden min-w-0 text-right sm:block">
              <p className="truncate text-sm font-semibold text-foreground">{user.name}</p>
              <p className="text-2xs text-muted-foreground">{user.role}</p>
            </div>
          )}
          <button
            onClick={handleLogout}
            className="flex h-12 items-center gap-1.5 rounded-lg border border-border bg-muted px-3 text-sm font-medium text-foreground transition-colors hover:bg-accent active:scale-95"
            aria-label={t('nav.logout')}
          >
            <LogOut className="h-4 w-4" />
            <span className="hidden sm:inline">{t('nav.logout')}</span>
          </button>
        </div>
      </header>

      <main className="min-h-0 flex-1 overflow-y-auto">
        <PlanBanner className="m-3 mb-0" />
        {/* Actions saved on this tablet while the network is down (lib/outbox) */}
        <OutboxBanner />
        <OperatorHeaderSlot.Provider value={slot}>
          <Outlet />
        </OperatorHeaderSlot.Provider>
        {askStopReasons && machineId && <StopReasonPrompt machineId={machineId} />}
      </main>

      {/* Bottom navigation bar */}
      <nav className="z-20 grid shrink-0 grid-cols-4 border-t bg-card shadow-[0_-2px_8px_rgba(0,0,0,0.08)]">
        {navItems.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            className={({ isActive }) =>
              cn(
                'flex min-h-[3rem] flex-col items-center justify-center gap-0.5 py-1 text-2xs font-semibold transition-colors sm:text-xs',
                isActive
                  ? 'text-primary border-t-2 border-primary -mt-px bg-primary/10'
                  : 'text-muted-foreground hover:text-foreground'
              )
            }
          >
            {({ isActive }) => (
              <>
                <Icon className={cn('h-5 w-5', isActive ? 'text-primary' : 'text-muted-foreground')} />
                {t(label)}
              </>
            )}
          </NavLink>
        ))}
      </nav>
    </div>
  )
}
