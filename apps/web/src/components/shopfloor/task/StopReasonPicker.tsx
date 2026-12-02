import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { shopfloorApi } from '@/lib/api'
import { cn } from '@/lib/utils'
import { MachineLoader } from '@/components/shared/MachineLoader'
import type { StopReason } from '@/types/production'

/** The admin's pause / stop reasons (Admin → Operator panel) for one kind of popup */
export function useStopReasons(kind: 'PAUSE' | 'STOP') {
  const q = useQuery({ queryKey: ['stop-reasons'], queryFn: shopfloorApi.getStopReasons, staleTime: 5 * 60_000 })
  // The same list object between redraws — a new one each time would look like "the reasons changed" to the popups
  const reasons = useMemo(() => (q.data ?? []).filter((r) => r.active !== false && (r.use === 'BOTH' || r.use === kind)), [q.data, kind])
  return { ...q, reasons }
}

/** Light button colours per reason colour (whole class names, so the styles are built) */
const LIGHT: Record<NonNullable<StopReason['color']>, string> = {
  violet: 'border-violet-300 bg-violet-50 text-violet-900 hover:bg-violet-100', sky: 'border-sky-300 bg-sky-50 text-sky-900 hover:bg-sky-100',
  emerald: 'border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100', teal: 'border-teal-300 bg-teal-50 text-teal-900 hover:bg-teal-100',
  amber: 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100', orange: 'border-orange-300 bg-orange-50 text-orange-900 hover:bg-orange-100',
  rose: 'border-red-300 bg-red-50 text-red-700 hover:bg-red-100', slate: 'border-slate-300 bg-slate-50 text-slate-800 hover:bg-slate-100',
  indigo: 'border-indigo-300 bg-indigo-50 text-indigo-900 hover:bg-indigo-100', lime: 'border-lime-300 bg-lime-50 text-lime-900 hover:bg-lime-100',
}
/** The reason's colour on the tablet: as set, else red for a breakdown / power cut, else amber */
export const reasonColor = (r: StopReason): NonNullable<StopReason['color']> =>
  r.color ?? (r.category === 'BREAKDOWN' || r.category === 'POWER_CUT' ? 'rose' : 'amber')
export const reasonTone = (r: StopReason) => LIGHT[reasonColor(r)]

/** What is saved: the reason's label, then the operator's details */
export const reasonText = (r: StopReason, details: string) => (details ? `${r.label} — ${details}` : r.label)

/** Big tap-friendly reason buttons, two per row */
export function StopReasonPicker({ reasons, value, onChange, loading, tone }: {
  reasons: StopReason[]; value: StopReason | null; onChange: (r: StopReason) => void; loading?: boolean; tone: 'amber' | 'red'
}) {
  if (loading) return <MachineLoader label="Loading reasons..." size="sm" />
  return (
    <div className="grid grid-cols-2 gap-2">
      {reasons.map((r) => {
        const on = value?.label === r.label
        const red = tone === 'red' || r.category === 'BREAKDOWN'
        return (
          <button key={r.label} type="button" onClick={() => onChange(r)}
            className={cn('min-h-14 rounded-xl border-2 px-2 py-2 text-sm font-semibold leading-tight transition-colors',
              on ? red ? 'border-red-500 bg-red-50 text-red-800' : 'border-amber-500 bg-amber-50 text-amber-900'
                : 'border-slate-200 bg-white hover:border-slate-400')}>
            {r.label}
          </button>
        )
      })}
    </div>
  )
}
