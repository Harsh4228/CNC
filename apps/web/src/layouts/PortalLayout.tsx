import { Outlet, Navigate, useNavigate } from 'react-router-dom'
import { useAuth } from '@/hooks/useAuth'
import { Button } from '@/components/ui/button'
import { LogOut } from 'lucide-react'
import { BrandLogo } from '@/components/shared/BrandLogo'

export function PortalLayout() {
  const { user, logout } = useAuth()
  const navigate = useNavigate()

  const handleLogout = () => {
    logout()
    navigate('/portal/login')
  }

  return (
    <div className="min-h-screen bg-gray-50">
      <header className="bg-white border-b shadow-sm">
        <div className="max-w-5xl mx-auto flex items-center justify-between px-6 py-4">
          <div className="flex items-center gap-4">
            <BrandLogo className="h-11" />
            <span className="h-9 w-px bg-slate-200" />
            <div>
              <p className="font-bold text-lg">Customer Portal</p>
              <p className="text-xs text-muted-foreground">Order Tracking</p>
            </div>
          </div>
          {user && (
            <div className="flex items-center gap-4">
              <p className="text-sm font-medium">{user.email}</p>
              <Button variant="outline" size="sm" onClick={handleLogout}>
                <LogOut className="mr-2 h-4 w-4" />
                Logout
              </Button>
            </div>
          )}
        </div>
      </header>
      <main className="max-w-5xl mx-auto px-6 py-8">
        <Outlet />
      </main>
    </div>
  )
}
