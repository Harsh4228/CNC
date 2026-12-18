import { cn } from '@/lib/utils'

type Tone = 'neutral' | 'success' | 'warning' | 'danger' | 'info'

const toneText: Record<Tone, string> = {
  neutral: 'text-foreground',
  success: 'text-emerald-700',
  warning: 'text-amber-700',
  danger: 'text-red-700',
  info: 'text-blue-700',
}

interface StatTileProps {
  label: string
  value: React.ReactNode
  /** Small unit or context after the value (kg, pcs, "of 12") */
  unit?: string
  hint?: string
  tone?: Tone
  className?: string
}

/** A key quantity: small label above, big number below. Labels wrap (never clipped); the value stays on one line. */
export function StatTile({ label, value, unit, hint, tone = 'neutral', className }: StatTileProps) {
  return (
    <div className={cn('min-w-0 rounded-lg border border-border bg-card px-4 py-3', className)}>
      <p className="text-xs font-medium text-muted-foreground [overflow-wrap:anywhere]">{label}</p>
      <p className={cn('mt-1 flex min-w-0 items-baseline gap-1 text-2xl font-semibold tabular-nums leading-tight', toneText[tone])}>
        <span className="min-w-0 truncate">{value}</span>
        {unit && <span className="shrink-0 text-sm font-normal text-muted-foreground">{unit}</span>}
      </p>
      {hint && <p className="mt-0.5 text-xs text-muted-foreground [overflow-wrap:anywhere]">{hint}</p>}
    </div>
  )
}
