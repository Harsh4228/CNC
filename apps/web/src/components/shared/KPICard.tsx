import { LucideIcon, TrendingDown, TrendingUp } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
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

const iconColorMap: Record<string, string> = {
  blue: 'text-blue-500',
  green: 'text-emerald-500',
  yellow: 'text-amber-500',
  red: 'text-red-500',
  purple: 'text-violet-500',
  orange: 'text-orange-500',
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
  return (
    <Card className="shadow-sm">
      <CardContent className="p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{title}</p>
            <div className="mt-1.5 flex items-baseline gap-1">
              <span className="text-2xl font-semibold text-foreground">{value}</span>
              {unit && <span className="text-sm text-muted-foreground">{unit}</span>}
            </div>
            {description && (
              <p className="mt-1 text-xs text-muted-foreground">{description}</p>
            )}
            {trend && (
              <div
                className={cn(
                  'mt-1.5 flex items-center gap-1 text-xs font-medium',
                  trend.direction === 'up' ? 'text-emerald-600' : 'text-red-500'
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
          <Icon className={cn('mt-0.5 h-5 w-5 shrink-0', iconColorMap[color] ?? 'text-slate-400')} />
        </div>
      </CardContent>
    </Card>
  )
}
