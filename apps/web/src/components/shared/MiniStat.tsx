// A small count: label and number on one line, coloured edge (count strips above lists)
import type { LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

const STAT_TONE = {
  blue: 'border-l-blue-500 text-blue-700 dark:text-blue-300',
  green: 'border-l-emerald-500 text-emerald-700 dark:text-emerald-300',
  amber: 'border-l-amber-500 text-amber-700 dark:text-amber-300',
  red: 'border-l-red-500 text-red-700 dark:text-red-300',
}
/** A small count: label and number on one line */
export function MiniStat({ label, value, icon: Icon, tone }: { label: string; value: number; icon: LucideIcon; tone: keyof typeof STAT_TONE }) {
  return (
    <div className={cn('flex items-center justify-between gap-2 rounded-lg border border-l-4 bg-card px-3 py-2', STAT_TONE[tone])}>
      <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground"><Icon className="h-3.5 w-3.5" />{label}</span>
      <span className="text-lg font-bold tabular-nums">{value}</span>
    </div>
  )
}

