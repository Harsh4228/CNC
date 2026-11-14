import { Navigate, useLocation } from 'react-router-dom'
import { useAuth } from '@/hooks/useAuth'
import { usePermissions, isHiddenPath } from '@/hooks/usePermissions'
import type { UserRole } from '@/types'

interface ProtectedRouteProps {
  children: React.ReactNode
  /** Roles that are allowed. If omitted, any authenticated user is allowed. */
  roles?: UserRole[]
  /** Module key for permission check (from usePermissions). */
  module?: string
  /** Where to redirect if access is denied. Defaults to /403. */
  redirectTo?: string
}

/**
 * Wraps a route element to enforce:
 * 1. Authentication — unauthenticated users → /login
 * 2. Role access   — wrong role → /403 (or custom redirectTo)
 * 3. Module access — canAccess(module) → /403
 */
export function ProtectedRoute({
  children,
  roles,
  module,
  redirectTo = '/403',
}: ProtectedRouteProps) {
  const { isAuthenticated, user } = useAuth()
  const { canAccess } = usePermissions()
  const location = useLocation()

  if (!isAuthenticated) {
    // Shopfloor routes belong to the tablet — send expired/unauthenticated sessions to tablet login
    const toLogin = location.pathname.startsWith('/shopfloor') ? '/t/login' : '/login'
    return <Navigate to={toLogin} state={{ from: location }} replace />
  }

  // Still on an initial password (new account / reset by HR): only the set-password screen is allowed
  if (user?.mustChangePassword) {
    return <Navigate to="/change-password" replace />
  }

  if (roles && user && !roles.includes(user.role)) {
    return <Navigate to={redirectTo} replace />
  }

  if (module && !canAccess(module)) {
    return <Navigate to={redirectTo} replace />
  }

  // A screen of a feature the company does not have (switched off by the super admin)
  if (isHiddenPath(user?.company?.hiddenPaths, location.pathname)) {
    return <Navigate to={redirectTo} replace />
  }

  return <>{children}</>
}
