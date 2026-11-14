import { useState } from 'react'
import { AlertTriangle, Clock, X } from 'lucide-react'
import { useAuth } from '@/hooks/useAuth'
import { cn } from '@/lib/utils'

const DISMISS_KEY = 'cnc-plan-banner-dismissed'
const WARN_DAYS = 7

/**
 * The company's plan state above every screen: read-only once its trial / paid period has ended (everything can
 * still be seen), and a reminder in its last week. The super admin sets the period (Company → Plan).
 */
export function PlanBanner({ className }: { className?: string }) {
  const { user } = useAuth()
  const company = user?.company
  const [dismissed, setDismissed] = useState(() => {
    try { return sessionStorage.getItem(DISMISS_KEY) === '1' } catch { return false }
  })
  if (!company) return null

  const word = company.plan === 'TRIAL' ? 'free trial' : 'plan'
  if (company.readOnly) {
    return (
      <div role="alert" className={cn('flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive', className)}>
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
        <p>
          <span className="font-medium">Your {word} has ended.</span>{' '}
          Everything stays visible, but nothing can be changed until it is renewed. Contact us to keep your workspace running.
        </p>
      </div>
    )
  }

  if (!company.accessEndsAt || dismissed) return null
  const days = Math.ceil((new Date(company.accessEndsAt).getTime() - Date.now()) / 86_400_000)
  if (days > WARN_DAYS) return null
  const when = new Date(company.accessEndsAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
  return (
    <div role="status" className={cn('flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300', className)}>
      <Clock className="mt-0.5 h-4 w-4 shrink-0" />
      <p className="flex-1">
        Your {word} ends {days <= 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`} ({when}). Contact us to continue without interruption.
      </p>
      <button
        type="button"
        aria-label="Hide until next sign-in"
        className="rounded p-0.5 hover:bg-amber-500/20"
        onClick={() => {
          setDismissed(true)
          try { sessionStorage.setItem(DISMISS_KEY, '1') } catch { /* */ }
        }}
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  )
}
