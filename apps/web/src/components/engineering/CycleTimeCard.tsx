/**
 * Cycle time worked out from the program itself (lib/gcodeTime): cutting at the programmed feeds, rapids at the
 * machine's rapid rate, tool changes and dwells — instead of a guess. The rapid rate and tool-change time are the
 * machine's; they are remembered on this device per machine type.
 */
import { useMemo, useState } from 'react'
import { Timer, AlertTriangle } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { FormField } from '@/components/shared/FormField'
import { DataTable } from '@/components/shared/DataTable'
import { estimateCycleTime, formatDuration, DEFAULT_CYCLE_OPTIONS, type CycleTimeOptions, type ToolTime } from '@/lib/gcodeTime'

const storeKey = (machineType: string | null | undefined) => `cnc-cycle-opts:${machineType ?? 'ANY'}`
const load = (machineType: string | null | undefined): CycleTimeOptions => {
  try {
    const raw = localStorage.getItem(storeKey(machineType))
    if (raw) return { ...DEFAULT_CYCLE_OPTIONS, ...JSON.parse(raw) }
  } catch { /* private mode */ }
  return DEFAULT_CYCLE_OPTIONS
}

export function CycleTimeCard({ code, machineType, plannedCycleMin }: { code: string; machineType?: string | null; plannedCycleMin?: number | null }) {
  const [opts, setOpts] = useState<CycleTimeOptions>(() => load(machineType))
  const r = useMemo(() => estimateCycleTime(code, opts), [code, opts])
  const set = (k: keyof CycleTimeOptions, v: string) => {
    const n = Number(v)
    if (!(n > 0)) return
    const next = { ...opts, [k]: n }
    setOpts(next)
    try { localStorage.setItem(storeKey(machineType), JSON.stringify(next)) } catch { /* private mode */ }
  }
  const diffPct = plannedCycleMin && plannedCycleMin > 0 ? Math.round(((r.totalSec / 60 - plannedCycleMin) / plannedCycleMin) * 100) : null

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-sm"><Timer className="h-4 w-4" />Cycle time from this code</CardTitle>
        <p className="text-xs text-muted-foreground">Calculated from the program: cuts at the programmed feeds, rapids at the machine&apos;s rapid rate, plus tool changes and dwells. Acceleration is not included, so real time is usually a little longer.</p>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-end gap-x-6 gap-y-2">
          <div>
            <p className="text-2xl font-bold tabular-nums">{formatDuration(r.totalSec)}</p>
            <p className="text-xs text-muted-foreground">per run of this program</p>
          </div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-0.5 text-xs sm:grid-cols-4">
            <dt className="text-muted-foreground">Cutting</dt><dd className="tabular-nums">{formatDuration(r.cuttingSec)}</dd>
            <dt className="text-muted-foreground">Rapids</dt><dd className="tabular-nums">{formatDuration(r.rapidSec)}</dd>
            <dt className="text-muted-foreground">Tool changes</dt><dd className="tabular-nums">{r.toolChanges} × {opts.toolChangeSec} s</dd>
            <dt className="text-muted-foreground">Dwell</dt><dd className="tabular-nums">{formatDuration(r.dwellSec)}</dd>
            <dt className="text-muted-foreground">Cut length</dt><dd className="tabular-nums">{Math.round(r.cutLengthMm).toLocaleString()} mm</dd>
            <dt className="text-muted-foreground">Holes</dt><dd className="tabular-nums">{r.holes}</dd>
          </dl>
          <div className="ml-auto flex gap-2">
            <FormField label="Rapid (mm/min)" className="w-32">
              <Input type="number" min={1000} step={1000} defaultValue={opts.rapidMmMin} onBlur={e => set('rapidMmMin', e.target.value)} />
            </FormField>
            <FormField label="Tool change (s)" className="w-28">
              <Input type="number" min={1} step={0.5} defaultValue={opts.toolChangeSec} onBlur={e => set('toolChangeSec', e.target.value)} />
            </FormField>
          </div>
        </div>

        {diffPct != null && (
          <p className={Math.abs(diffPct) > 20 ? 'text-xs text-amber-700' : 'text-xs text-muted-foreground'}>
            Routing cycle time: {plannedCycleMin} min — this code is {diffPct >= 0 ? `${diffPct}% longer` : `${-diffPct}% shorter`}
            {Math.abs(diffPct) > 20 ? '. Update the routing\'s cycle time so quotes and planning use the real time.' : '.'}
          </p>
        )}

        {r.warnings.length > 0 && (
          <ul className="space-y-0.5 rounded-md border border-amber-200 bg-amber-50 p-2 text-xs text-amber-800">
            {r.warnings.map(w => <li key={w} className="flex gap-1"><AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />{w}</li>)}
          </ul>
        )}

        {r.perTool.length > 1 && (
          <DataTable<ToolTime, unknown> tableId="nc-cycle-time-per-tool" data={r.perTool} searchable={false} columns={[
            { id: 'tool', header: 'Tool', accessorFn: t => t.tool, cell: ({ row }) => <span className="font-mono">{row.original.tool}</span> },
            { id: 'cut', header: 'Cutting', accessorFn: t => t.cutSec, cell: ({ row }) => formatDuration(row.original.cutSec) },
            { id: 'rapid', header: 'Rapids', accessorFn: t => t.rapidSec, cell: ({ row }) => formatDuration(row.original.rapidSec) },
            { id: 'len', header: 'Cut length (mm)', accessorFn: t => t.cutLengthMm, cell: ({ row }) => Math.round(row.original.cutLengthMm).toLocaleString() },
          ]} />
        )}
      </CardContent>
    </Card>
  )
}
