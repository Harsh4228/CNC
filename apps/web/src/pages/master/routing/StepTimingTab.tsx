import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { masterApi } from '@/lib/api'
import { usePermissions } from '@/hooks/usePermissions'
import type { MachineTypeRate } from '@/types'
import { Pencil } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { materialYield, partsPerHour, pieceMinutes } from '@/lib/stepTime'
import { cn } from '@/lib/utils'
import type { RoutingOperation } from '@/types'

const hasValue = (v: unknown) => v !== null && v !== undefined && v !== ''

function Tile({ label, value, sub, tone }: { label: string; value: string; sub: string; tone: string }) {
  return (
    <div className={cn('min-w-0 rounded-lg border p-3', tone)}>
      <p className="text-xs font-semibold uppercase tracking-wide opacity-80">{label}</p>
      <p className="mt-1 truncate text-2xl font-semibold">{value}</p>
      <p className="mt-0.5 text-xs opacity-80">{sub}</p>
    </div>
  )
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="truncate font-semibold">{value}</span>
    </div>
  )
}

/** Minutes, rounded for reading: 2.5 min · 0.75 min */
const mins = (v: unknown) => {
  const x = Number(v)
  return v === null || v === undefined || v === '' || !Number.isFinite(x) || x <= 0 ? '' : `${Math.round(x * 100) / 100} min`
}

export function StepTimingTab({ op, readOnly, editClass, update }: {
  op: RoutingOperation
  readOnly: boolean
  editClass: string
  update: (field: string, value: unknown) => void
}) {
  // A step with no times yet opens ready to type
  const [editing, setEditing] = useState(!readOnly && !hasValue(op.cycleTimeMin) && !hasValue(op.setupTimeMin))
  // One piece = cycle + load + unload + measuring (all in minutes)
  const perHour = partsPerHour(op.cycleTimeMin, op.loadUnloadTimeMin, op.measureTimeMin, op.unloadTimeMin)
  const total = pieceMinutes(op.cycleTimeMin, op.loadUnloadTimeMin, op.measureTimeMin, op.unloadTimeMin)
  const parts = [
    mins(op.cycleTimeMin) && `cycle ${mins(op.cycleTimeMin)}`,
    mins(op.loadUnloadTimeMin) && `load ${mins(op.loadUnloadTimeMin)}`,
    mins(op.unloadTimeMin) && `unload ${mins(op.unloadTimeMin)}`,
    mins(op.measureTimeMin) && `measuring ${mins(op.measureTimeMin)}`,
  ].filter(Boolean).join(' + ')
  // ₹ of the times at the step's machine rate (its own machine, else the machine type) — for reading; only the time
  // per piece goes into the piece cost, setup does not
  const seeCost = usePermissions().can('costing.view')
  const { data: rates } = useQuery<MachineTypeRate[]>({ queryKey: ['machine-type-rates'], queryFn: () => masterApi.getMachineTypeRates(), enabled: seeCost })
  const typeRate = rates?.find((r) => r.machineType === op.machineType)
  const machine = op.machineId ? rates?.flatMap((r) => r.machines).find((m) => m.id === op.machineId) : undefined
  const runRate = (machine && machine.rate > 0 ? machine.rate : null) ?? typeRate?.rate ?? null
  const setupRate = machine?.setupRate ?? typeRate?.setupRate ?? runRate
  const rupees = (min: number, rate: number | null) => (rate && min > 0 ? `₹${(Math.round(min * rate / 60 * 100) / 100).toLocaleString('en-IN')}` : null)
  const setupRs = rupees(Number(op.setupTimeMin) || 0, setupRate)
  const pieceRs = rupees(total, runRate)
  const yieldPct = materialYield(op.inputWeightKg, op.outputWeightKg)
  const input = `h-9 text-sm ${editClass}`
  const minInput = (field: 'setupTimeMin' | 'cycleTimeMin' | 'loadUnloadTimeMin' | 'unloadTimeMin' | 'measureTimeMin', label: string) => (
    <label className="space-y-1 text-xs font-medium text-muted-foreground">{label} (min)
      <Input className={input} type="number" min="0" step="any" value={op[field] ?? ''} onChange={(e) => update(field, e.target.value)} />
    </label>
  )

  return (
    <div className="space-y-3">
      {!readOnly && (
        <div className="flex justify-end">
          <Button type="button" size="sm" variant="outline" aria-pressed={editing} onClick={() => setEditing((v) => !v)}>
            <Pencil className="mr-2 h-3.5 w-3.5" />{editing ? 'Done' : 'Edit timing'}
          </Button>
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Tile label="Setup time" value={mins(op.setupTimeMin) || '—'}
          sub={setupRs ? `Once, before the first piece · costs ${setupRs} (for reference, not in the piece cost)` : 'Once, before the first piece · not in the piece cost'}
          tone="border-violet-200 bg-violet-50 text-violet-900" />
        <Tile label="Total time / piece" value={total > 0 ? mins(total) : '—'}
          sub={`${parts || 'Set cycle, load, unload and measuring'}${pieceRs ? ` · ${pieceRs} / pc in the piece cost` : ''}`}
          tone="border-sky-200 bg-sky-50 text-sky-900" />
        <Tile label="Parts / hour" value={perHour !== null ? String(perHour) : '—'} sub={total > 0 ? `60 min ÷ ${mins(total)}` : 'Set the times'} tone="border-emerald-200 bg-emerald-50 text-emerald-900" />
        <Tile
          label="Material yield"
          value={yieldPct !== null ? `${yieldPct}%` : '—'}
          sub={yieldPct !== null ? `${Number(op.inputWeightKg)} kg in, ${Number(op.outputWeightKg)} kg out` : 'Set the input and output weight'}
          tone="border-amber-200 bg-amber-50 text-amber-900"
        />
      </div>

      <Fact label={`Other cost per piece${op.otherCostNote ? ` — ${op.otherCostNote}` : ''} (in the piece cost)`} value={Number(op.otherCostPerPiece) > 0 ? `₹${Number(op.otherCostPerPiece)}` : 'None'} />

      {editing && !readOnly && (
        <div className="space-y-3 rounded-lg border bg-muted/30 p-3">
          {/* Times first, all in minutes */}
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-5">
            {minInput('setupTimeMin', 'Setup time')}
            {minInput('cycleTimeMin', 'Cycle time')}
            {minInput('loadUnloadTimeMin', 'Load time')}
            {minInput('unloadTimeMin', 'Unload time')}
            {minInput('measureTimeMin', 'Measuring')}
          </div>
          <div className="grid grid-cols-2 gap-3 border-t pt-3 xl:grid-cols-4">
            <label className="space-y-1 text-xs text-muted-foreground">Other cost per piece (₹)
              <Input className={input} type="number" min="0" step="0.01" value={op.otherCostPerPiece ?? ''} onChange={(e) => update('otherCostPerPiece', e.target.value)} />
            </label>
            <label className="space-y-1 text-xs text-muted-foreground">Other cost description
              <Input className={input} maxLength={255} value={op.otherCostNote ?? ''} onChange={(e) => update('otherCostNote', e.target.value)} placeholder="packing, coating, special gauge…" />
            </label>
            <label className="space-y-1 text-xs text-muted-foreground">Input weight (kg)
              <Input className={input} type="number" min="0" step="any" value={op.inputWeightKg ?? ''} onChange={(e) => update('inputWeightKg', e.target.value)} />
            </label>
            <label className="space-y-1 text-xs text-muted-foreground">Output weight (kg)
              <Input className={input} type="number" min="0" step="any" value={op.outputWeightKg ?? ''} onChange={(e) => update('outputWeightKg', e.target.value)} />
            </label>
          </div>
        </div>
      )}
    </div>
  )
}
