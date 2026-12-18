// Measuring a piece on the tablet, calculator style: one dimension at a time with its limits, a big keypad, the
// value turns green inside the limits and red outside. Save stores the readings (judged OK / NG); a setting piece's
// readings go into the setting approval report. After saving: one tap to record the piece OK, or reject / rework it
// with the out-of-limit dimensions as the reason.
import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, ChevronLeft, ChevronRight, Delete, RotateCcw, Ruler, X } from 'lucide-react'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { toast } from '@/components/ui/use-toast'
import { shopfloorApi } from '@/lib/api'
import { cn } from '@/lib/utils'
import type { MeasureSheet } from '@/types/production'
import { errMsg } from './taskUi'
import { useHotkeys } from '@/hooks/useHotkeys'
import { useClaimPiece, usePieceClaims } from './pieceClaims'

type Dim = MeasureSheet['dimensions'][number]

/** Why a piece is bad without measuring it */
const BAD_REASONS = ['Broken / damaged', 'Chipped / dent', 'Bad material / blank', 'Visual defect', 'Wrong operation', 'Other']

const fmt = (n: number | null | undefined) => (n == null ? '' : String(+n.toFixed(4)))
const judge = (d: Dim, v: string): 'OK' | 'NG' | null => {
  const n = Number(v)
  if (v === '' || v === '-' || v === '.' || !Number.isFinite(n)) return null
  if (d.lower == null && d.upper == null) return null
  if (d.lower != null && n < d.lower) return 'NG'
  if (d.upper != null && n > d.upper) return 'NG'
  return 'OK'
}
const limitText = (d: Dim) =>
  d.lower != null && d.upper != null ? `${fmt(d.lower)} – ${fmt(d.upper)}` : d.lower != null ? `min ${fmt(d.lower)}` : d.upper != null ? `max ${fmt(d.upper)}` : 'no limits'

export function MeasureDialog({ taskId, open, onOpenChange, pieceId: startPiece, canRecord, onOk, onReject, onRework, onChangeResult, canSelfApprove, setupOpen, onSelfApproved, pieceStates }: {
  taskId: string
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The piece to start on (the selected / last one); else the first setting piece, else the first piece */
  pieceId?: string | null
  /** The task is started and results may be recorded */
  canRecord: boolean
  onOk: (pieceId: string) => void
  onReject: (pieceId: string, reason: string) => void
  onRework: (pieceId: string, reason: string) => void
  /** A piece already OK / rejected here: change it (found bad later, or good after all) */
  onChangeResult?: (pieceId: string, result: 'OK' | 'REJECTED', reason?: string) => void
  /** Setter / programmer: may approve the setting himself once the setting pieces are in limits */
  canSelfApprove?: boolean
  /** The setting is not approved yet (first-off / trial pending) */
  setupOpen?: boolean
  onSelfApproved?: () => void
  /** Each piece's state at this job (id → READY / OK / REJECTED …) — colours the piece cards */
  pieceStates?: Record<string, string>
}) {
  const qc = useQueryClient()
  const { data: sheet, isLoading } = useQuery({
    queryKey: ['measure-sheet', taskId],
    queryFn: () => shopfloorApi.getMeasureSheet(taskId),
    enabled: open,
  })
  const dims = useMemo(() => sheet?.dimensions ?? [], [sheet])
  const pieces = sheet?.pieces ?? []
  const [pieceIdx, setPieceIdx] = useState(0)
  const [dimIdx, setDimIdx] = useState(0)
  const [values, setValues] = useState<Record<string, string>>({})
  const [saved, setSaved] = useState<{ result: 'OK' | 'NG'; outOfLimits: string[]; setting: boolean } | null>(null)
  // A piece that is bad without measuring (broken, chipped…): the reason picked
  const [badOpen, setBadOpen] = useState(false)
  const [badReason, setBadReason] = useState('')

  const piece = pieces[pieceIdx]
  // Pieces other operators have open right now (live): they cannot be picked here
  const busy = usePieceClaims(taskId, open)
  const FINISHED = ['OK', 'REJECTED', 'REJECTED_EARLIER']
  const isFinished = (id: string) => FINISHED.includes(pieceStates?.[id] ?? '')
  // The piece open here is held for this tablet; someone faster → move on to a free piece
  useClaimPiece(taskId, open ? piece?.id : null, (by) => {
    toast({ title: `Piece ${piece?.pieceNo} is in use by ${by}`, description: 'Pick another piece.', variant: 'destructive' })
    const free = pieces.findIndex((p, i) => i !== pieceIdx && !busy[p.id] && !isFinished(p.id))
    if (free >= 0) setPieceIdx(free)
  })
  // Start on the asked piece, else the first setting piece without readings, else the first piece
  useEffect(() => {
    if (!open || !pieces.length) return
    const free = (i: number) => i >= 0 && !busy[pieces[i].id]
    const at = startPiece ? pieces.findIndex((p) => p.id === startPiece) : -1
    const setting = pieces.findIndex((p) => p.setting && !Object.keys(p.readings).length && !busy[p.id])
    const open1 = pieces.findIndex((p) => !Object.keys(p.readings).length && !isFinished(p.id) && !busy[p.id])
    setPieceIdx(free(at) ? at : setting >= 0 ? setting : open1 >= 0 ? open1 : 0)
  }, [open, !!sheet]) // eslint-disable-line react-hooks/exhaustive-deps
  // A piece's readings so far fill the boxes
  useEffect(() => {
    if (!piece) return
    setValues(Object.fromEntries(Object.entries(piece.readings).map(([k, r]) => [k, r.value != null ? fmt(r.value) : ''])))
    setDimIdx(0)
    setSaved(null)
    setBadOpen(false)
    setBadReason('')
  }, [piece?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const dim = dims[dimIdx]
  const value = dim ? values[dim.id] ?? '' : ''
  const state = dim ? judge(dim, value) : null
  const filled = dims.filter((d) => (values[d.id] ?? '') !== '').length
  const ngDims = useMemo(() => dims.filter((d) => judge(d, values[d.id] ?? '') === 'NG'), [dims, values])

  const setValue = (v: string) => { if (!dim) return; setValues((x) => ({ ...x, [dim.id]: v })); setSaved(null) }
  // Changed since the last save? (the saved readings count as saved — no need to save them again)
  const savedValue = (d: Dim) => { const r = piece?.readings[d.id]; return r?.value != null ? fmt(r.value) : '' }
  const dirty = !!piece && dims.some((d) => (values[d.id] ?? '') !== savedValue(d))
  const hasSaved = !!piece && Object.keys(piece.readings).length > 0
  const savedNg = dims.filter((d) => piece?.readings[d.id]?.result === 'NG')
  const result = saved ?? (hasSaved && !dirty
    ? { result: (savedNg.length ? 'NG' : 'OK') as 'OK' | 'NG', outOfLimits: savedNg.map((d) => `${d.balloonNo ? `#${d.balloonNo} ` : ''}${d.name}`), setting: !!piece?.setting }
    : null)
  const pieceState = piece ? pieceStates?.[piece.id] : undefined
  const press = (k: string) => {
    if (!dim) return
    if (k === 'C') return setValue('')
    if (k === '⌫') return setValue(value.slice(0, -1))
    if (k === '±') return setValue(value.startsWith('-') ? value.slice(1) : `-${value}`)
    if (k === '.' && value.includes('.')) return
    if (value.replace(/[-.]/g, '').length >= 9) return
    setValue(value + k)
  }
  const next = () => setDimIdx((i) => Math.min(dims.length - 1, i + 1))
  const prev = () => setDimIdx((i) => Math.max(0, i - 1))
  // "= Nominal": a gauge check passed, or the value right on nominal
  const nominal = () => { if (dim?.nominal != null) { setValue(fmt(dim.nominal)); next() } }

  const save = useMutation({
    mutationFn: () => shopfloorApi.saveTaskMeasurements(taskId, piece!.id, dims
      .filter((d) => (values[d.id] ?? '') !== '' && Number.isFinite(Number(values[d.id])))
      .map((d) => ({ dimensionId: d.id, measured: Number(values[d.id]) })), piece!.measuredAt),
    onSuccess: (r) => {
      setSaved(r)
      void qc.invalidateQueries({ queryKey: ['measure-sheet', taskId] })
      toast({ title: r.result === 'OK' ? `Piece ${piece?.pieceNo}: all in limits` : `Piece ${piece?.pieceNo}: ${r.outOfLimits.length} out of limits`, description: r.setting ? 'Saved in the setting approval report' : undefined })
    },
    onError: (e) => {
      // Someone else saved this piece meanwhile: show their readings first
      if ((e as { response?: { status?: number } })?.response?.status === 409) void qc.invalidateQueries({ queryKey: ['measure-sheet', taskId] })
      toast({ title: 'Readings not saved', description: errMsg(e), variant: 'destructive' })
    },
  })
  // Keyboard (works without touching the screen): the reading, dimensions, pieces, nominal, Piece OK
  const lastDim = dimIdx >= dims.length - 1
  const pieceStep = (d: 1 | -1) => {
    for (let i = pieceIdx + d; i >= 0 && i < pieces.length; i += d) if (!busy[pieces[i].id]) { setPieceIdx(i); return }
  }
  useHotkeys({
    ...Object.fromEntries('0123456789'.split('').map((k) => [k, () => press(k)])),
    '.': () => press('.'), ',': () => press('.'), '-': () => press('±'),
    backspace: () => press('⌫'), delete: () => press('C'),
    enter: () => { if (lastDim) { if (dirty && filled && !save.isPending) save.mutate() } else next() },
    arrowright: () => next(), arrowdown: () => next(), arrowleft: () => prev(), arrowup: () => prev(),
    ']': () => pieceStep(1), pagedown: () => pieceStep(1), '[': () => pieceStep(-1), pageup: () => pieceStep(-1),
    n: () => nominal(),
    o: () => { if (piece && result?.result === 'OK' && canRecord && !FINISHED.includes(pieceState ?? '')) done(() => onOk(piece.id)) },
  }, open && dims.length > 0)
  const approve = useMutation({
    mutationFn: () => shopfloorApi.selfApproveSetup(taskId, piece?.id),
    onSuccess: () => { toast({ title: 'Setting approved', description: 'Pieces can be recorded OK now.' }); onSelfApproved?.(); onOpenChange(false) },
    onError: (e) => toast({ title: 'Cannot approve the setting', description: errMsg(e), variant: 'destructive' }),
  })

  const reason = `Out of limits: ${(result?.outOfLimits ?? ngDims.map((d) => `${d.balloonNo ? `#${d.balloonNo} ` : ''}${d.name}`)).join(', ')}`
  // Recorded: straight on to the next piece still to do (closes when none is left)
  const done = (fn: () => void) => {
    fn()
    const nextIdx = pieces.findIndex((p, i) => i > pieceIdx && !isFinished(p.id) && !busy[p.id])
    const anyIdx = nextIdx >= 0 ? nextIdx : pieces.findIndex((p, i) => i !== pieceIdx && !isFinished(p.id) && !busy[p.id])
    if (anyIdx >= 0) setPieceIdx(anyIdx)
    else onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[100dvh] w-screen max-w-none flex-col gap-0 overflow-hidden rounded-none p-0 sm:h-[min(94dvh,46rem)] sm:w-[96vw] sm:max-w-5xl sm:rounded-lg">
        <DialogTitle className="sr-only">Measure piece</DialogTitle>
        {isLoading || !sheet ? (
          <p className="p-10 text-center text-muted-foreground">Loading the dimensions…</p>
        ) : !piece ? (
          <p className="p-10 text-center text-muted-foreground">No pieces in this task.</p>
        ) : (
          <>
          {/* ── Header: the pieces (tap one to measure it) ── */}
          <div className="flex shrink-0 items-center gap-2 border-b bg-muted/30 py-2 pl-3 pr-12">
              {/* Pieces as cards: tap one to measure it */}
              <div className="flex min-w-0 flex-1 gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:thin]">
                {pieces.map((p, i) => {
                  const st = pieceStates?.[p.id]
                  const rs = Object.values(p.readings)
                  const ng = rs.some((r) => r.result === 'NG')
                  const measured = rs.length > 0
                  const on = i === pieceIdx
                  const by = busy[p.id]
                  return (
                    <button key={p.id} type="button" onClick={() => setPieceIdx(i)} disabled={!!by} title={by ? `In use by ${by}` : p.serialNo}
                      className={cn('relative flex h-11 w-11 shrink-0 flex-col sm:h-12 sm:w-12 items-center justify-center rounded-xl border-2 font-black tabular-nums transition-all active:scale-95 disabled:cursor-not-allowed',
                        on ? 'border-primary bg-primary text-primary-foreground shadow-md'
                          : by ? 'border-dashed border-slate-400 bg-slate-100 text-slate-400'
                          : ng ? 'border-red-300 bg-red-50 text-red-700'
                            : st === 'OK' ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                              : st === 'REJECTED' || st === 'REJECTED_EARLIER' ? 'border-red-200 bg-red-50 text-red-400 line-through'
                                : measured ? 'border-sky-300 bg-sky-50 text-sky-900'
                                  : 'border-border bg-background text-foreground')}>
                      <span className="text-lg leading-none">{p.pieceNo}</span>
                      <span className="mt-0.5 text-2xs font-semibold uppercase leading-none">
                        {by ? `🔒 ${by.split(' ')[0]}` : ng ? 'out' : st === 'OK' ? 'OK' : st === 'REJECTED' ? 'rej.' : measured ? 'meas.' : p.setting ? 'setting' : ''}
                      </span>
                      {p.setting && !on && <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-amber-500" />}
                    </button>
                  )
                })}
              </div>
          </div>

          {/* Phone: one column (details, then keypad) that scrolls · from sm: details | keypad side by side, no scroll */}
          <div className={cn('flex min-h-0 flex-1 flex-col overflow-y-auto sm:grid sm:overflow-hidden', dims.length > 0 && 'sm:grid-cols-[minmax(0,1fr)_13.5rem] lg:grid-cols-[minmax(0,1fr)_16rem]')}>
            {/* ── Left: piece, dimension, value, result ── */}
            <div className="flex shrink-0 flex-col gap-2.5 p-3 sm:min-h-0 sm:shrink sm:overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [&>*]:shrink-0">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <p className="text-xl font-black tabular-nums">Piece {piece.pieceNo}</p>
                <span className="font-mono text-xs text-muted-foreground">{piece.serialNo}</span>
                {piece.setting && (
                  <span className="rounded-md border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-2xs font-bold uppercase tracking-wide text-amber-800" title="Readings go to the setting approval report">Setting piece</span>
                )}
                {piece.measuredAt && (
                  <span className="ml-auto truncate text-2xs text-muted-foreground">
                    Measured{piece.measuredBy ? ` by ${piece.measuredBy}` : ''} · {new Date(piece.measuredAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </span>
                )}
              </div>

              {dim && (
                <div className="rounded-xl border bg-muted/30 p-2.5">
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="text-lg font-bold">{dim.balloonNo ? <span className="mr-1.5 rounded bg-primary px-1.5 py-0.5 text-sm text-primary-foreground">#{dim.balloonNo}</span> : null}{dim.name}</p>
                    <p className="shrink-0 text-xs text-muted-foreground">{dimIdx + 1} / {dims.length}</p>
                  </div>
                  <p className="mt-0.5 text-sm text-muted-foreground">
                    {dim.nominal != null && <>Nominal <b className="text-foreground">{fmt(dim.nominal)}</b>{dim.tolerance ? ` ${dim.tolerance}` : ''} · </>}
                    Limits <b className="text-foreground">{limitText(dim)}</b>{dim.instrument ? ` · ${dim.instrument}` : ''}
                  </p>
                  <div className={cn('mt-2 flex h-14 items-center justify-between rounded-xl border-2 px-3 font-mono text-3xl font-black tabular-nums sm:h-16 sm:px-4 sm:text-4xl',
                    state === 'OK' ? 'border-emerald-500 bg-emerald-50 text-emerald-800' : state === 'NG' ? 'border-red-500 bg-red-50 text-red-700' : 'border-border bg-background')}>
                    <span>{value || <span className="text-muted-foreground/40">0.000</span>}</span>
                    {state && <span className="text-lg">{state === 'OK' ? '✓ OK' : '✗ OUT'}</span>}
                  </div>
                </div>
              )}

              {!dims.length && (
                <div className="space-y-1 rounded-2xl border border-dashed p-4 text-center">
                  <Ruler className="mx-auto h-8 w-8 text-muted-foreground/40" />
                  <p className="font-semibold">No dimensions for this setup</p>
                  <p className="text-xs text-muted-foreground">Link the drawing dimensions to this step in the item's routing to measure here.</p>
                  {canRecord && (
                    <button type="button" onClick={() => done(() => onOk(piece.id))}
                      className="mx-auto mt-2 flex h-12 w-full max-w-xs items-center justify-center gap-1.5 rounded-xl bg-emerald-600 font-bold text-white"><Check className="h-5 w-5" />Piece OK</button>
                  )}
                </div>
              )}

              {/* Every dimension: tap to jump */}
              {dims.length > 0 && <>
              <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-0.5 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 [&::-webkit-scrollbar]:hidden [&>button]:shrink-0">
                {dims.map((d, i) => {
                  const st = judge(d, values[d.id] ?? '')
                  return (
                    <button key={d.id} type="button" onClick={() => setDimIdx(i)} title={d.name}
                      className={cn('h-12 min-w-12 rounded-lg border px-2 text-xs font-bold tabular-nums',
                        i === dimIdx && 'ring-2 ring-primary',
                        st === 'OK' ? 'border-emerald-300 bg-emerald-100 text-emerald-800' : st === 'NG' ? 'border-red-300 bg-red-100 text-red-700' : 'bg-background text-muted-foreground')}>
                      {d.balloonNo ?? i + 1}
                    </button>
                  )
                })}
              </div>
              <p className="text-sm text-muted-foreground">{filled} of {dims.length} measured{ngDims.length ? <span className="font-semibold text-red-600"> · {ngDims.length} out of limits</span> : null}</p>
              </>}

              {/* Already finished: nothing to ask */}
              {piece && pieceState && FINISHED.includes(pieceState) ? (
                <div className={cn('space-y-2 rounded-xl border-2 p-3', pieceState === 'OK' ? 'border-emerald-300 bg-emerald-50' : 'border-red-300 bg-red-50')}>
                  <p className={cn('flex items-center gap-2 font-bold', pieceState === 'OK' ? 'text-emerald-800' : 'text-red-700')}>
                    {pieceState === 'OK' ? <Check className="h-5 w-5" /> : <X className="h-5 w-5" />}
                    Piece {piece.pieceNo} is {pieceState === 'OK' ? 'OK' : 'rejected'}{dirty ? ' — save to correct its readings' : ''}
                  </p>
                  {/* Change it: found bad later (out of limits, damaged) or good after all */}
                  {canRecord && onChangeResult && pieceState === 'OK' && (
                    <div className="space-y-2">
                      <div className="flex flex-wrap gap-1.5">
                        {[...(result?.result === 'NG' ? [reason] : []), ...BAD_REASONS].map((r) => (
                          <button key={r} type="button" onClick={() => setBadReason(r)}
                            className={cn('h-12 max-w-full truncate rounded-lg border px-3 text-sm font-semibold', badReason === r ? 'border-red-600 bg-red-600 text-white' : 'bg-background hover:bg-muted')}>{r}</button>
                        ))}
                      </div>
                      <button type="button" disabled={!badReason} onClick={() => { onChangeResult(piece.id, 'REJECTED', badReason.slice(0, 100)); setBadReason('') }}
                        className="flex h-12 w-full items-center justify-center gap-1.5 rounded-xl bg-red-600 font-bold text-white disabled:opacity-30"><X className="h-5 w-5" />Reject piece {piece.pieceNo} now</button>
                    </div>
                  )}
                  {canRecord && onChangeResult && pieceState === 'REJECTED' && (
                    <button type="button" disabled={result?.result === 'NG' || dirty} onClick={() => onChangeResult(piece.id, 'OK')}
                      title={result?.result === 'NG' ? 'Readings are out of limits — measure again first' : undefined}
                      className="flex h-12 w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-600 font-bold text-white disabled:opacity-30"><Check className="h-5 w-5" />Make piece {piece.pieceNo} OK</button>
                  )}
                </div>
              ) : /* After saving (or saved before): record the piece */ result ? (
                <div className={cn('rounded-xl border-2 p-3', result.result === 'OK' ? 'border-emerald-300 bg-emerald-50' : 'border-red-300 bg-red-50')}>
                  <p className={cn('font-bold', result.result === 'OK' ? 'text-emerald-800' : 'text-red-700')}>
                    {result.result === 'OK' ? 'All readings inside the limits' : reason}
                  </p>
                  {result.result === 'OK' && result.setting && setupOpen && canSelfApprove && (
                    <button type="button" onClick={() => approve.mutate()} disabled={approve.isPending}
                      className="mt-2 flex h-12 w-full items-center justify-center gap-1.5 rounded-xl bg-primary font-bold text-primary-foreground disabled:opacity-50">
                      <Check className="h-5 w-5" />{approve.isPending ? 'Approving…' : 'Approve setting myself (setter)'}
                    </button>
                  )}
                  {canRecord ? (
                    <div className="mt-2 grid grid-cols-3 gap-2">
                      <button type="button" onClick={() => done(() => onOk(piece.id))} disabled={result.result !== 'OK'}
                        className="flex h-12 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 font-bold text-white disabled:opacity-30"><Check className="h-5 w-5" />Piece OK</button>
                      <button type="button" onClick={() => done(() => onRework(piece.id, reason))}
                        className="flex h-12 items-center justify-center gap-1.5 rounded-xl border-2 border-amber-500 font-bold text-amber-800"><RotateCcw className="h-5 w-5" />Rework</button>
                      <button type="button" onClick={() => done(() => onReject(piece.id, reason))}
                        className="flex h-12 items-center justify-center gap-1.5 rounded-xl bg-red-600 font-bold text-white"><X className="h-5 w-5" />Reject</button>
                    </div>
                  ) : <p className="mt-1 text-xs text-muted-foreground">Start the task to record the piece result.</p>}
                </div>
              ) : canRecord ? (
                // Bad without measuring: broken, chipped, bad material…
                <div className="rounded-xl border p-2.5">
                  <button type="button" onClick={() => setBadOpen((v) => !v)} className="flex w-full items-center justify-between text-sm font-semibold text-red-700">
                    <span className="flex items-center gap-1.5"><X className="h-4 w-4" />Bad without measuring?</span>
                    <ChevronRight className={cn('h-4 w-4 transition-transform', badOpen && 'rotate-90')} />
                  </button>
                  {badOpen && (
                    <div className="mt-2 space-y-2">
                      <div className="flex flex-wrap gap-1.5">
                        {BAD_REASONS.map((r) => (
                          <button key={r} type="button" onClick={() => setBadReason(r)}
                            className={cn('h-12 rounded-lg border px-3 text-sm font-semibold', badReason === r ? 'border-red-600 bg-red-600 text-white' : 'bg-background hover:bg-muted')}>{r}</button>
                        ))}
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <button type="button" disabled={!badReason} onClick={() => done(() => onRework(piece.id, badReason))}
                          className="flex h-12 items-center justify-center gap-1.5 rounded-xl border-2 border-amber-500 font-bold text-amber-800 disabled:opacity-30"><RotateCcw className="h-5 w-5" />Rework</button>
                        <button type="button" disabled={!badReason} onClick={() => done(() => onReject(piece.id, badReason))}
                          className="flex h-12 items-center justify-center gap-1.5 rounded-xl bg-red-600 font-bold text-white disabled:opacity-30"><X className="h-5 w-5" />Reject</button>
                      </div>
                    </div>
                  )}
                </div>
              ) : null}
            </div>

            {/* ── Right: keypad ── */}
            {dims.length > 0 && <div className="flex shrink-0 flex-col gap-1.5 border-t bg-muted/20 p-2 sm:min-h-0 sm:shrink sm:border-l sm:border-t-0 sm:p-2.5">
              <div className="grid auto-rows-[2.6rem] grid-cols-3 gap-1.5 sm:min-h-[12rem] sm:flex-1 sm:auto-rows-fr">
                {['7', '8', '9', '4', '5', '6', '1', '2', '3', '±', '0', '.'].map((k) => (
                  <button key={k} type="button" onClick={() => press(k)}
                    className="min-h-0 rounded-xl border bg-background text-2xl font-bold tabular-nums shadow-sm active:scale-95 active:bg-muted">{k}</button>
                ))}
              </div>
              <div className="grid shrink-0 grid-cols-3 gap-1.5">
                <button type="button" onClick={() => press('C')} className="h-10 rounded-xl border bg-background font-bold text-muted-foreground active:scale-95 sm:h-11">C</button>
                <button type="button" onClick={() => press('⌫')} aria-label="Delete" className="flex h-10 sm:h-11 items-center justify-center rounded-xl border bg-background active:scale-95"><Delete className="h-5 w-5" /></button>
                <button type="button" onClick={nominal} disabled={dim?.nominal == null} className="h-10 sm:h-11 rounded-xl border bg-background text-sm font-bold active:scale-95 disabled:opacity-30">= Nom</button>
              </div>
              <div className="grid shrink-0 grid-cols-2 gap-1.5">
                <button type="button" onClick={prev} disabled={dimIdx === 0} className="flex h-10 sm:h-11 items-center justify-center gap-1 rounded-xl border bg-background font-semibold disabled:opacity-30"><ChevronLeft className="h-4 w-4" />Prev</button>
                <button type="button" onClick={next} disabled={dimIdx >= dims.length - 1} className="flex h-10 sm:h-11 items-center justify-center gap-1 rounded-xl bg-primary font-bold text-primary-foreground disabled:opacity-30">Next<ChevronRight className="h-4 w-4" /></button>
              </div>
              <button type="button" onClick={() => save.mutate()} disabled={!filled || !dirty || save.isPending}
                className="h-12 shrink-0 rounded-xl bg-emerald-600 text-lg font-black text-white shadow active:scale-[0.99] disabled:opacity-40">
                {save.isPending ? 'Saving…' : hasSaved && !dirty ? '✓ Saved' : hasSaved ? 'Save changes' : `Save piece ${piece.pieceNo}`}
              </button>
            </div>}
          </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
