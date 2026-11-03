import { AlertCircle, RefreshCw } from 'lucide-react'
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
    <div role="alert" className={cn('flex flex-wrap items-center gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800', className)}>
      <AlertCircle className="h-5 w-5 shrink-0 text-red-700" />
      <div className="min-w-0 flex-1">
        <p className="font-semibold text-red-900">Could not load {what}</p>
        <p className="text-red-800">Check the connection and try again.</p>
      </div>
      <button
        type="button"
        disabled={retrying}
        onClick={onRetry}
        className="operator-choice flex h-11 items-center gap-1.5 rounded-xl border border-red-300 bg-card px-3 text-sm font-semibold text-red-800 hover:bg-red-100 disabled:opacity-50"
      >
        <RefreshCw className={cn('h-3.5 w-3.5', retrying && 'animate-spin')} />Try again
      </button>
    </div>
  )
}
