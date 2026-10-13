import { AlertCircle, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/**
 * A list / report that failed to load — said plainly with a retry, instead of a false "nothing here" empty state.
 */
export function LoadError({ what, onRetry, retrying, className }: {
  /** e.g. "material issues" → "Could not load material issues" */
  what: string
  onRetry: () => void
  retrying?: boolean
  className?: string
}) {
  return (
    <div className={cn('flex flex-wrap items-center gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800', className)}>
      <AlertCircle className="h-5 w-5 shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="font-semibold">Could not load {what}</p>
        <p>Check the connection and try again.</p>
      </div>
      <Button variant="outline" className="h-11" disabled={retrying} onClick={onRetry}>
        <RefreshCw className={cn('mr-2 h-4 w-4', retrying && 'animate-spin')} />Try again
      </Button>
    </div>
  )
}
