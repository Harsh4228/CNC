import { LucideIcon, TrendingDown, TrendingUp } from 'lucide-react'
import { cn } from '@/lib/utils'

interface KPICardProps {
  title: string
  value: string | number
  unit?: string
  icon: LucideIcon
  trend?: { value: number; direction: 'up' | 'down' }
  color?: 'blue' | 'green' | 'yellow' | 'red' | 'purple' | 'orange'
  description?: string
}

const colorMap: Record<string, { border: string; iconBg: string; iconColor: string }> = {
  blue:   { border: 'border-l-2 border-l-blue-500',    iconBg: 'bg-blue-50',    iconColor: 'text-blue-600' },
  green:  { border: 'border-l-2 border-l-emerald-500', iconBg: 'bg-emerald-50', iconColor: 'text-emerald-600' },
  yellow: { border: 'border-l-2 border-l-amber-500',   iconBg: 'bg-amber-50',   iconColor: 'text-amber-600' },
  red:    { border: 'border-l-2 border-l-red-500',     iconBg: 'bg-red-50',     iconColor: 'text-red-600' },
  purple: { border: 'border-l-2 border-l-violet-500',  iconBg: 'bg-violet-50',  iconColor: 'text-violet-600' },
  orange: { border: 'border-l-2 border-l-orange-500',  iconBg: 'bg-orange-50',  iconColor: 'text-orange-600' },
}

export function KPICard({
  title,
  value,
  unit,
  icon: Icon,
  trend,
  color = 'blue',
  description,
}: KPICardProps) {
  const { border, iconBg, iconColor } = colorMap[color] ?? colorMap.blue

  return (
    <div className={cn('h-full min-w-0 rounded-lg border border-border bg-card p-4 sm:p-5 flex flex-col gap-3', border)}>
      <div className="flex min-w-0 items-start justify-between gap-2">
        <p className="min-w-0 break-words text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{title}</p>
        <div className={cn('flex h-8 w-8 shrink-0 items-center justify-center rounded-md', iconBg)}>
          <Icon className={cn('h-4 w-4', iconColor)} />
        </div>
      </div>
      <div>
        <div className="flex min-w-0 flex-wrap items-baseline gap-1.5">
          <span className="min-w-0 break-words text-2xl sm:text-3xl font-bold tracking-tight text-foreground">{value}</span>
          {unit && <span className="text-sm text-muted-foreground">{unit}</span>}
        </div>
        {description && (
          <p className="mt-1 text-xs text-muted-foreground">{description}</p>
        )}
        {trend && (
          <div
            className={cn(
              'mt-1.5 flex items-center gap-1 text-xs font-medium',
              trend.direction === 'up' ? 'text-emerald-600' : 'text-red-600'
            )}
          >
            {trend.direction === 'up' ? (
              <TrendingUp className="h-3 w-3" />
            ) : (
              <TrendingDown className="h-3 w-3" />
            )}
            <span>{Math.abs(trend.value)}%</span>
          </div>
        )}
      </div>
    </div>
  )
}
