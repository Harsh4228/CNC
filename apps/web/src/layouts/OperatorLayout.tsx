import { useEffect, useState } from 'react'
import { Outlet, Navigate, NavLink, useLocation } from 'react-router-dom'
import { format } from 'date-fns'
import { useAuth } from '@/hooks/useAuth'
import { ChevronDown, FileText, LogOut, LayoutDashboard, Package, ShieldCheck, Wrench } from 'lucide-react'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import { OperatorHeaderSlot } from './operatorHeader'
import { BrandLogo } from '@/components/shared/BrandLogo'
import { OperatorAvatar } from '@/components/shared/OperatorAvatar'
import { PageWrapper } from '@/components/shared/PageWrapper'

const navItems = [
  { to: '/shopfloor',   label: 'Jobs',     icon: LayoutDashboard, end: true },
  { to: '/shopfloor/material', label: 'Material', icon: Package,        end: false },
  { to: '/shopfloor/quality',  label: 'Quality',  icon: ShieldCheck,    end: false },
  { to: '/shopfloor/issues',   label: 'Issues',   icon: Wrench,         end: false },
  { to: '/shopfloor/report',   label: 'Report',   icon: FileText,       end: false },
]

/** The plant runs two 12-hour shifts: Day 08:30–20:30 and Night 20:30–08:30 */
function getShiftLabel(date: Date): string {
  const min = date.getHours() * 60 + date.getMinutes()
  return min >= 8 * 60 + 30 && min < 20 * 60 + 30 ? 'Day 08:30–20:30' : 'Night 20:30–08:30'
}

/** Operator name, shift and clock (its own component: the clock ticks, the rest of the layout does not re-render) */
function WhoAndShift({ name }: { name: string }) {
  const [time, setTime] = useState(new Date())
  useEffect(() => {
    const t = setInterval(() => setTime(new Date()), 1000)
    return () => clearInterval(t)
  }, [])
  return (
    <div className="min-w-0 text-right">
      <p className="truncate text-sm font-bold leading-tight sm:text-base">{name}</p>
      <p className="truncate text-[11px] leading-tight text-muted-foreground sm:text-xs">{getShiftLabel(time)} · <span className="font-mono">{format(time, 'HH:mm')}</span></p>
    </div>
  )
}

export function OperatorLayout() {
  const { pathname } = useLocation()
  const { isAuthenticated, user, logout } = useAuth()
  const [headerSlot, setHeaderSlot] = useState<HTMLDivElement | null>(null)

  if (!isAuthenticated) return <Navigate to="/t/login" replace />
  if (user?.mustChangePassword) return <Navigate to="/change-password" replace />

  const displayName = user?.name ?? user?.username ?? user?.email?.split('@')[0] ?? 'Operator'
  const machineCode = sessionStorage.getItem('tablet-machine-code')
  const machineName = sessionStorage.getItem('tablet-machine-name')
  const handleLogout = () => { void logout() }

  return (
    <div className="operator-layout flex min-h-dvh min-w-0 flex-col bg-background text-foreground">
      {/* Narrow phones (below sm): tighter padding, long texts truncate and Logout shows as an icon — it always stays
          on screen. From sm up it looks as before. */}
      {/* A page can put its own title in the slot (the task screen: back, job, ⓘ) — then "Shop Floor" steps aside */}
      <header className="group/hdr flex items-center justify-between gap-3 bg-card border-b border-t-4 border-t-primary px-3 py-2 sm:px-6 sm:py-3 shadow-sm">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <BrandLogo className="h-9 max-w-[180px] sm:h-11 group-has-[#operator-header-slot:not(:empty)]/hdr:max-sm:hidden" />
          <span className="hidden h-8 w-px shrink-0 bg-border sm:block group-has-[#operator-header-slot:not(:empty)]/hdr:hidden" />
          <div className="min-w-0 group-has-[#operator-header-slot:not(:empty)]/hdr:hidden">
            <p className="truncate text-lg font-semibold text-foreground">{machineCode ?? 'Shop Floor'}</p>
            {machineName && <p className="truncate text-xs text-muted-foreground">{machineName}</p>}
          </div>
          <div id="operator-header-slot" ref={setHeaderSlot} className="min-w-0 flex-1 empty:hidden" />
        </div>
        <div className="flex shrink-0 items-center gap-2 sm:gap-4">
          <div className="min-w-0 group-has-[#operator-header-slot:not(:empty)]/hdr:max-lg:hidden">
            <WhoAndShift name={displayName} />
          </div>
          {/* Profile picture: who is signed in, and log out */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" aria-label="Account menu"
                className="!min-h-0 flex shrink-0 items-center gap-1 rounded-full p-0.5 pr-1.5 transition-colors duration-200 ease-out motion-reduce:transition-none hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                <OperatorAvatar name={displayName} className="h-10 w-10 text-sm ring-2 ring-white shadow sm:h-11 sm:w-11 sm:text-base" />
                <ChevronDown className="h-4 w-4 text-muted-foreground" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64">
              <DropdownMenuLabel className="flex items-center gap-3 py-2">
                <OperatorAvatar name={displayName} className="h-10 w-10 text-sm" />
                <span className="min-w-0">
                  <span className="block truncate font-semibold">{displayName}</span>
                  {user?.username && <span className="block truncate font-mono text-xs font-normal text-muted-foreground">{user.username}</span>}
                </span>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem className="h-11 cursor-pointer text-base text-red-600 focus:bg-red-50 focus:text-red-700" onSelect={handleLogout}>
                <LogOut className="mr-2 h-4 w-4" />Log out
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      <main className="min-w-0 max-w-full flex-1 pb-24">
        <OperatorHeaderSlot.Provider value={headerSlot}>
          <PageWrapper key={pathname}><Outlet /></PageWrapper>
        </OperatorHeaderSlot.Provider>
      </main>

      {/* Bottom navigation bar */}
      <nav aria-label="Shop floor navigation" className="fixed bottom-0 left-0 right-0 z-20 grid grid-cols-5 bg-card border-t shadow-[0_-1px_4px_rgba(0,0,0,0.06)]">
        {navItems.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            className={({ isActive }) =>
              cn(
                'flex min-h-[3.75rem] flex-col items-center justify-center gap-0.5 py-2 text-xs font-semibold transition-colors duration-200 ease-out motion-reduce:transition-none sm:gap-1 sm:py-3 sm:text-sm',
                isActive
                  ? 'bg-primary/10 text-primary border-t-2 border-primary -mt-px'
                  : 'text-muted-foreground hover:bg-muted hover:text-foreground'
              )
            }
          >
            {({ isActive }) => (
              <>
                <Icon className={cn('h-6 w-6', isActive ? 'text-primary' : 'text-muted-foreground')} />
                {label}
              </>
            )}
          </NavLink>
        ))}
      </nav>
    </div>
  )
}
