/** Small building blocks of the CAM job screen: the step bar, a help tip, a titled panel, a collapsible section, an empty hint. */
import type { ReactNode } from 'react'
import { ChevronDown, CircleHelp } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { CAM_STEPS, type CamStep } from '@/lib/camWorkspace'
import { cn } from '@/lib/utils'

/** model -> setup -> operations -> code -> check; the current step is filled, the finished ones are ticked in the label */
export function StepBar({ step, onStep, badges }: { step: CamStep; onStep: (s: CamStep) => void; badges?: Partial<Record<CamStep, string | number>> }) {
  return (
    <nav aria-label="Steps" className="overflow-x-auto">
      <ol className="flex min-w-max gap-1 rounded-lg border bg-muted/40 p-1">
        {CAM_STEPS.map((s, i) => {
          const on = s.key === step
          return (
            <li key={s.key} className="flex-1">
              <button type="button" aria-current={on ? 'step' : undefined} title={s.help} onClick={() => onStep(s.key)}
                className={cn('flex min-h-11 w-full items-center justify-center gap-2 whitespace-nowrap rounded-md px-3 text-sm font-medium transition-colors',
                  on ? 'bg-primary text-primary-foreground shadow-sm' : 'text-muted-foreground hover:bg-background hover:text-foreground')}>
                <span className={cn('flex h-5 w-5 items-center justify-center rounded-full text-xs', on ? 'bg-primary-foreground/20' : 'bg-muted')}>{i + 1}</span>
                {s.label}
                {badges?.[s.key] !== undefined && <span className={cn('rounded-full px-1.5 text-xs', on ? 'bg-primary-foreground/20' : 'bg-muted')}>{badges[s.key]}</span>}
              </button>
            </li>
          )
        })}
      </ol>
    </nav>
  )
}

/** A small "?" that explains a term in one short line (hover, focus or tap) */
export function Help({ text }: { text: string }) {
  return (
    <TooltipProvider delayDuration={100}>
      <Tooltip>
        <TooltipTrigger asChild>
          <button type="button" aria-label={`Help: ${text}`} className="inline-flex h-5 w-5 items-center justify-center rounded-full text-muted-foreground hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">
            <CircleHelp className="h-4 w-4" />
          </button>
        </TooltipTrigger>
        <TooltipContent className="max-w-xs">{text}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}

/** A card with a title, an optional one-line explanation and an optional action at the right of the title */
export function Panel({ title, help, aside, children, className }: { title: string; help?: string; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn('min-w-0 rounded-lg border bg-card p-4', className)}>
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-sm font-semibold">{title}{help && <Help text={help} />}</h3>
        {aside}
      </div>
      {children}
    </section>
  )
}

/** A collapsed-by-default section for what is rarely needed */
export function Fold({ title, summary, defaultOpen, children, className }: { title: string; summary?: string; defaultOpen?: boolean; children: ReactNode; className?: string }) {
  return (
    <details open={defaultOpen} className={cn('group min-w-0 rounded-lg border bg-card', className)}>
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-4 py-2 text-sm font-semibold [&::-webkit-details-marker]:hidden">
        <span>{title}{summary && <span className="ml-2 text-xs font-normal text-muted-foreground">{summary}</span>}</span>
        <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
      </summary>
      <div className="border-t p-4">{children}</div>
    </details>
  )
}

/** An empty state: what is missing and the one next step */
export function Hint({ children }: { children: ReactNode }) {
  return <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">{children}</p>
}

export const SELECT = 'h-10 w-full rounded-md border border-input bg-background px-2 text-sm'
