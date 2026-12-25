import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Bell, User, LogOut, Lock, Menu, BookOpen } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { useAuth } from '@/hooks/useAuth'
import { useNotificationsStore } from '@/stores/notifications.store'
import { cn, getFileUrl, getInitials, formatDateTime } from '@/lib/utils'
import { notificationsApi } from '@/lib/api'
import { GlobalSearch } from './GlobalSearch'
import { CheckInButton } from '@/components/hr/CheckInButton'

interface TopbarProps {
  onMenuToggle: () => void
  mobileNavOpen: boolean
}

export function Topbar({ onMenuToggle, mobileNavOpen }: TopbarProps) {
  const { user, logout } = useAuth()
  const { unreadCount, notifications, markRead, markAllRead } = useNotificationsStore()
  const [notifOpen, setNotifOpen] = useState(false)
  const navigate = useNavigate()

  const handleLogout = async () => {
    await logout()
    navigate('/login', { replace: true })
  }

  const handleMarkRead = async (id: string) => {
    markRead(id)
    try { await notificationsApi.markRead(id) } catch { /* shown read locally; the next fetch corrects it */ }
  }

  const handleMarkAllRead = async () => {
    markAllRead()
    try { await notificationsApi.markAllRead() } catch { /* shown read locally; the next fetch corrects it */ }
  }

  return (
    <header className={cn(
      'sidebar-follow fixed right-0 top-0 z-40 flex h-16 items-center justify-between border-b border-border bg-background/95 backdrop-blur-md px-4 left-0 transition-all shadow-sm md:left-[var(--sidebar-w)]',
    )}>
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <Button
          variant="ghost"
          size="icon"
          onClick={onMenuToggle}
          className="md:hidden"
          aria-label="Toggle navigation"
          aria-controls="app-sidebar"
          aria-expanded={mobileNavOpen}
        >
          <Menu className="h-5 w-5" />
        </Button>
        <div className="min-w-0 flex-1"><GlobalSearch /></div>
      </div>

      <div className="flex shrink-0 items-center gap-1">
        {/* Own check-in / check-out */}
        <div className="mr-1"><CheckInButton /></div>
        {/* Notifications */}
        <DropdownMenu open={notifOpen} onOpenChange={setNotifOpen}>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="relative" aria-label="Notifications">
              <Bell className="h-5 w-5" />
              {unreadCount > 0 && (
                <span className="absolute -right-1 -top-1 flex h-5 w-5 items-center justify-center rounded-full bg-destructive text-2xs font-bold text-destructive-foreground">
                  {unreadCount > 99 ? '99+' : unreadCount}
                </span>
              )}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-80">
            <div className="flex items-center justify-between px-2 py-1">
              <DropdownMenuLabel>Notifications</DropdownMenuLabel>
              {unreadCount > 0 && (
                <Button variant="ghost" size="sm" className="h-auto p-1 text-xs" onClick={handleMarkAllRead}>
                  Mark all read
                </Button>
              )}
            </div>
            <DropdownMenuSeparator />
            {notifications.length === 0 ? (
              <div className="py-4 text-center text-sm text-muted-foreground">No notifications</div>
            ) : (
              <div className="max-h-80 overflow-y-auto">
                {notifications.slice(0, 10).map((n) => (
                  <div
                    key={n.id}
                    className={`flex items-start gap-2 px-3 py-2 hover:bg-accent cursor-pointer ${!n.isRead ? 'bg-primary/5' : ''}`}
                    onClick={() => handleMarkRead(n.id)}
                  >
                    {!n.isRead && (
                      <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-primary" />
                    )}
                    <div className={!n.isRead ? '' : 'ml-4'}>
                      <p className="text-sm font-medium">{n.title}</p>
                      <p className="text-xs text-muted-foreground">{n.message}</p>
                      <p className="text-xs text-muted-foreground">{formatDateTime(n.createdAt)}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </DropdownMenuContent>
        </DropdownMenu>

        {/* User menu */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" className="flex items-center gap-2 px-2">
              <Avatar className="h-8 w-8">
                <AvatarImage src={getFileUrl(user?.photoUrl ?? null) || undefined} className="object-cover" />
                <AvatarFallback className="text-xs">{getInitials(user?.name ?? user?.email ?? '')}</AvatarFallback>
              </Avatar>
              <div className="hidden min-w-0 max-w-[10rem] text-left md:block">
                <p className="truncate text-sm font-medium leading-tight">{user?.name ?? user?.email}</p>
                <p className="truncate text-xs capitalize text-muted-foreground">{user?.role?.toLowerCase().replace(/_/g, ' ')}</p>
              </div>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuLabel>My Account</DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => navigate('/profile')}>
              <User className="mr-2 h-4 w-4" />
              Profile
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => navigate('/profile#password')}>
              <Lock className="mr-2 h-4 w-4" />
              Change Password
            </DropdownMenuItem>
            {/* The step-by-step user guide bundled with the app (public/guide) — always one click away */}
            <DropdownMenuItem onClick={() => window.open('/guide/index.html', '_blank', 'noopener')}>
              <BookOpen className="mr-2 h-4 w-4" />
              User guide
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem className="text-destructive" onClick={handleLogout}>
              <LogOut className="mr-2 h-4 w-4" />
              Logout
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  )
}
