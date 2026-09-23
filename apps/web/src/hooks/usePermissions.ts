import { useAuth } from './useAuth'
import type { UserRole } from '@/types'

const MODULE_PERMISSIONS: Record<string, UserRole[]> = {
  admin: ['ADMIN'],
  dashboard: ['ADMIN', 'MANAGER', 'FINANCE', 'HR', 'SAFETY'],
  'dashboard/owner': ['ADMIN', 'MANAGER'],
  'master/customers': ['ADMIN', 'MANAGER', 'FINANCE'],
  'master/vendors': ['ADMIN', 'MANAGER', 'STORE_KEEPER'],
  'master/employees': ['ADMIN', 'MANAGER', 'HR'],
  'master/machines': ['ADMIN', 'MANAGER', 'OPERATOR', 'FINANCE'],
  'master/cost-heads': ['ADMIN', 'MANAGER', 'FINANCE'],
  'master/items': ['ADMIN', 'MANAGER'],
  'master/operations': ['ADMIN', 'MANAGER'],
  'master/routings': ['ADMIN', 'MANAGER'],
  'master/materials': ['ADMIN', 'MANAGER', 'STORE_KEEPER'],
  'master/tools': ['ADMIN', 'MANAGER', 'OPERATOR'],
  'master/gauges': ['ADMIN', 'MANAGER', 'QUALITY'],
  sales: ['ADMIN', 'MANAGER', 'FINANCE'],
  engineering: ['ADMIN', 'MANAGER'],
  procurement: ['ADMIN', 'MANAGER', 'STORE_KEEPER'],
  stores: ['ADMIN', 'MANAGER', 'STORE_KEEPER'],
  production: ['ADMIN', 'MANAGER', 'OPERATOR'],
  quality: ['ADMIN', 'MANAGER', 'QUALITY'],
  toolroom: ['ADMIN', 'MANAGER', 'OPERATOR', 'QUALITY'],
  maintenance: ['ADMIN', 'MANAGER'],
  dispatch: ['ADMIN', 'MANAGER', 'FINANCE'],
  finance: ['ADMIN', 'MANAGER', 'FINANCE'],
  hr: ['ADMIN', 'MANAGER', 'HR'],
  safety: ['ADMIN', 'MANAGER', 'SAFETY'],
  reports: ['ADMIN', 'MANAGER', 'FINANCE'],
  shopfloor: ['ADMIN', 'MANAGER', 'OPERATOR'],
}

const EDIT_PERMISSIONS: Record<string, UserRole[]> = {
  admin: ['ADMIN'],
  dashboard: [],
  'master/customers': ['ADMIN', 'MANAGER'],
  'master/vendors': ['ADMIN', 'MANAGER'],
  'master/employees': ['ADMIN', 'HR'],
  'master/machines': ['ADMIN', 'MANAGER'],
  'master/cost-heads': ['ADMIN', 'MANAGER'],
  'master/items': ['ADMIN', 'MANAGER'],
  'master/operations': ['ADMIN', 'MANAGER'],
  'master/routings': ['ADMIN', 'MANAGER'],
  'master/materials': ['ADMIN', 'MANAGER'],
  'master/tools': ['ADMIN', 'MANAGER'],
  'master/gauges': ['ADMIN', 'QUALITY'],
  sales: ['ADMIN', 'MANAGER'],
  engineering: ['ADMIN', 'MANAGER'],
  procurement: ['ADMIN', 'MANAGER', 'STORE_KEEPER'],
  stores: ['ADMIN', 'MANAGER', 'STORE_KEEPER'],
  production: ['ADMIN', 'MANAGER'],
  quality: ['ADMIN', 'MANAGER', 'QUALITY'],
  toolroom: ['ADMIN', 'MANAGER'],
  maintenance: ['ADMIN', 'MANAGER'],
  dispatch: ['ADMIN', 'MANAGER', 'FINANCE'],
  finance: ['ADMIN', 'FINANCE'],
  hr: ['ADMIN', 'HR'],
  safety: ['ADMIN', 'SAFETY'],
  reports: [],
}

export function usePermissions() {
  const { user } = useAuth()

  const canAccess = (module: string): boolean => {
    if (!user) return false
    if (user.role === 'ADMIN') return true
    const allowed = MODULE_PERMISSIONS[module]
    if (!allowed) return true // default allow
    return allowed.includes(user.role)
  }

  const canEdit = (module: string): boolean => {
    if (!user) return false
    if (user.role === 'ADMIN') return true
    const allowed = EDIT_PERMISSIONS[module]
    if (!allowed) return false
    return allowed.includes(user.role)
  }

  return {
    canAccess,
    canEdit,
    isAdmin: user?.role === 'ADMIN',
    isManager: user?.role === 'MANAGER',
    isOperator: user?.role === 'OPERATOR',
    isQuality: user?.role === 'QUALITY',
    isFinance: user?.role === 'FINANCE',
    isHR: user?.role === 'HR',
    isSafety: user?.role === 'SAFETY',
    isStoreKeeper: user?.role === 'STORE_KEEPER',
  }
}
