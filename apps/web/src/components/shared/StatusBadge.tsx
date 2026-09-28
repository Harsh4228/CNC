import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'

interface StatusBadgeProps {
  status: string
  className?: string
}

const statusConfig: Record<string, { label: string; className: string }> = {
  // Green - good states
  OPEN: { label: 'Open', className: 'bg-green-100 text-green-800 border-green-200' },
  AVAILABLE: { label: 'Available', className: 'bg-green-100 text-green-800 border-green-200' },
  VALID: { label: 'Valid', className: 'bg-green-100 text-green-800 border-green-200' },
  ACTIVE: { label: 'Active', className: 'bg-green-100 text-green-800 border-green-200' },
  PASSED: { label: 'Passed', className: 'bg-green-100 text-green-800 border-green-200' },
  CONFIRMED: { label: 'Confirmed', className: 'bg-green-100 text-green-800 border-green-200' },
  RESOLVED: { label: 'Resolved', className: 'bg-green-100 text-green-800 border-green-200' },
  APPROVED: { label: 'Approved', className: 'bg-green-100 text-green-800 border-green-200' },
  OK: { label: 'OK', className: 'bg-green-100 text-green-800 border-green-200' },

  // Blue - in progress
  IN_PROGRESS: { label: 'In Progress', className: 'bg-blue-100 text-blue-800 border-blue-200' },
  RUNNING: { label: 'Running', className: 'bg-blue-100 text-blue-800 border-blue-200' },
  IN_PRODUCTION: { label: 'In Production', className: 'bg-blue-100 text-blue-800 border-blue-200' },
  RELEASED: { label: 'Released', className: 'bg-blue-100 text-blue-800 border-blue-200' },
  IN_CALIBRATION: { label: 'In Calibration', className: 'bg-blue-100 text-blue-800 border-blue-200' },
  SENT: { label: 'Sent', className: 'bg-blue-100 text-blue-800 border-blue-200' },
  INVESTIGATING: { label: 'Investigating', className: 'bg-blue-100 text-blue-800 border-blue-200' },
  ASSIGNED: { label: 'Assigned', className: 'bg-blue-100 text-blue-800 border-blue-200' },
  QUOTED: { label: 'Quoted', className: 'bg-blue-100 text-blue-800 border-blue-200' },

  // Yellow - warnings / hold
  PAUSED: { label: 'Paused', className: 'bg-yellow-100 text-yellow-800 border-yellow-200' },
  ON_HOLD: { label: 'On Hold', className: 'bg-yellow-100 text-yellow-800 border-yellow-200' },
  DUE_SOON: { label: 'Due Soon', className: 'bg-yellow-100 text-yellow-800 border-yellow-200' },
  EXPIRING_SOON: { label: 'Expiring Soon', className: 'bg-yellow-100 text-yellow-800 border-yellow-200' },
  DRAFT: { label: 'Draft', className: 'bg-yellow-100 text-yellow-800 border-yellow-200' },
  CALCULATED: { label: 'Calculated', className: 'bg-yellow-100 text-yellow-800 border-yellow-200' },
  PARTIAL: { label: 'Partial', className: 'bg-yellow-100 text-yellow-800 border-yellow-200' },

  // Gray - completed / closed
  COMPLETED: { label: 'Completed', className: 'bg-gray-100 text-gray-700 border-gray-200' },
  CLOSED: { label: 'Closed', className: 'bg-gray-100 text-gray-700 border-gray-200' },
  PAID: { label: 'Paid', className: 'bg-gray-100 text-gray-700 border-gray-200' },
  DISPATCHED: { label: 'Dispatched', className: 'bg-gray-100 text-gray-700 border-gray-200' },
  INVOICED: { label: 'Invoiced', className: 'bg-gray-100 text-gray-700 border-gray-200' },
  DISPOSITIONED: { label: 'Dispositioned', className: 'bg-gray-100 text-gray-700 border-gray-200' },
  EXPIRED: { label: 'Expired', className: 'bg-gray-100 text-gray-700 border-gray-200' },
  SUPERSEDED: { label: 'Superseded', className: 'bg-gray-100 text-gray-500 border-gray-200' },

  // Red - errors / critical
  BREAKDOWN: { label: 'Breakdown', className: 'bg-red-100 text-red-800 border-red-200' },
  REJECTED: { label: 'Rejected', className: 'bg-red-100 text-red-800 border-red-200' },
  OVERDUE: { label: 'Overdue', className: 'bg-red-100 text-red-800 border-red-200' },
  CRITICAL: { label: 'Critical', className: 'bg-red-100 text-red-800 border-red-200' },
  FAILED: { label: 'Failed', className: 'bg-red-100 text-red-800 border-red-200' },
  CANCELLED: { label: 'Cancelled', className: 'bg-red-100 text-red-800 border-red-200' },
  OUT: { label: 'Out of Stock', className: 'bg-red-100 text-red-800 border-red-200' },

  // Orange - pending
  PENDING: { label: 'Pending', className: 'bg-orange-100 text-orange-800 border-orange-200' },
  PLANNED: { label: 'Planned', className: 'bg-orange-100 text-orange-800 border-orange-200' },
  REPORTED: { label: 'Reported', className: 'bg-orange-100 text-orange-800 border-orange-200' },
  LOW: { label: 'Low', className: 'bg-orange-100 text-orange-800 border-orange-200' },
  ACCEPTED: { label: 'Accepted', className: 'bg-orange-100 text-orange-800 border-orange-200' },
}

export function StatusBadge({ status, className }: StatusBadgeProps) {
  const config = statusConfig[status] || { label: status, className: 'bg-gray-100 text-gray-700' }
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold',
        config.className,
        className
      )}
    >
      {config.label}
    </span>
  )
}
