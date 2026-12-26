import { NavLink, Navigate, Outlet, useLocation } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Building2, LayoutDashboard, Loader2, LogOut, Palette, ScrollText, ShieldCheck, SlidersHorizontal, Sparkles } from 'lucide-react'
import { platformApi } from '@/lib/platformApi'
import { cn } from '@/lib/utils'
import { useBrand } from '@/lib/brand'

const NAV = [
  { to: '/platform', label: 'Overview', icon: LayoutDashboard, end: true },
  { to: '/platform/companies', label: 'Companies', icon: Building2 },
  { to: '/platform/admins', label: 'Super admins', icon: ShieldCheck },
  { to: '/platform/ai', label: 'AI billing', icon: Sparkles },
  { to: '/platform/branding', label: 'Branding', icon: Palette },
  { to: '/platform/settings', label: 'Platform settings', icon: SlidersHorizontal },
  { to: '/platform/activity', label: 'Activity log', icon: ScrollText },
]

/** Super admin panel frame: separate sign-in (platform cookie), its own navigation. */
export default function PlatformLayout() {
  const { pathname } = useLocation()
  const platformName = useBrand('platform').name
  const me = useQuery({ queryKey: ['platform', 'me'], queryFn: platformApi.me, retry: false, staleTime: 60_000 })

  if (me.isLoading) {
    return <div className="flex min-h-screen items-center justify-center"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
  }
  if (me.isError || !me.data) return <Navigate to={`/platform/login?next=${encodeURIComponent(pathname)}`} replace />

  const signOut = async () => {
    await platformApi.logout().catch(() => { /* cookie cleared anyway on next 401 */ })
    window.location.replace('/platform/login')
  }

  return (
    <div className="min-h-dvh bg-muted/30">
      <header className="sticky top-0 z-20 border-b bg-card">
        <div className="flex h-14 items-center gap-4 px-4 md:px-6">
          <div className="flex items-center gap-2 font-semibold">
            <ShieldCheck className="h-5 w-5 text-primary" />
            <span className="hidden sm:inline">{platformName} · Super admin</span>
          </div>
          <nav className="flex flex-1 gap-1 overflow-x-auto" aria-label="Super admin">
            {NAV.map(({ to, label, icon: Icon, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                className={({ isActive }) => cn(
                  'flex shrink-0 items-center gap-1.5 rounded-md px-3 py-1.5 text-sm transition-colors',
                  isActive ? 'bg-primary/10 font-medium text-primary' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                )}
              >
                <Icon className="h-4 w-4" />
                <span className="hidden md:inline">{label}</span>
              </NavLink>
            ))}
          </nav>
          <span className="hidden text-sm text-muted-foreground lg:inline">{me.data.name}</span>
          <button
            type="button"
            onClick={signOut}
            className="flex items-center gap-1.5 rounded-md px-2 py-1.5 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <LogOut className="h-4 w-4" /> <span className="hidden sm:inline">Sign out</span>
          </button>
        </div>
      </header>
      {/* Full width on big monitors, like the company app */}
      <main className="p-4 md:p-6">
        <Outlet />
      </main>
    </div>
  )
}
