export interface AuditLogParams {
  page?: number
  pageSize?: number
  search?: string
  entityType?: string
  action?: string
  userId?: string
  from?: Date
  to?: Date
}

export const ENABLED_MODULES_KEY = 'ENABLED_MODULES'
