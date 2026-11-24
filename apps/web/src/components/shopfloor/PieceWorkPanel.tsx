import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Wrench, BadgeCheck, ArrowDownToLine, Cog, ArrowUpFromLine, Ruler, Scissors, RefreshCw, Hourglass, MoreHorizontal,
  Square, Check, X, RotateCcw, Plus, Layers, Timer, ChevronDown, ChevronUp, Cpu, Hash, ArrowRight, CheckCircle2, Play,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { shopfloorApi, productionApi, storesApi } from '@/lib/api'
import { useLiveEvents } from '@/lib/live'
import { useElapsedSec } from '@/lib/serverClock'
import { cn } from '@/lib/utils'
import type { ActivityType, JobPiece, JobPieces, JobTimeline, PieceState } from '@/types'
import { apiMessage } from '@/lib/errors'

/** What is done to one piece, in order. Inspection and deburring are optional. */
const PIECE_STEPS: { key: ActivityType; label: string; icon: typeof Wrench; optional?: boolean }[] = [
  { key: 'LOADING', label: 'Loading', icon: ArrowDownToLine },
  { key: 'CYCLE', label: 'Cycle', icon: Cog },
  { key: 'UNLOADING', label: 'Unloading', icon: ArrowUpFromLine },
  { key: 'INSPECTION', label: 'Inspection', icon: Ruler, optional: true },
  { key: 'DEBURRING', label: 'Deburring', icon: Scissors, optional: true },
]
/** Job-level activities (not tied to a piece) */
const JOB_ACTIVITIES: { key: ActivityType; label: string; icon: typeof Wrench }[] = [
  { key: 'SETUP', label: 'Setup', icon: Wrench },
  { key: 'FIRST_PIECE', label: 'First piece', icon: BadgeCheck },
  { key: 'TOOL_CHANGE', label: 'Tool change', icon: RefreshCw },
  { key: 'WAITING', label: 'Waiting', icon: Hourglass },
  { key: 'OTHER', label: 'Other', icon: MoreHorizontal },
]
const LABEL: Record<ActivityType, string> = Object.fromEntries(
  [...PIECE_STEPS, ...JOB_ACTIVITIES].map((a) => [a.key, a.label]),
) as Record<ActivityType, string>
const TONE: Partial<Record<ActivityType, string>> = {
  SETUP: 'bg-violet-600', FIRST_PIECE: 'bg-violet-500', LOADING: 'bg-sky-600', CYCLE: 'bg-emerald-600',
  UNLOADING: 'bg-sky-600', INSPECTION: 'bg-teal-600', DEBURRING: 'bg-teal-500', TOOL_CHANGE: 'bg-amber-600',
  WAITING: 'bg-orange-600', OTHER: 'bg-slate-600',
}
const STATE_LABEL: Record<PieceState, string> = {
  AVAILABLE: 'Ready', IN_PROCESS: 'Started', REWORK: 'Rework', OK: 'OK', REJECTED: 'Rejected',
  WAITING_PREVIOUS: 'Not done at previous operation', REJECTED_EARLIER: 'Rejected earlier',
}
const STATE_DOT: Record<PieceState, string> = {
  AVAILABLE: 'bg-slate-300', IN_PROCESS: 'bg-sky-500', REWORK: 'bg-amber-500', OK: 'bg-emerald-500', REJECTED: 'bg-red-500',
  WAITING_PREVIOUS: 'bg-slate-200', REJECTED_EARLIER: 'bg-red-200',
}
const WORKABLE: PieceState[] = ['AVAILABLE', 'IN_PROCESS', 'REWORK']
const REJECT_REASONS = ['DIMENSION', 'TOOL_WEAR', 'MATERIAL', 'OPERATOR_ERROR', 'SETUP', 'MACHINE', 'OTHER']

const clock = (sec: number) => {
  const s = Number.isFinite(sec) ? Math.max(0, Math.floor(sec)) : 0   // NaN (unparseable start) → 00:00
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
}
const mins = (m: number | null | undefined) => (m === null || m === undefined ? '—' : m >= 60 ? `${(m / 60).toFixed(1)} h` : `${m.toFixed(1)} min`)
const errMsg = (e: unknown) => apiMessage(e) || 'Something went wrong'

/** Started / rework pieces first, then ready ones, in lot and number order */
const workOrder = (a: JobPiece, b: JobPiece) => {
  const rank = (p: JobPiece) => (p.state === 'IN_PROCESS' || p.state === 'REWORK' ? 0 : 1)
  return rank(a) - rank(b) || a.lotId.localeCompare(b.lotId) || a.pieceNo - b.pieceNo
}

interface Props {
  jobCardId: string
  woId: string
  jobStatus: string
  machineName?: string | null
  /** Work order quantity (default for a new lot) */
  woQty: number
  /** After anything that changes the job card (counts, status) */
  onChanged: () => void
}

/**
 * The operator's work on one job card, piece by piece:
 *   1. pick the piece (suggested next piece, list, or type its number)
 *   2. tap its steps in order — loading, cycle, unloading (inspection, deburring if done here); one timer runs
 *   3. finish the piece: OK / reject / rework → straight on to the next piece
 * Setup, tool change, waiting… are job-level timers. Everything updates live on every screen.
 */
export function PieceWorkPanel({ jobCardId, woId, jobStatus, machineName, woQty, onChanged }: Props) {
  const qc = useQueryClient()
  const started = jobStatus === 'IN_PROGRESS' || jobStatus === 'PAUSED'
  const { data, isError: piecesFailed, refetch: refetchPieces, isFetching: piecesFetching } = useQuery<JobPieces>({ queryKey: ['job-pieces', jobCardId], queryFn: () => shopfloorApi.getJobPieces(jobCardId) })
  const { data: timeline } = useQuery<JobTimeline>({ queryKey: ['job-timeline', jobCardId], queryFn: () => shopfloorApi.getJobTimeline(jobCardId) })

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['job-pieces', jobCardId] })
    void qc.invalidateQueries({ queryKey: ['job-timeline', jobCardId] })
    onChanged()
  }
  // Live: another tablet, the supervisor or this one on another tab changed something on this work order
  useLiveEvents(['job-activity', 'piece-completed', 'lot-created', 'job-started', 'job-completed'], (_e, d) => {
    if (d.jobCardId === jobCardId || d.woId === woId) refresh()
  })

  const lots = data?.lots ?? []
  const all = useMemo(() => data?.pieces ?? [], [data])
  const current = data?.current ?? null
  const [selectedId, setSelectedId] = useState<string | null>(null)
  useEffect(() => { if (current?.pieceId) setSelectedId(current.pieceId) }, [current?.pieceId])
  const selected = all.find((p) => p.id === selectedId) ?? null
  // A piece that is no longer workable here (finished elsewhere) is dropped
  useEffect(() => { if (selected && !WORKABLE.includes(selected.state)) setSelectedId(null) }, [selected])
  /** Shown after a piece is finished: what next */
  const [finished, setFinished] = useState<{ pieceId: string; pieceNo: number; result: string } | null>(null)
  const lotNoOf = (lotId: string) => lots.find((l) => l.id === lotId)?.lotNo ?? ''
  const workable = useMemo(() => all.filter((p) => WORKABLE.includes(p.state)).sort(workOrder), [all])
  // Never suggest the piece just finished (the list may still be refreshing)
  const suggestion = workable.find((p) => p.id !== selectedId && p.id !== finished?.pieceId) ?? null

  // Live timer of the running activity
  const runningSec = useElapsedSec(current?.startedAt)

  // Steps already done on the selected piece at this operation
  const doneSteps = useMemo(() => {
    if (!selected || !timeline) return new Set<string>()
    return new Set(timeline.logs.filter((l) => l.serialNo === selected.serialNo && !l.running).map((l) => l.activity))
  }, [selected, timeline])
  const nextStep = selected
    ? PIECE_STEPS.find((s) => !doneSteps.has(s.key) && !(current?.pieceId === selected.id && current.activity === s.key)) ?? null
    : null

  const startMutation = useMutation({
    mutationFn: (v: { activity: ActivityType; pieceId?: string | null }) => shopfloorApi.startActivity(jobCardId, { activity: v.activity, pieceId: v.pieceId ?? null }),
    onSuccess: refresh,
    onError: (e) => toast({ title: 'Cannot start', description: errMsg(e), variant: 'destructive' }),
  })
  const stopMutation = useMutation({
    mutationFn: () => shopfloorApi.stopActivity(jobCardId),
    onSuccess: refresh,
    onError: (e) => toast({ title: 'Error', description: errMsg(e), variant: 'destructive' }),
  })

  const [pickerOpen, setPickerOpen] = useState(false)
  const [rejectOpen, setRejectOpen] = useState(false)
  const [rejectReason, setRejectReason] = useState('')
  const resultMutation = useMutation({
    mutationFn: (v: { result: 'OK' | 'REJECTED' | 'REWORK'; reason?: string }) =>
      shopfloorApi.completePiece(jobCardId, selected!.id, { result: v.result, rejectReason: v.reason ?? null }),
    onSuccess: (_r, v) => {
      setRejectOpen(false)
      setRejectReason('')
      setFinished({ pieceId: selected!.id, pieceNo: selected!.pieceNo, result: v.result })
      if (v.result !== 'REWORK') setSelectedId(null)
      refresh()
    },
    onError: (e) => toast({ title: 'Cannot record the piece', description: errMsg(e), variant: 'destructive' }),
  })

  /** Picks a piece and (optionally) starts its loading right away */
  const choose = (p: JobPiece, startLoading: boolean) => {
    setSelectedId(p.id)
    setPickerOpen(false)
    setFinished(null)
    if (startLoading && started) startMutation.mutate({ activity: 'LOADING', pieceId: p.id })
  }

  // ── New lot ──
  const inLots = lots.reduce((s, l) => s + l.qty, 0)
  const [lotOpen, setLotOpen] = useState(false)
  const [lotQty, setLotQty] = useState('')
  const [materialLotId, setMaterialLotId] = useState('none')
  const { data: materialLotsRaw } = useQuery({
    queryKey: ['material-lots-available'],
    queryFn: () => storesApi.getMaterialLots({ status: 'AVAILABLE', pageSize: 100 }),
    enabled: lotOpen,
  })
  const materialLots: any[] = (materialLotsRaw as any)?.items ?? (Array.isArray(materialLotsRaw) ? materialLotsRaw : [])
  const lotMutation = useMutation({
    mutationFn: () => productionApi.createLot(woId, { qty: Number(lotQty), materialLotId: materialLotId === 'none' ? null : materialLotId }),
    onSuccess: (lot: any) => {
      toast({ title: `Lot ${lot?.lotNo} created`, description: `Pieces 1 to ${lot?.qty} are ready.` })
      setLotOpen(false)
      refresh()
    },
    onError: (e) => toast({ title: 'Cannot create the lot', description: errMsg(e), variant: 'destructive' }),
  })

  const counts = all.reduce<Record<string, number>>((acc, p) => { acc[p.state] = (acc[p.state] ?? 0) + 1; return acc }, {})
  const busy = startMutation.isPending || stopMutation.isPending || resultMutation.isPending
  const s = timeline?.summary
  const [showTimeline, setShowTimeline] = useState(false)

  // ── Lots not known yet: never offer "Create lot" then (it would make a duplicate lot) ──
  if (!data) {
    return piecesFailed ? (
      <div className="space-y-3 rounded-xl border border-red-200 bg-red-50 p-5 text-center text-red-800">
        <p className="font-semibold">Could not load the lots and pieces</p>
        <p className="text-sm">Check the connection and try again.</p>
        <Button variant="outline" className="h-12 px-6" disabled={piecesFetching} onClick={() => refetchPieces()}>
          <RefreshCw className="mr-2 h-4 w-4" />{piecesFetching ? 'Loading…' : 'Try again'}
        </Button>
      </div>
    ) : (
      <div className="rounded-xl border bg-card p-5 text-center text-muted-foreground">Loading lots and pieces…</div>
    )
  }

  // ── No lot yet ──
  if (lots.length === 0) {
    return (
      <div className="rounded-xl border-2 border-dashed border-border bg-card p-5 text-center space-y-3">
        <Layers className="mx-auto h-8 w-8 text-muted-foreground" />
        <p className="font-semibold">No lot for this work order yet</p>
        <p className="text-sm text-muted-foreground">Create a lot to number the pieces 1, 2, 3… Each piece is then traced by its lot and piece number, with its times and inspection results.</p>
        {jobStatus !== 'COMPLETED' && (
          <Button size="lg" className="h-14 px-8 text-lg" onClick={() => { setLotQty(String(Math.max(woQty - inLots, 1))); setMaterialLotId('none'); setLotOpen(true) }}>
            <Plus className="mr-2 h-5 w-5" />Create lot
          </Button>
        )}
        {lotModal()}
      </div>
    )
  }

  return (
    <div className="space-y-4">
      {/* ── NOW: machine → piece → activity ── */}
      <div className="overflow-hidden rounded-xl border bg-card shadow-sm">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b bg-muted/50 px-4 py-2 text-sm">
          <span className="flex items-center gap-1.5 font-medium"><Cpu className="h-4 w-4" />{machineName ?? 'Machine not set'}</span>
          <span className="text-muted-foreground">
            {counts.OK ?? 0} OK · {counts.REJECTED ?? 0} rejected · {workable.length} to do
            {counts.WAITING_PREVIOUS ? ` · ${counts.WAITING_PREVIOUS} waiting for previous operation` : ''}
          </span>
        </div>

        <div className="p-4 space-y-4">
          {/* Piece */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            {selected ? (
              <div>
                <p className="text-xs uppercase tracking-widest text-muted-foreground">Piece</p>
                <p className="text-4xl font-bold leading-tight tabular-nums">{selected.pieceNo}
                  <span className="ml-2 align-middle text-base font-normal text-muted-foreground">of lot {lotNoOf(selected.lotId)}</span>
                </p>
                <p className="font-mono text-sm text-muted-foreground">{selected.serialNo}{selected.state === 'REWORK' ? ' · rework' : ''}</p>
              </div>
            ) : (
              <div>
                <p className="text-xs uppercase tracking-widest text-muted-foreground">Piece</p>
                <p className="text-2xl font-bold text-amber-700">No piece selected</p>
              </div>
            )}
            {started && (
              <Button size="lg" variant={selected ? 'outline' : 'default'} className={cn('h-14 px-6 text-lg', !selected && 'animate-pulse')}
                onClick={() => setPickerOpen(true)} disabled={busy}>
                <Hash className="mr-2 h-5 w-5" />{selected ? 'Change piece' : 'Select piece'}
              </Button>
            )}
          </div>

          {/* Running timer */}
          {started && (
            <div className={cn('rounded-xl p-4 text-center text-white', current ? TONE[current.activity] : 'bg-slate-400')}>
              {current ? (
                <>
                  <p className="text-sm uppercase tracking-widest opacity-90">{LABEL[current.activity]}{current.pieceNo ? ` · piece ${current.pieceNo}` : ''}</p>
                  <p className="font-mono text-6xl font-bold tabular-nums">{clock(runningSec)}</p>
                </>
              ) : (
                <>
                  <p className="text-sm uppercase tracking-widest opacity-90">No timer running</p>
                  <p className="font-mono text-6xl font-bold">--:--</p>
                </>
              )}
            </div>
          )}

          {!started && <p className="rounded-lg bg-amber-50 p-3 text-center text-sm text-amber-800">Start the job below to begin recording pieces and times.</p>}

          {/* Piece steps */}
          {started && (
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Piece steps {selected ? `· piece ${selected.pieceNo}` : ''}</p>
              <div className="grid grid-cols-5 gap-2">
                {PIECE_STEPS.map((step) => {
                  const running = current?.activity === step.key && current?.pieceId === selected?.id && !!selected
                  const done = doneSteps.has(step.key)
                  const isNext = nextStep?.key === step.key
                  const Icon = step.icon
                  return (
                    <button
                      key={step.key}
                      type="button"
                      disabled={!selected || busy || running}
                      onClick={() => startMutation.mutate({ activity: step.key, pieceId: selected!.id })}
                      className={cn(
                        'relative flex h-24 flex-col items-center justify-center gap-1 rounded-xl border-2 text-sm font-semibold transition-colors disabled:cursor-not-allowed',
                        running ? `${TONE[step.key]} border-transparent text-white`
                          : isNext ? 'border-primary bg-primary/10 text-primary ring-2 ring-primary/40'
                          : done ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                          : 'border-border bg-muted/50 text-foreground',
                        !selected && 'opacity-40',
                      )}
                    >
                      {done && !running && <CheckCircle2 className="absolute right-1.5 top-1.5 h-4 w-4 text-emerald-600" />}
                      <Icon className="h-7 w-7" />
                      {step.label}
                      {isNext && !running && <span className="text-2xs font-bold uppercase tracking-wide">Next</span>}
                      {step.optional && !isNext && !running && <span className="text-2xs font-normal text-muted-foreground">if done here</span>}
                    </button>
                  )
                })}
              </div>
              {!selected && <p className="text-center text-sm text-amber-700">Select the piece to start loading.</p>}
            </div>
          )}

          {/* Finish the piece */}
          {started && selected && (
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Finish piece {selected.pieceNo}</p>
              <div className="grid grid-cols-3 gap-2">
                <Button className="h-16 bg-emerald-600 text-lg hover:bg-emerald-700" disabled={busy} onClick={() => resultMutation.mutate({ result: 'OK' })}>
                  <Check className="mr-2 h-6 w-6" />Piece OK
                </Button>
                <Button variant="destructive" className="h-16 text-lg" disabled={busy} onClick={() => setRejectOpen(true)}>
                  <X className="mr-2 h-6 w-6" />Reject
                </Button>
                <Button variant="outline" className="h-16 border-amber-400 text-lg text-amber-800 hover:bg-amber-50" disabled={busy}
                  onClick={() => resultMutation.mutate({ result: 'REWORK' })}>
                  <RotateCcw className="mr-2 h-6 w-6" />Rework
                </Button>
              </div>
            </div>
          )}

          {/* Job-level activities */}
          {started && (
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Other work on this job</p>
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                {JOB_ACTIVITIES.map((a) => {
                  const running = current?.activity === a.key
                  const Icon = a.icon
                  return (
                    <button key={a.key} type="button" disabled={busy || running}
                      onClick={() => startMutation.mutate({ activity: a.key, pieceId: a.key === 'FIRST_PIECE' ? selectedId : null })}
                      className={cn('flex h-16 flex-col items-center justify-center gap-0.5 rounded-lg border text-xs font-semibold',
                        running ? `${TONE[a.key]} border-transparent text-white` : 'border-border bg-card text-foreground hover:border-border/80')}>
                      <Icon className="h-5 w-5" />{a.label}
                    </button>
                  )
                })}
                <button type="button" disabled={!current || busy} onClick={() => stopMutation.mutate()}
                  className="flex h-16 flex-col items-center justify-center gap-0.5 rounded-lg border border-border bg-card text-xs font-semibold text-foreground disabled:opacity-40">
                  <Square className="h-5 w-5" />Stop timer
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ── Lot progress ── */}
      <div className="rounded-xl border bg-card p-4 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="flex items-center gap-2 font-semibold"><Layers className="h-5 w-5" />Lot progress at this operation</p>
          {jobStatus !== 'COMPLETED' && inLots < woQty && (
            <Button variant="outline" size="sm" onClick={() => { setLotQty(String(Math.max(woQty - inLots, 1))); setMaterialLotId('none'); setLotOpen(true) }}>
              <Plus className="mr-1 h-4 w-4" />New lot
            </Button>
          )}
        </div>
        {lots.map((l) => {
          const mine = all.filter((p) => p.lotId === l.id)
          const ok = mine.filter((p) => p.state === 'OK').length
          const rej = mine.filter((p) => p.state === 'REJECTED' || p.state === 'REJECTED_EARLIER').length
          return (
            <div key={l.id} className="space-y-1.5">
              <div className="flex flex-wrap justify-between gap-2 text-sm">
                <span><span className="font-mono font-semibold">{l.lotNo}</span>{l.materialLotNo ? <span className="text-muted-foreground"> · heat {l.materialLotNo}</span> : null}</span>
                <span className="tabular-nums text-muted-foreground">{ok} OK · {rej} rej · {mine.length - ok - rej} open of {l.qty}</span>
              </div>
              <div className="flex h-3 overflow-hidden rounded-full bg-muted">
                <div className="bg-emerald-500" style={{ width: `${(ok / Math.max(l.qty, 1)) * 100}%` }} />
                <div className="bg-red-500" style={{ width: `${(rej / Math.max(l.qty, 1)) * 100}%` }} />
              </div>
              <div className="flex flex-wrap gap-1">
                {mine.map((p) => (
                  <button key={p.id} type="button" title={`Piece ${p.pieceNo} · ${STATE_LABEL[p.state]}`}
                    disabled={!started || !WORKABLE.includes(p.state)} onClick={() => choose(p, false)}
                    className={cn('h-7 min-w-7 rounded px-1 text-xs font-semibold tabular-nums text-white disabled:cursor-default', STATE_DOT[p.state],
                      (p.state === 'AVAILABLE' || p.state === 'WAITING_PREVIOUS') && 'text-foreground',
                      selectedId === p.id && 'ring-2 ring-primary ring-offset-1')}>
                    {p.pieceNo}
                  </button>
                ))}
              </div>
            </div>
          )
        })}
      </div>

      {/* ── Time on this operation ── */}
      {s && timeline!.logs.length > 0 && (
        <div className="rounded-xl border bg-card p-4 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <p className="flex items-center gap-2 font-semibold"><Timer className="h-5 w-5" />Time on this operation</p>
            <Button variant="ghost" size="sm" onClick={() => setShowTimeline((v) => !v)}>
              {showTimeline ? <ChevronUp className="mr-1 h-4 w-4" /> : <ChevronDown className="mr-1 h-4 w-4" />}Timeline
            </Button>
          </div>
          <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
            <Stat label="Setup" value={mins(s.actual.setupMin)} plan={s.planned ? mins(s.planned.setupMin) : undefined} />
            <Stat label="Cycle / pc" value={mins(s.actual.cycleMinPerPiece)} plan={s.planned ? mins(s.planned.cycleMin) : undefined} />
            <Stat label="Load + unload / pc" value={mins(s.actual.handlingMinPerPiece)} />
            <Stat label="Pieces done" value={`${s.ok} OK · ${s.rejected} rej`} />
          </div>
          {showTimeline && (
            <ul className="max-h-72 divide-y overflow-y-auto text-sm">
              {timeline!.logs.map((l) => (
                <li key={l.id} className="flex items-center justify-between gap-2 py-1.5">
                  <span className={cn(l.running && 'font-semibold text-emerald-700')}>
                    {LABEL[l.activity]}{l.pieceNo ? ` · piece ${l.pieceNo}` : ''}
                    <span className="ml-2 text-xs text-muted-foreground">{new Date(l.startedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                  </span>
                  <span className="font-mono tabular-nums">{l.running ? 'running' : clock(l.seconds)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* ── Piece picker ── */}
      <PiecePicker
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        pieces={all}
        lots={lots.map((l) => ({ id: l.id, lotNo: l.lotNo }))}
        selectedId={selectedId}
        onChoose={choose}
      />

      {/* ── After a piece: what next ── */}
      <Modal open={!!finished} onOpenChange={(o) => { if (!o) setFinished(null) }} size="sm"
        title={finished ? `Piece ${finished.pieceNo} ${finished.result === 'OK' ? 'OK' : finished.result === 'REJECTED' ? 'rejected' : 'sent to rework'}` : ''}>
        <div className="space-y-3">
          <div className="flex items-center gap-3 rounded-lg bg-emerald-50 p-3 text-emerald-900">
            <CheckCircle2 className="h-6 w-6 shrink-0" />
            <p className="text-sm">Recorded on the job card. {workable.filter((p) => p.id !== finished?.pieceId || finished?.result === 'REWORK').length} pieces left to do here.</p>
          </div>
          {suggestion ? (
            <Button className="h-16 w-full text-lg" onClick={() => choose(suggestion, true)}>
              <Play className="mr-2 h-5 w-5" />Next: piece {suggestion.pieceNo} — start loading
            </Button>
          ) : (
            <p className="rounded-lg bg-muted/50 p-3 text-center text-sm">No more pieces to do at this operation. Finish the job card below when you are done.</p>
          )}
          <div className="grid grid-cols-2 gap-2">
            <Button variant="outline" className="h-12" onClick={() => { setFinished(null); setPickerOpen(true) }}>
              <Hash className="mr-2 h-4 w-4" />Choose another piece
            </Button>
            <Button variant="ghost" className="h-12" onClick={() => setFinished(null)}>Not now</Button>
          </div>
        </div>
      </Modal>

      <Modal open={rejectOpen} onOpenChange={setRejectOpen} title={`Reject piece ${selected?.pieceNo ?? ''} — why?`} size="sm"
        footer={<>
          <Button variant="outline" onClick={() => setRejectOpen(false)}>Cancel</Button>
          <Button variant="destructive" disabled={!rejectReason || resultMutation.isPending}
            onClick={() => resultMutation.mutate({ result: 'REJECTED', reason: rejectReason })}>Reject piece</Button>
        </>}>
        <div className="grid grid-cols-2 gap-2">
          {REJECT_REASONS.map((r) => (
            <button key={r} type="button" onClick={() => setRejectReason(r)}
              className={cn('h-14 rounded-lg border-2 text-sm font-semibold', rejectReason === r ? 'border-red-500 bg-red-50 text-red-800' : 'border-border')}>
              {r.replace(/_/g, ' ')}
            </button>
          ))}
        </div>
      </Modal>

      {lotModal()}
    </div>
  )

  function lotModal() {
    return (
      <Modal open={lotOpen} onOpenChange={setLotOpen} title="New production lot" size="sm"
        footer={<>
          <Button variant="outline" onClick={() => setLotOpen(false)}>Cancel</Button>
          <Button disabled={!Number(lotQty) || lotMutation.isPending} onClick={() => lotMutation.mutate()}>Create lot</Button>
        </>}>
        <div className="space-y-4 text-left">
          <FormField label="Number of pieces" hint={`${Math.max(woQty - inLots, 0)} pieces of this work order are not in a lot yet`}>
            <Input type="number" inputMode="numeric" enterKeyHint="done" min={1} value={lotQty} onChange={(e) => setLotQty(e.target.value)} className="h-12 text-lg" />
          </FormField>
          <FormField label="Made from material lot / heat" hint="For traceability back to the material certificate">
            <Select value={materialLotId} onValueChange={setMaterialLotId}>
              <SelectTrigger className="h-12"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Not recorded</SelectItem>
                {materialLots.map((m: any) => (
                  <SelectItem key={m.id} value={m.id}>{m.lotNo}{m.material?.name ? ` · ${m.material.name}` : m.materialName ? ` · ${m.materialName}` : ''}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
        </div>
      </Modal>
    )
  }
}

/** Choose the piece: suggested next one, type its number, or pick from the list. */
function PiecePicker({ open, onOpenChange, pieces, lots, selectedId, onChoose }: {
  open: boolean
  onOpenChange: (o: boolean) => void
  pieces: JobPiece[]
  lots: { id: string; lotNo: string }[]
  selectedId: string | null
  onChoose: (p: JobPiece, startLoading: boolean) => void
}) {
  const [lotId, setLotId] = useState<string>('')
  const [typed, setTyped] = useState('')
  const [showBlocked, setShowBlocked] = useState(false)
  useEffect(() => { if (open) { setTyped(''); setLotId(lots.length === 1 ? lots[0].id : ''); setShowBlocked(false) } }, [open, lots])

  const inLot = pieces.filter((p) => !lotId || p.lotId === lotId)
  const workable = inLot.filter((p) => WORKABLE.includes(p.state)).sort(workOrder)
  const continuing = workable.filter((p) => p.state !== 'AVAILABLE')
  const ready = workable.filter((p) => p.state === 'AVAILABLE')
  const blocked = inLot.filter((p) => !WORKABLE.includes(p.state))
  const next = workable.find((p) => p.id !== selectedId) ?? null
  const lotNo = (id: string) => lots.find((l) => l.id === id)?.lotNo ?? ''

  const typedPiece = typed ? inLot.find((p) => p.pieceNo === Number(typed)) : undefined
  const typedProblem = typed && !typedPiece ? `No piece ${typed}${lotId ? ' in this lot' : ''}`
    : typedPiece && !WORKABLE.includes(typedPiece.state) ? `Piece ${typed}: ${STATE_LABEL[typedPiece.state].toLowerCase()}` : ''

  const row = (p: JobPiece) => (
    <button key={p.id} type="button" onClick={() => onChoose(p, true)}
      className={cn('flex w-full items-center justify-between gap-3 rounded-lg border px-4 py-3 text-left hover:border-primary hover:bg-primary/5',
        p.id === selectedId && 'border-primary bg-primary/5')}>
      <span className="flex items-center gap-3">
        <span className={cn('h-3 w-3 rounded-full', STATE_DOT[p.state])} />
        <span className="text-2xl font-bold tabular-nums">{p.pieceNo}</span>
        <span className="font-mono text-xs text-muted-foreground">{p.serialNo}</span>
      </span>
      <span className="flex items-center gap-2 text-sm text-muted-foreground">{STATE_LABEL[p.state]}<ArrowRight className="h-4 w-4" /></span>
    </button>
  )

  return (
    <Modal open={open} onOpenChange={onOpenChange} title="Which piece are you working on?" size="md">
      <div className="max-h-[70vh] space-y-4 overflow-y-auto pr-1">
        {lots.length > 1 && (
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => setLotId('')} className={cn('rounded-full border px-3 py-1.5 text-sm', !lotId && 'border-primary bg-primary/10 font-semibold')}>All lots</button>
            {lots.map((l) => (
              <button key={l.id} type="button" onClick={() => setLotId(l.id)}
                className={cn('rounded-full border px-3 py-1.5 font-mono text-sm', lotId === l.id && 'border-primary bg-primary/10 font-semibold')}>{l.lotNo}</button>
            ))}
          </div>
        )}

        {next && (
          <Button className="h-16 w-full text-lg" onClick={() => onChoose(next, true)}>
            <Play className="mr-2 h-5 w-5" />Next: piece {next.pieceNo}{lots.length > 1 ? ` (${lotNo(next.lotId)})` : ''} — start loading
          </Button>
        )}

        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (typedPiece && !typedProblem) onChoose(typedPiece, true) }}>
          <Input inputMode="numeric" pattern="[0-9]*" placeholder="Type piece number" value={typed}
            onChange={(e) => setTyped(e.target.value.replace(/\D/g, ''))} className="h-14 text-xl" aria-label="Piece number" />
          <Button type="submit" className="h-14 px-6" disabled={!typedPiece || !!typedProblem}>Go</Button>
        </form>
        {typedProblem && <p className="-mt-2 text-sm text-destructive">{typedProblem}</p>}

        {continuing.length > 0 && (
          <section className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Continue — started or rework</p>
            {continuing.map(row)}
          </section>
        )}
        <section className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Ready ({ready.length})</p>
          {ready.length ? ready.slice(0, 60).map(row) : <p className="text-sm text-muted-foreground">No ready pieces.</p>}
          {ready.length > 60 && <p className="text-xs text-muted-foreground">+{ready.length - 60} more — type the piece number above.</p>}
        </section>
        {blocked.length > 0 && (
          <section className="space-y-2">
            <button type="button" className="text-xs font-semibold uppercase tracking-widest text-muted-foreground" onClick={() => setShowBlocked((v) => !v)}>
              Not available here ({blocked.length}) {showBlocked ? '▲' : '▼'}
            </button>
            {showBlocked && (
              <ul className="space-y-1 text-sm text-muted-foreground">
                {blocked.map((p) => (
                  <li key={p.id} className="flex items-center gap-2"><span className={cn('h-2.5 w-2.5 rounded-full', STATE_DOT[p.state])} />
                    Piece {p.pieceNo} · {STATE_LABEL[p.state]}</li>
                ))}
              </ul>
            )}
          </section>
        )}
      </div>
    </Modal>
  )
}

function Stat({ label, value, plan }: { label: string; value: string; plan?: string }) {
  return (
    <div className="rounded-lg border bg-muted/50 p-2.5">
      <p className="text-xs uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="font-semibold tabular-nums">{value}</p>
      {plan && <p className="text-xs text-muted-foreground">plan {plan}</p>}
    </div>
  )
}
