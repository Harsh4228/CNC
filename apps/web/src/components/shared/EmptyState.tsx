import type { ReactNode } from 'react'
import { Inbox } from 'lucide-react'
import { cn } from '@/lib/utils'

interface EmptyStateProps {
  title: string
  /** One sentence: what goes here or how to fill it */
  description?: string
  icon?: React.ElementType
  /** At most one action (a Button) */
  action?: ReactNode
  className?: string
}

/** Icon + one sentence + one action. Used when a list, tab or panel has nothing to show yet. */
export function EmptyState({ title, description, icon: Icon = Inbox, action, className }: EmptyStateProps) {
  return (
    <div className={cn('flex min-w-0 flex-col items-center justify-center gap-2 px-4 py-10 text-center', className)}>
      <div className="flex h-11 w-11 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <Icon className="h-5 w-5" aria-hidden="true" />
      </div>
      <p className="text-sm font-medium text-foreground">{title}</p>
      {description && <p className="max-w-sm text-sm text-muted-foreground">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  )
}
