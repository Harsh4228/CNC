import { Check } from 'lucide-react'
import { cn } from '@/lib/utils'

export interface StepperStep {
  key: string
  label: string
  /** Optional short second line */
  hint?: string
}

interface StepperProps {
  steps: StepperStep[]
  /** key of the current step */
  current: string
  /** Called when a step is clicked; omit for a read-only indicator */
  onSelect?: (key: string) => void
  className?: string
}

/**
 * Horizontal step indicator. Labels truncate with the full text on hover (never overflow their box); on
 * narrow screens the row scrolls sideways instead of squeezing steps.
 */
export function Stepper({ steps, current, onSelect, className }: StepperProps) {
  const at = Math.max(0, steps.findIndex((s) => s.key === current))
  return (
    <nav aria-label="Steps" className={cn('min-w-0 max-w-full overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden', className)}>
      <ol className="flex min-w-max items-center gap-2">
        {steps.map((s, i) => {
          const state = i < at ? 'done' : i === at ? 'current' : 'todo'
          const body = (
            <>
              <span className={cn(
                'flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold',
                state === 'done' && 'bg-primary text-primary-foreground',
                state === 'current' && 'border-2 border-primary text-primary',
                state === 'todo' && 'border border-border text-muted-foreground',
              )}>
                {state === 'done' ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : i + 1}
              </span>
              <span className="min-w-0 text-left">
                <span className={cn('block max-w-[10rem] truncate text-sm', state === 'current' ? 'font-semibold text-foreground' : 'text-muted-foreground')}>{s.label}</span>
                {s.hint && <span className="block max-w-[10rem] truncate text-xs text-muted-foreground">{s.hint}</span>}
              </span>
            </>
          )
          return (
            <li key={s.key} className="flex items-center gap-2">
              {onSelect ? (
                <button type="button" title={s.label} aria-current={state === 'current' ? 'step' : undefined} onClick={() => onSelect(s.key)}
                  className="flex items-center gap-2 rounded-md px-1.5 py-1 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{body}</button>
              ) : (
                <div title={s.label} aria-current={state === 'current' ? 'step' : undefined} className="flex items-center gap-2 px-1.5 py-1">{body}</div>
              )}
              {i < steps.length - 1 && <span className="h-px w-6 shrink-0 bg-border" aria-hidden="true" />}
            </li>
          )
        })}
      </ol>
    </nav>
  )
}
