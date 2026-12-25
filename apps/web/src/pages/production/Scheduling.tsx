// Production → Scheduling (feature #19): the automatic finite-capacity plan (earliest due date first, each machine
// within its shift hours, operations in sequence), as a Gantt per machine. Drag a bar to a later time to pin it there
// (the rest is planned again around it); "Unpin" gives it back to the plan. Late batches are listed with how
// late. "Can we deliver?" plans N pieces of an item after all open work and says when they would be ready.
import { useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CalendarCheck, Pin, RefreshCw } from 'lucide-react'
import type { ColumnDef } from '@tanstack/react-table'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { ItemCombobox } from '@/components/shared/ItemCombobox'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { toast } from '@/components/ui/use-toast'
import { productionApi } from '@/lib/api'
import { usePermissions } from '@/hooks/usePermissions'
import { cn, formatDate } from '@/lib/utils'
import type { CanDeliver, ScheduleBar, ScheduleWorkOrder } from '@/types/schedule'
import { toLocalDay } from '@/lib/dates'
import { DateInput } from '@/components/ui/date-input'

const DAYS = 10
const PX_PER_HOUR = 14
const LABEL_W = 120
const SNAP_MIN = 30
const errText = (e: unknown) => (e as { response?: { data?: { message?: string } } })?.response?.data?.message ?? 'Something went wrong — try again'
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString([], { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—')

/** One colour per batch, so its operations can be followed across machines */
const PALETTE = ['bg-blue-600', 'bg-emerald-600', 'bg-violet-600', 'bg-amber-600', 'bg-cyan-700', 'bg-pink-600', 'bg-lime-700', 'bg-indigo-600']

export default function Scheduling() {
  const qc = useQueryClient()
  const { can } = usePermissions()
  const canPlan = can('production.edit')
  const { data, isLoading, error, refetch, isFetching } = useQuery({ queryKey: ['schedule-plan'], queryFn: productionApi.getPlan })
  const pin = useMutation({
    mutationFn: (v: { jobCardId: string; start: string | null }) => productionApi.pinOperation(v.jobCardId, v.start),
    onSuccess: (plan, v) => { qc.setQueryData(['schedule-plan'], plan); toast({ title: v.start ? 'Moved — the plan was worked out again' : 'Unpinned' }) },
    onError: (e) => toast({ title: 'Not moved', description: errText(e), variant: 'destructive' }),
  })

  const start = useMemo(() => { const d = new Date(); d.setHours(0, 0, 0, 0); return d }, [])
  const xOf = (iso: string) => ((new Date(iso).getTime() - start.getTime()) / 3_600_000) * PX_PER_HOUR
  const width = DAYS * 24 * PX_PER_HOUR
  const colourOf = useMemo(() => {
    const ids = [...new Set((data?.bars ?? []).map((b) => b.woId))]
    return (woId: string) => PALETTE[ids.indexOf(woId) % PALETTE.length]
  }, [data])

  // Drag a bar sideways: on drop, pin it at the new start (snapped to 30 min)
  const drag = useRef<{ bar: ScheduleBar; x0: number; left0: number } | null>(null)
  const [ghost, setGhost] = useState<{ jobCardId: string; left: number } | null>(null)
  const onDown = (e: React.PointerEvent, bar: ScheduleBar) => {
    if (!canPlan || !bar.start || bar.inProgress) return
    ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
    drag.current = { bar, x0: e.clientX, left0: xOf(bar.start) }
    setGhost({ jobCardId: bar.jobCardId, left: xOf(bar.start) })
  }
  const onMove = (e: React.PointerEvent) => {
    if (!drag.current) return
    setGhost({ jobCardId: drag.current.bar.jobCardId, left: Math.max(0, drag.current.left0 + e.clientX - drag.current.x0) })
  }
  const onUp = () => {
    const d = drag.current
    drag.current = null
    if (!d || !ghost) { setGhost(null); return }
    const moved = Math.abs(ghost.left - d.left0) > 4
    setGhost(null)
    if (!moved) return
    const ms = start.getTime() + (ghost.left / PX_PER_HOUR) * 3_600_000
    const snapped = Math.round(ms / (SNAP_MIN * 60_000)) * SNAP_MIN * 60_000
    pin.mutate({ jobCardId: d.bar.jobCardId, start: new Date(snapped).toISOString() })
  }

  const late = (data?.workOrders ?? []).filter((w) => w.late)
  const woColumns: ColumnDef<ScheduleWorkOrder>[] = [
    { accessorKey: 'woNo', header: 'Batch', cell: ({ row }) => <span className="flex items-center gap-2"><span className={cn('h-2.5 w-2.5 rounded-sm', colourOf(row.original.woId))} aria-hidden />{row.original.woNo}</span> },
    { accessorKey: 'itemName', header: 'Item', cell: ({ row }) => row.original.itemName ?? '—' },
    { accessorKey: 'priority', header: 'Priority', meta: { filterType: 'select' } },
    { accessorKey: 'dueDate', header: 'Due', cell: ({ row }) => (row.original.dueDate ? formatDate(row.original.dueDate) : 'No due date') },
    { accessorKey: 'plannedFinish', header: 'Planned finish', cell: ({ row }) => when(row.original.plannedFinish) },
    {
      id: 'onTime', header: 'On time?', accessorFn: (w) => (w.late ? `Late ${w.lateByDays} d` : w.plannedFinish ? 'On time' : 'Cannot plan'),
      cell: ({ row }) => row.original.late
        ? <span className="rounded bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-800">Late by {row.original.lateByDays} day{row.original.lateByDays === 1 ? '' : 's'}</span>
        : row.original.plannedFinish
          ? <span className="rounded bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-800">On time</span>
          : <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">Cannot plan</span>,
    },
  ]

  return (
    <div className="space-y-6">
      <PageHeader
        title="Production Scheduling"
        description="Automatic plan: earliest due date first, every machine within its shift hours, operations in order."
        breadcrumbs={[{ label: 'Production' }, { label: 'Scheduling' }]}
        actions={<Button variant="outline" onClick={() => void refetch()} disabled={isFetching}><RefreshCw className={cn('mr-2 h-4 w-4', isFetching && 'animate-spin')} />Plan again</Button>}
      />

      {isLoading ? <MachineLoader label="Planning..." /> : error || !data ? (
        <Card><CardContent className="py-8 text-center text-sm">
          <p className="text-destructive">{errText(error)}</p>
          <Button variant="outline" size="sm" className="mt-3" onClick={() => void refetch()}>Try again</Button>
        </CardContent></Card>
      ) : (
        <>
          {late.length > 0 && (
            <div className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800" role="alert">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span><b>{late.length} batch{late.length === 1 ? '' : 's'} will be late</b> with the machines as they are: {late.map((w) => `${w.woNo} (${w.lateByDays} d)`).join(', ')}.</span>
            </div>
          )}
          {data.summary.unplaceable > 0 && (
            <p className="text-sm text-amber-800">{data.summary.unplaceable} operation(s) need a machine type no active machine has — they are not on the chart.</p>
          )}

          <Card>
            <CardHeader>
              <CardTitle>Plan — next {DAYS} days</CardTitle>
              <CardDescription>
                One colour per batch. {canPlan ? 'Drag a bar to a later time to fix it there; the rest is planned again around it. ' : ''}
                <Pin className="inline h-3 w-3" aria-label="pinned" /> = fixed by a planner. The red line is now.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {data.bars.length === 0 ? (
                <p className="py-10 text-center text-sm text-muted-foreground">No open work to plan. Released batches appear here.</p>
              ) : (
                <div className="overflow-x-auto overscroll-x-contain">
                  <div style={{ width: LABEL_W + width }} className="select-none">
                    <div className="flex" style={{ marginLeft: LABEL_W }}>
                      {Array.from({ length: DAYS }).map((_, i) => {
                        const d = new Date(start.getTime() + i * 86_400_000)
                        return <div key={i} className="border-l px-1 py-1 text-xs font-medium text-muted-foreground" style={{ width: 24 * PX_PER_HOUR }}>
                          {d.toLocaleDateString([], { weekday: 'short', day: '2-digit', month: 'short' })}
                        </div>
                      })}
                    </div>
                    <div className="relative">
                      <div className="absolute bottom-0 top-0 z-10 w-0.5 bg-red-500" style={{ left: LABEL_W + xOf(new Date().toISOString()) }} aria-hidden />
                      {data.machines.map((m) => (
                        <div key={m.id} className="flex border-b" style={{ height: 44 }}>
                          <div className="flex w-[120px] shrink-0 flex-col justify-center border-r bg-muted/30 px-2">
                            <span className="text-sm font-semibold">{m.code}</span>
                            <span className="text-2xs text-muted-foreground">{Math.round(m.dayMinutes / 60)} h/day</span>
                          </div>
                          <div className="relative" style={{ width, height: 44 }} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => { drag.current = null; setGhost(null) }}>
                            {data.bars.filter((b) => b.machineId === m.id && b.start && b.end).map((b) => {
                              const left = ghost?.jobCardId === b.jobCardId ? ghost.left : xOf(b.start!)
                              const w = Math.max(6, xOf(b.end!) - xOf(b.start!))
                              if (left > width) return null
                              return (
                                <div key={b.jobCardId} role="button" tabIndex={0}
                                  aria-label={`${b.woNo} ${b.jcNo}, ${when(b.start)} to ${when(b.end)}${b.pinned ? ', pinned' : ''}`}
                                  title={`${b.woNo} · ${b.jcNo} (op ${b.sequence})\n${when(b.start)} → ${when(b.end)} · ${b.minutes} min${b.inProgress ? '\nRunning now' : ''}${b.pinned ? '\nPinned by a planner' : ''}`}
                                  onPointerDown={(e) => onDown(e, b)}
                                  className={cn('absolute top-1.5 flex h-8 items-center gap-1 overflow-hidden rounded px-1.5 text-2xs font-medium text-white',
                                    colourOf(b.woId), b.inProgress && 'ring-2 ring-offset-1 ring-emerald-400', canPlan && !b.inProgress && 'cursor-grab active:cursor-grabbing',
                                    ghost?.jobCardId === b.jobCardId && 'opacity-70')}
                                  style={{ left, width: w }}>
                                  {b.pinned && <Pin className="h-3 w-3 shrink-0" aria-hidden />}
                                  <span className="truncate">{b.woNo} · op {b.sequence}</span>
                                </div>
                              )
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
              {canPlan && data.bars.some((b) => b.pinned) && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {data.bars.filter((b) => b.pinned).map((b) => (
                    <Button key={b.jobCardId} size="sm" variant="outline" disabled={pin.isPending} onClick={() => pin.mutate({ jobCardId: b.jobCardId, start: null })}>
                      Unpin {b.woNo} op {b.sequence}
                    </Button>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Batches — planned finish</CardTitle></CardHeader>
            <CardContent>
              <DataTable tableId="pages-production-scheduling-orders" columns={woColumns} data={data.workOrders} emptyMessage="No released batches." />
            </CardContent>
          </Card>

          <CanDeliverCard />
        </>
      )}
    </div>
  )
}

function CanDeliverCard() {
  const [itemId, setItemId] = useState('')
  const [qty, setQty] = useState('100')
  const [by, setBy] = useState(() => toLocalDay(new Date(Date.now() + 14 * 86_400_000)))
  const [answer, setAnswer] = useState<CanDeliver | null>(null)
  const ask = useMutation({
    mutationFn: () => productionApi.canDeliver({ itemId, qty: Number(qty), by }),
    onSuccess: setAnswer,
    onError: (e) => { setAnswer(null); toast({ title: 'Cannot check', description: errText(e), variant: 'destructive' }) },
  })
  const qtyOk = Number.isInteger(Number(qty)) && Number(qty) >= 1
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><CalendarCheck className="h-5 w-5" aria-hidden />Can we deliver?</CardTitle>
        <CardDescription>Plans the pieces after all open work (nothing already promised moves) with the item's routing times.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <form className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4 lg:items-end" onSubmit={(e) => { e.preventDefault(); if (itemId && qtyOk) ask.mutate() }}>
          <div className="space-y-1.5 sm:col-span-2"><Label>Item</Label><ItemCombobox value={itemId} onChange={(id) => { setItemId(id); setAnswer(null) }} /></div>
          <div className="space-y-1.5"><Label htmlFor="cd-qty">Pieces</Label>
            <Input id="cd-qty" type="number" min={1} step={1} value={qty} onChange={(e) => setQty(e.target.value)} aria-invalid={!qtyOk} /></div>
          <div className="space-y-1.5"><Label htmlFor="cd-by">By</Label>
            <DateInput id="cd-by" value={by} onChange={(e) => setBy(e.target.value)} /></div>
          <Button type="submit" className="sm:col-span-2 lg:col-span-4 lg:w-fit" disabled={!itemId || !qtyOk || !by || ask.isPending}>{ask.isPending ? 'Planning…' : 'Check'}</Button>
        </form>
        {answer && (
          <div className={cn('rounded-md border p-3 text-sm', answer.possible ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-red-200 bg-red-50 text-red-900')} role="status">
            <p className="font-semibold">
              {answer.possible ? 'Yes' : 'No'} — {answer.qty} pcs of {answer.item.code} {answer.plannedFinish ? <>would be ready <b>{when(answer.plannedFinish)}</b></> : 'cannot be planned'}
              {' '}(asked by {formatDate(answer.by)}).
            </p>
            {answer.missingMachineTypes.length > 0 && <p className="mt-1">No active machine for: {answer.missingMachineTypes.join(', ')}.</p>}
            <ul className="mt-2 space-y-0.5 text-xs">
              {answer.steps.map((s) => <li key={s.sequence}>Op {s.sequence} · {s.machineType} · {s.minutes} min · {when(s.start)} → {when(s.end)}</li>)}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
