import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

interface SectionCardProps {
  title: string
  description?: string
  /** Optional icon shown before the title */
  icon?: React.ElementType
  /** One small control or link at the right of the title (never a wall of buttons) */
  actions?: ReactNode
  children: ReactNode
  className?: string
  /** Content padding; "none" lets a table touch the edges */
  padding?: 'default' | 'none'
}

/**
 * The standard section of a page: a white card with a title row (title truncates, actions never wrap
 * over it) and generous padding. Use one per topic; do not nest cards.
 */
export function SectionCard({ title, description, icon: Icon, actions, children, className, padding = 'default' }: SectionCardProps) {
  return (
    <section className={cn('min-w-0 rounded-lg border border-border bg-card text-card-foreground', className)}>
      <header className="flex min-w-0 items-start justify-between gap-3 px-5 pt-4 pb-3">
        <div className="min-w-0">
          <h2 className="flex min-w-0 items-center gap-2 text-base font-semibold leading-snug tracking-tight">
            {Icon && <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
            <span className="min-w-0 truncate" title={title}>{title}</span>
          </h2>
          {description && <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>}
        </div>
        {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
      </header>
      <div className={cn('min-w-0', padding === 'default' && 'px-5 pb-5')}>{children}</div>
    </section>
  )
}
