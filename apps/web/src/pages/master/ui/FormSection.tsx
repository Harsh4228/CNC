// A titled group of fields for the long master forms: heading, one plain line of help, then a two-column grid.
// Local to the master screens (the shared FormPage supplies the sticky Cancel / Save bar around it).
import type { ReactNode } from 'react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { cn } from '@/lib/utils'

export function FormSection({ title, hint, children, columns = 2, className }: {
  title: string
  /** One line: what this group is for */
  hint?: string
  children: ReactNode
  /** 1 for wide content (tables, pickers), 2 for ordinary fields */
  columns?: 1 | 2
  className?: string
}) {
  return (
    <Card className={className}>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">{title}</CardTitle>
        {hint && <CardDescription>{hint}</CardDescription>}
      </CardHeader>
      <CardContent>
        <div className={cn('grid grid-cols-1 gap-4', columns === 2 && 'md:grid-cols-2')}>{children}</div>
      </CardContent>
    </Card>
  )
}
