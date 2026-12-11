import { Badge } from '@/components/ui/badge'
import type { TenantStatus } from '@/lib/platformApi'

const STATUS: Record<TenantStatus, { label: string; variant: 'success' | 'warning' | 'info' | 'error' | 'secondary' | 'outline' }> = {
  PENDING: { label: 'Waiting for approval', variant: 'warning' },
  PROVISIONING: { label: 'Setting up…', variant: 'info' },
  ACTIVE: { label: 'Active', variant: 'success' },
  SUSPENDED: { label: 'Suspended', variant: 'error' },
  REJECTED: { label: 'Rejected', variant: 'secondary' },
  FAILED: { label: 'Set-up failed', variant: 'error' },
}

export const statusLabel = (s: TenantStatus) => STATUS[s].label

export function StatusBadge({ status }: { status: TenantStatus }) {
  const s = STATUS[status]
  return <Badge variant={s.variant}>{s.label}</Badge>
}

export const fmtDate = (iso: string | null | undefined, withTime = false) => {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleString(undefined, withTime
    ? { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }
    : { day: 'numeric', month: 'short', year: 'numeric' })
}

/** "Ends in 5 days" / "Ended 3 days ago" / "No end date" */
export const periodText = (iso: string | null) => {
  if (!iso) return 'No end date'
  const days = Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000)
  if (days < 0) return `Ended ${-days} day${days === -1 ? '' : 's'} ago`
  if (days === 0) return 'Ends today'
  return `Ends in ${days} day${days === 1 ? '' : 's'}`
}

/** Platform audit actions in words */
export const ACTION_LABELS: Record<string, string> = {
  TENANT_SIGNUP: 'Signed up',
  AI_PRICE_CHANGED: 'AI price changed', AI_PRICE_ADDED: 'AI model added', AI_PRICE_REMOVED: 'AI model removed',
  AI_RATE_CHANGED: 'AI USD→₹ rate changed', AI_COMPANY_BILLING_CHANGED: 'Company AI billing changed',
  TENANT_APPROVED: 'Approved',
  TENANT_PROVISIONED: 'Workspace ready',
  TENANT_PROVISION_FAILED: 'Set-up failed',
  TENANT_REJECTED: 'Rejected',
  TENANT_SUSPENDED: 'Suspended',
  TENANT_REACTIVATED: 'Re-activated',
  TENANT_UPDATED: 'Plan / details changed',
  TENANT_ADMIN_PASSWORD_RESET: 'Admin password reset',
  TENANT_DELETED: 'Deleted',
  TENANT_ADOPTED: 'Registered (existing database)',
  ADMIN_LOGIN: 'Super admin signed in',
  ADMIN_LOGIN_FAILED: 'Failed super admin sign-in',
  ADMIN_CREATED: 'Super admin added',
  ADMIN_ACTIVATED: 'Super admin activated',
  ADMIN_DEACTIVATED: 'Super admin deactivated',
  ADMIN_PASSWORD_CHANGED: 'Super admin password changed',
}
