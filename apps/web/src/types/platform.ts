// Types: Dashboards, reports and the SaaS / company records.

// ─── Dashboard & Reports ─────────────────────────────────────────────────────

export interface OEEData {
  date: string
  machineId?: string
  machineName?: string
  plannedHours: number
  runningHours: number
  availability: number
  performance: number
  quality: number
  oee: number
}

export interface Notification {
  id: string
  title: string
  message: string
  type: 'INFO' | 'WARNING' | 'ERROR' | 'SUCCESS'
  module?: string
  entityId?: string
  entityType?: string
  isRead: boolean
  createdAt: string
  link?: string
}

// ─── SaaS / Multi-tenant ─────────────────────────────────────────────────────

export interface Tenant {
  id: string
  name: string
  slug: string
  logoUrl?: string
  plan: 'STARTER' | 'PROFESSIONAL' | 'ENTERPRISE'
  isActive: boolean
  settings?: TenantSettings
}

export interface TenantSettings {
  currency: string
  dateFormat: string
  timezone: string
  logoUrl?: string
  primaryColor?: string
  modulesEnabled: string[]
}

export interface AuditLog {
  id: string
  userId: string
  action: string
  entityType: string
  entityId: string
  oldValuesJson?: Record<string, unknown>
  newValuesJson?: Record<string, unknown>
  ipAddress?: string
  createdAt: string
}
