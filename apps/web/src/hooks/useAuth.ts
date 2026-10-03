import { useCallback } from 'react'
import { useAuthStore } from '@/stores/auth.store'
import { logout as endSession } from '@/lib/session'
import type { UserRole } from '@/types'

export function useAuth() {
  const { user, accessToken, isAuthenticated } = useAuthStore()

  const hasRole = (role: UserRole): boolean => user?.role === role

  const hasAnyRole = (...roles: UserRole[]): boolean => {
    if (!user) return false
    return roles.includes(user.role)
  }

  /** Ends the session on the server and in every tab, then opens the login page. */
  const logout = useCallback(() => endSession(), [])

  return {
    user,
    token: accessToken,
    isAuthenticated,
    hasRole,
    hasAnyRole,
    logout,
  }
}
