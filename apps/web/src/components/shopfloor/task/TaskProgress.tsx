// The task's piece progress as a donut (OK / rejected / in process / rework / still to do) with a compact legend.
import { cn } from '@/lib/utils'

export interface ProgressCounts {
  planned: number
  ok: number
  rejected: number
  inProcess: number
  rework: number
  ready: number
  waiting: number
  /** Ready + waiting + in process + rework + at vendor */
  remaining: number
}

const SEGMENTS = [
  { key: 'ok', label: 'OK', color: '#10b981', dot: 'bg-emerald-500' },
  { key: 'rejected', label: 'Rejected', color: '#ef4444', dot: 'bg-red-500' },
  { key: 'inProcess', label: 'In process', color: '#38bdf8', dot: 'bg-sky-400' },
  { key: 'rework', label: 'Rework', color: '#f59e0b', dot: 'bg-amber-500' },
] as const

export function TaskProgress({ c, className }: { c: ProgressCounts; className?: string }) {
  const total = Math.max(c.planned, 1)
  const pct = Math.round((c.ok / total) * 100)
  // Donut geometry: r chosen so the circumference is 100 → dash lengths are percentages
  const r = 15.915
  let offset = 0
  const arcs = SEGMENTS.map((s) => {
    const v = (c[s.key] / total) * 100
    const arc = { ...s, v, offset }
    offset += v
    return arc
  }).filter((a) => a.v > 0)

  const legend: [string, number, string][] = [
    ['OK', c.ok, 'bg-emerald-500'],
    ['Rejected', c.rejected, 'bg-red-500'],
    ['In process', c.inProcess, 'bg-sky-400'],
    ...(c.rework ? [['Rework', c.rework, 'bg-amber-500'] as [string, number, string]] : []),
    ['Ready to work', c.ready, 'bg-white ring-1 ring-inset ring-slate-300'],
    ...(c.waiting ? [['Waiting', c.waiting, 'bg-slate-300'] as [string, number, string]] : []),
  ]

  return (
    <div className={cn('flex items-center gap-4 rounded-xl border bg-white p-4 shadow-sm', className)}>
      <div className="relative h-24 w-24 shrink-0 sm:h-28 sm:w-28">
        <svg viewBox="0 0 36 36" className="h-full w-full -rotate-90" role="img" aria-label={`${pct}% done — ${c.ok} OK of ${c.planned}`}>
          <circle cx="18" cy="18" r={r} fill="none" stroke="#f1f5f9" strokeWidth="4" />
          {arcs.map((a) => (
            <circle key={a.key} cx="18" cy="18" r={r} fill="none" stroke={a.color} strokeWidth="4"
              strokeDasharray={`${a.v} ${100 - a.v}`} strokeDashoffset={-a.offset} className="transition-all duration-500" />
          ))}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-xl font-bold tabular-nums sm:text-2xl">{pct}%</span>
          <span className="text-2xs font-medium text-muted-foreground">{c.ok}/{c.planned} OK</span>
        </div>
      </div>
      <div className="min-w-0 flex-1">
        <ul className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-sm">
          {legend.map(([label, value, dot]) => (
            <li key={label} className="flex min-w-0 items-center gap-1.5">
              <span className={cn('h-2.5 w-2.5 shrink-0 rounded-full', dot)} />
              <span className="truncate text-muted-foreground">{label}</span>
              <span className="ml-auto font-bold tabular-nums">{value}</span>
            </li>
          ))}
        </ul>
        <p className="mt-2 border-t pt-1.5 text-sm"><span className="font-bold tabular-nums">{c.remaining}</span> <span className="text-muted-foreground">left to do</span></p>
      </div>
    </div>
  )
}
