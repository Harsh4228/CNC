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
  RUNNING: { label: 'Running', className: 'bg-emerald-100 text-emerald-800 border-emerald-200' },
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
  ISSUED: { label: 'Issued', className: 'bg-blue-100 text-blue-800 border-blue-200' },
  AWARDED: { label: 'Awarded', className: 'bg-emerald-100 text-emerald-800 border-emerald-200' },
  AWAITING_DECISION: { label: 'Waiting for decision', className: 'bg-amber-100 text-amber-900 border-amber-200' },
  NOT_SENT: { label: 'Not sent', className: 'bg-muted text-muted-foreground border-border' },
  SENDING: { label: 'Sending', className: 'bg-orange-100 text-orange-800 border-orange-200' },
  CALCULATED: { label: 'Calculated', className: 'bg-yellow-100 text-yellow-800 border-yellow-200' },
  PARTIAL: { label: 'Partial', className: 'bg-yellow-100 text-yellow-800 border-yellow-200' },

  // Pieces and stock lots (Quality → Production Check and Stock Check)
  IN_PROCESS: { label: 'Working', className: 'bg-blue-100 text-blue-800 border-blue-200' },
  QUEUED: { label: 'Waiting', className: 'bg-muted text-muted-foreground border-border' },
  REWORK: { label: 'Rework', className: 'bg-amber-100 text-amber-900 border-amber-200' },
  AT_VENDOR: { label: 'At vendor', className: 'bg-violet-100 text-violet-800 border-violet-200' },
  QUARANTINE: { label: 'On hold', className: 'bg-yellow-100 text-yellow-800 border-yellow-200' },
  DEPLETED: { label: 'Used up', className: 'bg-muted text-muted-foreground border-border' },

  // Gray - completed / closed
  COMPLETED: { label: 'Completed', className: 'bg-muted text-muted-foreground border-border' },
  CLOSED: { label: 'Closed', className: 'bg-muted text-muted-foreground border-border' },
  PAID: { label: 'Paid', className: 'bg-muted text-muted-foreground border-border' },
  DISPATCHED: { label: 'Dispatched', className: 'bg-muted text-muted-foreground border-border' },
  RETURNED: { label: 'Returned', className: 'bg-violet-100 text-violet-800 border-violet-200' },
  INVOICED: { label: 'Invoiced', className: 'bg-muted text-muted-foreground border-border' },
  DISPOSITIONED: { label: 'Dispositioned', className: 'bg-muted text-muted-foreground border-border' },
  EXPIRED: { label: 'Expired', className: 'bg-muted text-muted-foreground border-border' },
  SUPERSEDED: { label: 'Superseded', className: 'bg-muted text-muted-foreground border-border' },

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
  // Quote requests from chat (and quote outcomes)
  RECEIVED: { label: 'Received', className: 'bg-orange-100 text-orange-800 border-orange-200' },
  NEED_INFO: { label: 'Needs info', className: 'bg-orange-100 text-orange-800 border-orange-200' },
  WON: { label: 'Won', className: 'bg-green-100 text-green-800 border-green-200' },
  LOST: { label: 'Lost', className: 'bg-red-100 text-red-800 border-red-200' },

  // Vendor types
  MATERIAL: { label: 'Material', className: 'bg-blue-100 text-blue-800 border-blue-200' },
  SERVICE: { label: 'Service', className: 'bg-purple-100 text-purple-800 border-purple-200' },
  BOTH: { label: 'Material & Service', className: 'bg-teal-100 text-teal-800 border-teal-200' },

  // Material types
  RAW_MATERIAL: { label: 'Raw Material', className: 'bg-muted text-foreground border-border' },
  CONSUMABLE: { label: 'Consumable', className: 'bg-orange-100 text-orange-800 border-orange-200' },
  SPARE_PART: { label: 'Spare Part', className: 'bg-indigo-100 text-indigo-800 border-indigo-200' },

  // Ownership
  OWN: { label: 'Own', className: 'bg-green-100 text-green-800 border-green-200' },
  CUSTOMER: { label: 'Customer', className: 'bg-blue-100 text-blue-800 border-blue-200' },

  // Item types
  IN_HOUSE: { label: 'In-House', className: 'bg-green-100 text-green-800 border-green-200' },
  JOB_WORK: { label: 'Job Work', className: 'bg-purple-100 text-purple-800 border-purple-200' },

  // Machine types
  VMC: { label: 'VMC', className: 'bg-blue-100 text-blue-800 border-blue-200' },
  HMC: { label: 'HMC', className: 'bg-indigo-100 text-indigo-800 border-indigo-200' },
  LATHE: { label: 'Lathe', className: 'bg-cyan-100 text-cyan-800 border-cyan-200' },
  TURNING_CENTER: { label: 'Turning Center', className: 'bg-teal-100 text-teal-800 border-teal-200' },
  GRINDING: { label: 'Grinding', className: 'bg-muted text-foreground border-border' },
  INSPECTION: { label: 'Inspection', className: 'bg-violet-100 text-violet-800 border-violet-200' },

  // Machine status
  // Machines: idle or stopped red (running is green)
  IDLE: { label: 'Idle', className: 'bg-red-100 text-red-800 border-red-200' },
  MAINTENANCE: { label: 'Maintenance', className: 'bg-red-100 text-red-800 border-red-200' },
  OFFLINE: { label: 'Offline', className: 'bg-red-50 text-red-700 border-red-200' },

  // Toolroom fixture
  DIE: { label: 'Die', className: 'bg-muted text-foreground border-border' },
  MOLD: { label: 'Mold', className: 'bg-blue-100 text-blue-800 border-blue-200' },
  FIXTURE: { label: 'Fixture', className: 'bg-teal-100 text-teal-800 border-teal-200' },
  JIG: { label: 'Jig', className: 'bg-indigo-100 text-indigo-800 border-indigo-200' },

  // Priority
  URGENT: { label: 'Urgent', className: 'bg-red-100 text-red-800 border-red-200' },
  HIGH: { label: 'High', className: 'bg-orange-100 text-orange-800 border-orange-200' },
  NORMAL: { label: 'Normal', className: 'bg-blue-100 text-blue-800 border-blue-200' },
}

/** The colours of a status (for a box or a chip that must match its badge) */
export const statusTone = (status: string) => statusConfig[status]?.className ?? 'bg-muted text-muted-foreground border-border'

export function StatusBadge({ status, className }: StatusBadgeProps) {
  const config = statusConfig[status] || { label: status, className: 'bg-muted text-muted-foreground' }
  return (
    <span
      key={status}
      className={cn(
        'app-state-enter inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-semibold transition-colors duration-200 ease-out motion-reduce:transition-none',
        config.className,
        className
      )}
    >
      {config.label}
    </span>
  )
}

/** Star rating for vendor/supplier quality scores (1–5). Replaces the inline StarRating defined in Vendors.tsx, VendorDetail.tsx, procurement/Vendors.tsx */
export function StarRating({ value, max = 5 }: { value?: number | null; max?: number }) {
  if (!value) return <span className="text-muted-foreground text-sm">—</span>
  return (
    <span className="flex items-center gap-0.5">
      {Array.from({ length: max }).map((_, i) => (
        <svg
          key={i}
          className={`h-3.5 w-3.5 ${i < value ? 'fill-amber-400 text-amber-400' : 'fill-none text-muted-foreground/30'}`}
          viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}
        >
          <path strokeLinecap="round" strokeLinejoin="round"
            d="M11.48 3.499a.562.562 0 011.04 0l2.125 5.111a.563.563 0 00.475.345l5.518.442c.499.04.701.663.321.988l-4.204 3.602a.563.563 0 00-.182.557l1.285 5.385a.562.562 0 01-.84.61l-4.725-2.885a.563.563 0 00-.586 0L6.982 20.54a.562.562 0 01-.84-.61l1.285-5.386a.562.562 0 00-.182-.557l-4.204-3.602a.562.562 0 01.321-.988l5.518-.442a.563.563 0 00.475-.345L11.48 3.5z"
          />
        </svg>
      ))}
    </span>
  )
}

/** Phone number as a clickable tel: link. Replaces inline implementations in Vendors.tsx, Customers.tsx, VendorDetail.tsx, CustomerDetail.tsx */
export function PhoneLink({ phone }: { phone?: string | null }) {
  if (!phone) return <span className="text-muted-foreground">—</span>
  return (
    <a href={`tel:${phone}`} onClick={(e) => e.stopPropagation()}
      className="flex items-center gap-1.5 text-primary hover:underline text-sm"
    >
      <svg className="h-3.5 w-3.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 6.75c0 8.284 6.716 15 15 15h2.25a2.25 2.25 0 002.25-2.25v-1.372c0-.516-.351-.966-.852-1.091l-4.423-1.106c-.44-.11-.902.055-1.173.417l-.97 1.293c-.282.376-.769.542-1.21.38a12.035 12.035 0 01-7.143-7.143c-.162-.441.004-.928.38-1.21l1.293-.97c.363-.271.527-.734.417-1.173L6.963 3.102a1.125 1.125 0 00-1.091-.852H4.5A2.25 2.25 0 002.25 6.75z" />
      </svg>
      {phone}
    </a>
  )
}

/** Email address as a clickable mailto: link. Replaces inline implementations in Vendors.tsx, Customers.tsx, VendorDetail.tsx, CustomerDetail.tsx */
export function EmailLink({ email }: { email?: string | null }) {
  if (!email) return <span className="text-muted-foreground">—</span>
  return (
    // An address is one long word: cut it with "…" inside its column (full address on hover) instead of
    // letting it run over the next column
    <a href={`mailto:${email}`} onClick={(e) => e.stopPropagation()} title={email}
      className="flex min-w-0 max-w-full items-center gap-1.5 text-primary hover:underline text-sm"
    >
      <svg className="h-3.5 w-3.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M21.75 6.75v10.5a2.25 2.25 0 01-2.25 2.25h-15a2.25 2.25 0 01-2.25-2.25V6.75m19.5 0A2.25 2.25 0 0019.5 4.5h-15a2.25 2.25 0 00-2.25 2.25m19.5 0v.243a2.25 2.25 0 01-1.07 1.916l-7.5 4.615a2.25 2.25 0 01-2.36 0L3.32 8.91a2.25 2.25 0 01-1.07-1.916V6.75" />
      </svg>
      <span className="min-w-0 truncate">{email}</span>
    </a>
  )
}
