// Quality → SPC / Cpk (feature #20): per item, every measured dimension with Cp / Cpk / Pp / Ppk against the
// customer target (1.33), and the control chart (X̄–R, or individuals / moving range when there are few readings) of
// the dimension picked. "Download study" is the Excel capability study for the PPAP pack.
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { ColumnDef } from '@tanstack/react-table'
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Download, LineChart as ChartIcon } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { ItemCombobox } from '@/components/shared/ItemCombobox'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { toast } from '@/components/ui/use-toast'
import { reportsApi } from '@/lib/api'
import { saveBlob } from '@/lib/shiftReportFormat'
import { cn } from '@/lib/utils'
import type { DimensionSpc } from '@/types/spc'
import { DateInput } from '@/components/ui/date-input'

const VERDICT: Record<DimensionSpc['verdict'], { text: string; tone: string }> = {
  CAPABLE: { text: 'Capable', tone: 'bg-emerald-100 text-emerald-800' },
  NOT_CAPABLE: { text: 'Not capable', tone: 'bg-red-100 text-red-800' },
  TOO_FEW: { text: 'Too few readings', tone: 'bg-slate-100 text-slate-700' },
  NO_LIMITS: { text: 'No limits', tone: 'bg-slate-100 text-slate-700' },
}
const fmt = (n: number | null, d = 2) => (n === null ? '—' : n.toFixed(d))
const errText = (e: unknown) => (e as { response?: { data?: { message?: string } } })?.response?.data?.message ?? 'Could not load — try again'

export default function SpcReport() {
  const [itemId, setItemId] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [subgroup, setSubgroup] = useState('5')
  const [picked, setPicked] = useState<string | null>(null)
  const [downloading, setDownloading] = useState(false)
  const params = { ...(from ? { from } : {}), ...(to ? { to: `${to}T23:59:59` } : {}), subgroupSize: Number(subgroup) || 5 }

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['spc', itemId, params],
    queryFn: () => reportsApi.itemSpc(itemId, params),
    enabled: !!itemId,
  })
  const dims = data?.dimensions ?? []
  const current = dims.find((d) => d.key === picked) ?? dims.find((d) => !d.tooFew) ?? dims[0]

  const download = async () => {
    setDownloading(true)
    try {
      saveBlob(await reportsApi.itemSpcExcel(itemId, params), `capability-${data?.item.code ?? 'item'}.xlsx`)
    } catch (e) {
      toast({ title: 'Download failed', description: errText(e), variant: 'destructive' })
    } finally { setDownloading(false) }
  }

  const columns: ColumnDef<DimensionSpc>[] = [
    { accessorKey: 'balloonNo', header: 'Balloon', cell: ({ row }) => row.original.balloonNo ?? '—' },
    { accessorKey: 'characteristic', header: 'Characteristic' },
    { id: 'spec', header: 'Limits', accessorFn: (d) => `${d.lsl ?? '—'} … ${d.usl ?? '—'} ${d.unit ?? ''}` },
    { accessorKey: 'count', header: 'Readings', meta: { filterType: 'number' } },
    { id: 'mean', header: 'Mean', accessorFn: (d) => d.mean, cell: ({ row }) => fmt(row.original.mean, 4) },
    { id: 'cpk', header: 'Cpk', accessorFn: (d) => d.cpk, cell: ({ row }) => <b>{fmt(row.original.cpk)}</b> },
    { id: 'ppk', header: 'Ppk', accessorFn: (d) => d.ppk, cell: ({ row }) => fmt(row.original.ppk) },
    { id: 'cp', header: 'Cp', accessorFn: (d) => d.cp, cell: ({ row }) => fmt(row.original.cp) },
    { accessorKey: 'outOfSpec', header: 'Out of spec', meta: { filterType: 'number' } },
    {
      id: 'verdict', header: 'Result', accessorFn: (d) => VERDICT[d.verdict].text,
      cell: ({ row }) => <span className={cn('rounded px-2 py-0.5 text-xs font-semibold', VERDICT[row.original.verdict].tone)}>{VERDICT[row.original.verdict].text}</span>,
    },
    {
      id: 'chart', header: '',
      cell: ({ row }) => (
        <Button variant="ghost" size="sm" aria-label={`Show the chart of ${row.original.characteristic}`} onClick={() => setPicked(row.original.key)}>
          <ChartIcon className="h-4 w-4" />
        </Button>
      ),
    },
  ]

  return (
    <div className="space-y-6">
      <PageHeader
        title="SPC / Cpk"
        description="Control charts and process capability per dimension, from the measurements recorded on the shop floor and in inspection."
        breadcrumbs={[{ label: 'Quality' }, { label: 'SPC / Cpk' }]}
        actions={itemId && dims.length > 0 ? (
          <Button onClick={() => void download()} disabled={downloading}>
            <Download className="mr-2 h-4 w-4" />{downloading ? 'Preparing…' : 'Download study (PPAP)'}
          </Button>
        ) : undefined}
      />

      <Card>
        <CardContent className="grid gap-4 pt-6 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Item</Label>
            <ItemCombobox value={itemId} onChange={(id) => { setItemId(id); setPicked(null) }} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="spc-from">From / to</Label>
            <div className="flex items-center gap-2">
              <DateInput id="spc-from" value={from} onChange={(e) => setFrom(e.target.value)} />
              <DateInput aria-label="To" value={to} onChange={(e) => setTo(e.target.value)} />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="spc-n">Subgroup size</Label>
            <Input id="spc-n" type="number" min={1} max={10} value={subgroup} onChange={(e) => setSubgroup(e.target.value)} className="w-24" />
          </div>
        </CardContent>
      </Card>

      {!itemId ? (
        <p className="text-sm text-muted-foreground">Pick an item to see the capability of its dimensions.</p>
      ) : isLoading ? <MachineLoader label="Working out capability..." /> : error ? (
        <Card><CardContent className="py-8 text-center text-sm">
          <p className="text-destructive">{errText(error)}</p>
          <Button variant="outline" size="sm" className="mt-3" onClick={() => void refetch()}>Try again</Button>
        </CardContent></Card>
      ) : data && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ['Dimensions measured', data.summary.dimensions],
              [`Capable (Cpk ≥ ${data.target})`, data.summary.capable],
              ['Not capable', data.summary.notCapable],
              ['Too few readings', data.summary.tooFew],
            ].map(([label, value]) => (
              <Card key={label as string}><CardContent className="pt-6">
                <p className="text-sm text-muted-foreground">{label}</p>
                <p className="mt-1 text-2xl font-bold tabular-nums">{value}</p>
              </CardContent></Card>
            ))}
          </div>

          <DataTable tableId="pages-quality-spc" columns={columns} data={dims}
            emptyMessage="No measurements recorded for this item yet. They come from piece-wise inspection and the tablet's measuring screen." />

          {current && <SpcChart d={current} />}
        </>
      )}
    </div>
  )
}

function SpcChart({ d }: { d: DimensionSpc }) {
  const xbar = d.chart === 'XBAR_R'
  return (
    <Card>
      <CardHeader>
        <CardTitle>{d.balloonNo ? `Balloon ${d.balloonNo} — ` : ''}{d.characteristic}</CardTitle>
        <CardDescription>
          {xbar ? `X̄–R chart, subgroups of ${d.subgroupSize}` : 'Individuals / moving-range chart'} · {d.count} readings ·
          Cpk {fmt(d.cpk)} · Ppk {fmt(d.ppk)}. Red points are outside the control limits.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {d.tooFew || !d.limits ? (
          <p className="text-sm text-muted-foreground">At least 5 readings are needed for a chart and capability.</p>
        ) : (
          <>
            <ChartPanel title={xbar ? 'Subgroup means' : 'Individual readings'} data={d.points.map((p) => ({ i: p.index, v: p.value, bad: p.outOfControl }))}
              lines={[
                { y: d.limits.ucl, label: 'UCL', tone: '#dc2626' }, { y: d.limits.center, label: 'CL', tone: '#475569' }, { y: d.limits.lcl, label: 'LCL', tone: '#dc2626' },
                ...(d.usl !== null ? [{ y: d.usl, label: 'USL', tone: '#7c3aed' }] : []), ...(d.lsl !== null ? [{ y: d.lsl, label: 'LSL', tone: '#7c3aed' }] : []),
              ]} />
            <ChartPanel title={xbar ? 'Subgroup ranges' : 'Moving ranges'} data={d.points.filter((p) => p.range !== null).map((p) => ({ i: p.index, v: p.range as number, bad: p.outOfControl }))}
              lines={[{ y: d.limits.rUcl, label: 'UCL', tone: '#dc2626' }, { y: d.limits.rCenter, label: 'CL', tone: '#475569' }]} />
          </>
        )}
      </CardContent>
    </Card>
  )
}

function ChartPanel({ title, data, lines }: { title: string; data: { i: number; v: number; bad: boolean }[]; lines: { y: number; label: string; tone: string }[] }) {
  const all = [...data.map((p) => p.v), ...lines.map((l) => l.y)]
  const pad = (Math.max(...all) - Math.min(...all)) * 0.1 || 0.001
  return (
    <div>
      <p className="mb-2 text-sm font-medium">{title}</p>
      <ResponsiveContainer width="100%" height={240}>
        <LineChart data={data} margin={{ top: 8, right: 48, bottom: 0, left: 8 }}>
          <CartesianGrid strokeDasharray="3 3" />
          <XAxis dataKey="i" />
          <YAxis domain={[Math.min(...all) - pad, Math.max(...all) + pad]} tickFormatter={(v: number) => v.toFixed(3)} width={72} />
          <Tooltip formatter={(v: number) => v.toFixed(4)} labelFormatter={(i) => `#${i}`} />
          {lines.map((l) => <ReferenceLine key={l.label} y={l.y} stroke={l.tone} strokeDasharray="4 4" label={{ value: l.label, position: 'right', fontSize: 11, fill: l.tone }} />)}
          <Line type="linear" dataKey="v" stroke="#2563eb" strokeWidth={2} isAnimationActive={false}
            dot={(p: { cx?: number; cy?: number; payload?: { bad: boolean }; index?: number }) =>
              <circle key={p.index} cx={p.cx} cy={p.cy} r={p.payload?.bad ? 5 : 3} fill={p.payload?.bad ? '#dc2626' : '#2563eb'} />} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  )
}
