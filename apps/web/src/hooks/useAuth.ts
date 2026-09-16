import { useCallback } from 'react'
import { useAuthStore } from '@/stores/auth.store'
import { authApi } from '@/lib/api'
import { queryClient } from '@/lib/queryClient'
import type { UserRole } from '@/types'

export function useAuth() {
  const { user, token, isAuthenticated, logout: storeLogout } = useAuthStore()

  const hasRole = (role: UserRole): boolean => user?.role === role

  const hasAnyRole = (...roles: UserRole[]): boolean => {
    if (!user) return false
    return roles.includes(user.role)
  }

  const logout = useCallback(async () => {
    try {
      await authApi.logout()
    } catch {
      // Server-side logout failed — still clear client state
    } finally {
      queryClient.clear()
      storeLogout()
    }
  }, [storeLogout])

  return {
    user,
    token,
    isAuthenticated,
    hasRole,
    hasAnyRole,
    logout,
  }
}
