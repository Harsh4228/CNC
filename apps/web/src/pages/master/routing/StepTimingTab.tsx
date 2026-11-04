import { useState } from 'react'
import { Pencil } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { formatStepTime, materialYield, minToSec, partsPerHour, pieceMinutes, secToMin } from '@/lib/stepTime'
import { cn } from '@/lib/utils'
import type { RoutingOperation } from '@/types'

const hasValue = (v: unknown) => v !== null && v !== undefined && v !== ''

/** Stored in minutes, typed in seconds; the typed text stays as it is until the field is left. */
function SecondsInput({ minutes, onChange, ariaLabel, className }: { minutes: unknown; onChange: (minutes: string) => void; ariaLabel: string; className?: string }) {
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <Input
      type="number"
      min="0"
      step="any"
      aria-label={ariaLabel}
      className={className}
      value={draft ?? (hasValue(minutes) ? String(minToSec(minutes)) : '')}
      onChange={(e) => { setDraft(e.target.value); onChange(e.target.value === '' ? '' : secToMin(e.target.value)) }}
      onBlur={() => setDraft(null)}
    />
  )
}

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

export function StepTimingTab({ op, readOnly, editClass, update }: {
  op: RoutingOperation
  readOnly: boolean
  editClass: string
  update: (field: string, value: unknown) => void
}) {
  // A step with no times yet opens ready to type
  const [editing, setEditing] = useState(!readOnly && !hasValue(op.cycleTimeMin) && !hasValue(op.setupTimeMin))
  const perHour = partsPerHour(op.cycleTimeMin, op.loadUnloadTimeMin)
  const piece = formatStepTime(pieceMinutes(op.cycleTimeMin, op.loadUnloadTimeMin))
  const cycle = formatStepTime(op.cycleTimeMin)
  const loadUnload = formatStepTime(op.loadUnloadTimeMin)
  const yieldPct = materialYield(op.inputWeightKg, op.outputWeightKg)
  const cycleMin = Number(op.cycleTimeMin) || 0
  const loadShare = loadUnload && cycleMin > 0 ? ` · ${(Math.round(((Number(op.loadUnloadTimeMin) || 0) / cycleMin) * 1000) / 10)}% of the cycle` : ''
  const input = `h-9 text-sm ${editClass}`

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
        <Tile label="Parts / hour" value={perHour !== null ? String(perHour) : '—'} sub={piece ? `${piece} per piece` : 'Set the cycle time'} tone="border-emerald-200 bg-emerald-50 text-emerald-900" />
        <Tile label="Cycle time" value={cycle || '—'} sub={loadUnload ? `+ ${loadUnload} load & unload${loadShare}` : 'Add load & unload time'} tone="border-sky-200 bg-sky-50 text-sky-900" />
        <Tile label="Setup time" value={formatStepTime(op.setupTimeMin) || '—'} sub="Before the first piece" tone="border-violet-200 bg-violet-50 text-violet-900" />
        <Tile
          label="Material yield"
          value={yieldPct !== null ? `${yieldPct}%` : '—'}
          sub={yieldPct !== null ? `${Number(op.inputWeightKg)} kg in, ${Number(op.outputWeightKg)} kg out` : 'Set the input and output weight'}
          tone="border-amber-200 bg-amber-50 text-amber-900"
        />
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Fact label="Quantity check on the tablet" value={op.qtyCheckEvery ? `Every ${op.qtyCheckEvery} pcs` : 'Not set'} />
        <Fact label="Usual batch" value={op.usualBatch ? `${op.usualBatch} pcs` : 'Not set'} />
      </div>

      {editing && !readOnly && (
        <div className="grid grid-cols-1 gap-3 rounded-lg border bg-muted/30 p-3 sm:grid-cols-2 xl:grid-cols-4">
          <label className="space-y-1 text-xs text-muted-foreground">Cycle time (seconds)
            <SecondsInput ariaLabel="Cycle time in seconds" className={input} minutes={op.cycleTimeMin} onChange={(v) => update('cycleTimeMin', v)} />
          </label>
          <label className="space-y-1 text-xs text-muted-foreground">Load &amp; unload (seconds)
            <SecondsInput ariaLabel="Load and unload time in seconds" className={input} minutes={op.loadUnloadTimeMin} onChange={(v) => update('loadUnloadTimeMin', v)} />
          </label>
          <label className="space-y-1 text-xs text-muted-foreground">Setup time (minutes)
            <Input className={input} type="number" min="0" step="any" value={op.setupTimeMin ?? ''} onChange={(e) => update('setupTimeMin', e.target.value)} />
          </label>
          <label className="space-y-1 text-xs text-muted-foreground">Usual batch (pieces)
            <Input className={input} type="number" min="1" step="1" value={op.usualBatch ?? ''} onChange={(e) => update('usualBatch', e.target.value)} />
          </label>
          <label className="space-y-1 text-xs text-muted-foreground">Input weight (kg)
            <Input className={input} type="number" min="0" step="any" value={op.inputWeightKg ?? ''} onChange={(e) => update('inputWeightKg', e.target.value)} />
          </label>
          <label className="space-y-1 text-xs text-muted-foreground">Output weight (kg)
            <Input className={input} type="number" min="0" step="any" value={op.outputWeightKg ?? ''} onChange={(e) => update('outputWeightKg', e.target.value)} />
          </label>
          <label className="space-y-1 text-xs text-muted-foreground">Quantity check every (pieces)
            <Input className={input} type="number" min="1" step="1" value={op.qtyCheckEvery ?? ''} onChange={(e) => update('qtyCheckEvery', e.target.value)} />
          </label>
        </div>
      )}
    </div>
  )
}
