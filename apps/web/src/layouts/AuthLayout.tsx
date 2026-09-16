import { Outlet, Navigate } from 'react-router-dom'
import { useAuth } from '@/hooks/useAuth'

export function AuthLayout() {
  const { isAuthenticated, user } = useAuth()

  if (isAuthenticated && user) {
    if (user.role === 'OPERATOR') return <Navigate to="/shopfloor" replace />
    if (user.role === 'CUSTOMER') return <Navigate to="/portal/orders" replace />
    return <Navigate to="/dashboard" replace />
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-slate-100 to-slate-200">
      <Outlet />
    </div>
  )
}
