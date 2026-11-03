import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { shopfloorApi } from '@/lib/api'
import { cn } from '@/lib/utils'
import { MachineLoader } from '@/components/shared/MachineLoader'
import type { StopReason } from '@/types/production'

/** The admin's pause / stop reasons (Admin → Settings → Machine stop reasons) for one kind of popup */
export function useStopReasons(kind: 'PAUSE' | 'STOP') {
  const q = useQuery({ queryKey: ['stop-reasons'], queryFn: shopfloorApi.getStopReasons, staleTime: 5 * 60_000 })
  // The same list object between redraws — a new one each time would look like "the reasons changed" to the popups
  const reasons = useMemo(() => (q.data ?? []).filter((r) => r.use === 'BOTH' || r.use === kind), [q.data, kind])
  return { ...q, reasons }
}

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
