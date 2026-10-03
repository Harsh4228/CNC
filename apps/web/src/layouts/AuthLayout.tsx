import { Outlet, Navigate, useLocation } from 'react-router-dom'
import { useAuth } from '@/hooks/useAuth'
import { homePathFor } from '@/hooks/usePermissions'

const CHANGE_PASSWORD = '/change-password'

export function AuthLayout() {
  const { isAuthenticated, user } = useAuth()
  const { pathname } = useLocation()
  const onChangePassword = pathname === CHANGE_PASSWORD

  if (isAuthenticated && user) {
    // Initial password: the set-password screen is the only page (and it must not bounce to the dashboard,
    // whose guard would send the user straight back here)
    if (user.mustChangePassword) {
      if (!onChangePassword) return <Navigate to={CHANGE_PASSWORD} replace />
    } else {
      if (user.role === 'OPERATOR') return <Navigate to="/shopfloor" replace />
      if (user.role === 'CUSTOMER') return <Navigate to="/portal/orders" replace />
      return <Navigate to={homePathFor(user)} replace />
    }
  } else if (onChangePassword) {
    return <Navigate to="/login" replace />
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-slate-100 to-slate-200">
      <Outlet />
    </div>
  )
}
