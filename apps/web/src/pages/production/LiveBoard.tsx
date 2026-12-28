import { useEffect, useRef, useState, useCallback } from 'react'
import { Link } from 'react-router-dom'
import { Monitor, RefreshCw } from 'lucide-react'
import { productionApi } from '@/lib/api'
import type { MachineLiveSnapshot } from '@/types/production'
import type { MachineStatus } from '@/types'
import { cn } from '@/lib/utils'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { useLiveEvents } from '@/lib/live'
import { useElapsedSec } from '@/lib/serverClock'
import { ACTIVITY_LABEL, clock } from '@/components/shopfloor/task/taskUi'
import { MachineSignalBadge } from '@/components/machineState/MachineSignalBadge'
import type { ActivityType } from '@/types'

/** The running timer: "Cycle · piece 7 · 01:37 · by Rajesh" (the clock ticks) */
function NowOnMachine({ timer }: { timer: NonNullable<NonNullable<MachineLiveSnapshot['currentTask']>['timer']> }) {
  const sec = useElapsedSec(timer.startedAt)
  return (
    <div className="mt-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-1.5 text-xs text-emerald-900">
      <div className="flex items-center gap-1.5">
        <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-emerald-500" />
        <b>{timer.label ?? ACTIVITY_LABEL[timer.activity as ActivityType] ?? timer.activity}</b>
        {timer.pieceNo != null && <span>· piece <b>{timer.pieceNo}</b></span>}
        <span className="ml-auto font-mono font-bold tabular-nums">{clock(sec)}</span>
      </div>
      <div className="mt-0.5 flex items-center gap-1 text-2xs text-emerald-800/80">
        {timer.serialNo && <span className="truncate font-mono">{timer.serialNo}</span>}
        {timer.operatorName && <span className="ml-auto shrink-0">by {timer.operatorName}</span>}
      </div>
    </div>
  )
}

/** How long the job has been on the machine: "2h 05m" (ticks) */
function OnJobFor({ since }: { since: string }) {
  const sec = useElapsedSec(since)
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  return <>{h > 0 ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m`}</>
}

/** One label / value line of the job section */
function Line({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 items-baseline gap-2 text-xs">
      <span className="w-16 shrink-0 text-muted-foreground">{label}</span>
      <span className="min-w-0 flex-1 truncate text-foreground">{children}</span>
    </div>
  )
}

// ── Status helpers ────────────────────────────────────────────────────────────

const STATUS_BADGE: Record<MachineStatus, string> = {
  RUNNING:     'text-emerald-700 bg-emerald-100',
  IDLE:        'text-red-700 bg-red-100',
  BREAKDOWN:   'text-red-800 bg-red-200',
  MAINTENANCE: 'text-red-700 bg-red-100',
  OFFLINE:     'text-red-600 bg-red-50',
}

const STATUS_DOT: Record<MachineStatus, string> = {
  RUNNING:     'bg-emerald-500',
  IDLE:        'bg-red-400',
  BREAKDOWN:   'bg-red-600',
  MAINTENANCE: 'bg-red-500',
  OFFLINE:     'bg-red-300',
}

const DOWNTIME_LABEL: Record<string, string> = {
  BREAKDOWN:           'Breakdown',
  NO_MATERIAL:         'No Material',
  POWER_CUT:           'Power Cut',
  CHANGEOVER:          'Changeover',
  WAITING_INSPECTION:  'Waiting Inspection',
  NO_OPERATOR:         'No Operator',
  PLANNED_MAINTENANCE: 'Planned Maintenance',
  LUNCH_BREAK:         'Lunch Break',
  URGENT_JOB:          'Urgent Job',
  P1_LOT:              'P1 Lot',
  AIR_FAULT:           'Air Fault',
  CUTTING_OIL:         'Cutting Oil',
  NO_LOAD:             'No Load',
  SCRAP_REMOVE:        'Scrap Remove',
  NOT_GIVEN:           'Stopped — reason not given',
  OTHER:               'Other',
}

// ── Machine Card ─────────────────────────────────────────────────────────────

function MachineCard({ m }: { m: MachineLiveSnapshot }) {
  const progress = m.currentTask
    ? m.currentTask.plannedQty > 0
      ? Math.min(100, Math.round((m.currentTask.qtyOk / m.currentTask.plannedQty) * 100))
      : 0
    : 0

  return (
    <div className="rounded-xl border border-border bg-card shadow-sm overflow-hidden flex flex-col">
      {/* Header row */}
      <div className="flex items-center justify-between px-4 pt-3 pb-2">
        <div className="flex items-center gap-2">
          <span className={cn('h-2.5 w-2.5 rounded-full', STATUS_DOT[m.currentStatus])} />
          <span className={cn('rounded px-1.5 py-0.5 text-xs font-semibold tracking-wide', STATUS_BADGE[m.currentStatus])}>
            {m.currentStatus}
          </span>
        </div>
        <span className="font-bold text-foreground text-sm">{m.code}</span>
      </div>

      {/* Machine name */}
      <div className="px-4 pb-2 text-muted-foreground text-xs truncate">{m.name}</div>

      {/* What the machine itself reports (machine connection) */}
      {m.signal && <MachineSignalBadge signal={m.signal} className="mx-3 mb-2" />}

      {/* Downtime banner */}
      {m.downtime && (
        <div className={cn(
          'mx-3 mb-2 rounded px-3 py-1.5 text-xs font-medium',
          m.downtime.reasonCategory === 'BREAKDOWN' ? 'bg-red-50 text-red-700 border border-red-200' : 'bg-amber-50 text-amber-700 border border-amber-200',
        )}>
          {DOWNTIME_LABEL[m.downtime.reasonCategory] ?? m.downtime.reasonCategory}
          {' — '}
          {m.downtime.durationMin >= 60
            ? `${Math.floor(m.downtime.durationMin / 60)}h ${m.downtime.durationMin % 60}m`
            : `${m.downtime.durationMin}m`}
        </div>
      )}

      {/* Task section */}
      <div className="border-t border-border px-4 py-3 flex-1 flex flex-col gap-1">
        {m.currentTask ? (
          <>
            <Line label="Item">
              <b>{m.currentTask.itemName || '—'}</b>
              {m.currentTask.itemCode && <span className="font-mono text-muted-foreground"> · {m.currentTask.itemCode}</span>}
            </Line>
            <Line label="Batch">
              <span className="text-primary">{m.currentTask.woNo}</span>
              {m.currentTask.lotNo && m.currentTask.lotNo !== m.currentTask.woNo && <> · pieces <b>{m.currentTask.lotNo}</b></>}
            </Line>
            <Line label="Step">
              {m.currentTask.sequence != null && <b>Op {m.currentTask.sequence} </b>}{m.currentTask.operationName || '—'}
            </Line>
            <Line label="Operator">
              {m.currentTask.operatorName
                ? <><b>{m.currentTask.operatorName}</b>{m.currentTask.operatorCode && <span className="text-muted-foreground"> · {m.currentTask.operatorCode}</span>}</>
                : <span className="text-amber-700">Not signed in</span>}
            </Line>
            {m.currentTask.startedAt && <Line label="On job"><OnJobFor since={m.currentTask.startedAt} /></Line>}
            {/* Piece level: what runs now, pieces in process, pieces open on a tablet */}
            {m.currentTask.timer && <NowOnMachine timer={m.currentTask.timer} />}
            {(m.currentTask.piecesInProcess?.length ?? 0) > 0 && (
              <p className="text-xs text-muted-foreground truncate">
                In process: <b className="text-foreground">{m.currentTask.piecesInProcess!.slice(0, 12).join(', ')}{m.currentTask.piecesInProcess!.length > 12 ? ' …' : ''}</b>
              </p>
            )}
            {m.currentTask.piecesOpen?.map((o, i) => (
              <p key={i} className="truncate text-xs text-sky-700">🔒 Piece {o.pieceNo ?? '?'} open on a tablet — {o.name}</p>
            ))}

            {/* Progress bar */}
            {m.currentTask.plannedQty > 0 && (
              <div className="mt-2">
                <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                  <div
                    className="h-full rounded-full bg-emerald-500 transition-all duration-300"
                    style={{ width: `${progress}%` }}
                  />
                </div>
                <p className="mt-1 text-xs text-muted-foreground text-right">
                  Done <b className="text-foreground">{m.currentTask.qtyOk}</b> OK
                  {m.currentTask.qtyRejected > 0 && <span className="ml-1 text-red-600">· {m.currentTask.qtyRejected} rej</span>}
                  {' '}of {m.currentTask.plannedQty} pcs
                  {m.currentTask.plannedQty > m.currentTask.qtyOk + m.currentTask.qtyRejected && (
                    <> · <b className="text-foreground">{m.currentTask.plannedQty - m.currentTask.qtyOk - m.currentTask.qtyRejected}</b> to do</>
                  )}
                </p>
              </div>
            )}

            {/* Tool / insert changes booked on this job */}
            {m.currentTask.tooling && (
              <div className="mt-1 grid grid-cols-4 gap-1 rounded-md bg-muted/40 px-1 py-1.5 text-center">
                {([
                  ['Corners', m.currentTask.tooling.corners, ''],
                  ['Inserts used', m.currentTask.tooling.insertsUsed, ''],
                  ['Broken', m.currentTask.tooling.broken, 'text-red-600'],
                  ['Tools rej.', m.currentTask.tooling.toolsRejected, 'text-red-600'],
                ] as const).map(([label, n, warn]) => (
                  <div key={label}>
                    <p className={cn('text-sm font-bold tabular-nums', n > 0 ? warn || 'text-foreground' : 'text-muted-foreground')}>{n}</p>
                    <p className="text-2xs leading-tight text-muted-foreground">{label}</p>
                  </div>
                ))}
              </div>
            )}
          </>
        ) : (
          <p className="text-xs text-muted-foreground italic">No active task</p>
        )}
      </div>

      {/* Today's totals */}
      <div className="border-t border-border px-4 py-2 flex items-center gap-3 bg-muted/30">
        <span className="text-xs text-muted-foreground">Today:</span>
        <span className="text-xs font-semibold text-emerald-600">{m.todayGoodQty} OK</span>
        <span className="text-muted-foreground/40">·</span>
        <span className={cn('text-xs font-semibold', m.todayRejectQty > 0 ? 'text-red-500' : 'text-muted-foreground')}>
          {m.todayRejectQty} Rejected
        </span>
      </div>
    </div>
  )
}

// ── Page ──────────────────────────────────────────────────────────────────────

const REFRESH_INTERVAL = 15_000

export default function LiveBoard() {
  const [data, setData] = useState<MachineLiveSnapshot[]>([])
  const [loading, setLoading] = useState(true)
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null)
  const [error, setError] = useState<string | null>(null)

  const fetchData = useCallback(async () => {
    try {
      const result = await productionApi.getLiveBoard()
      setData(result)
      setLastUpdated(new Date())
      setError(null)
    } catch {
      setError('Failed to load live board data')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    fetchData()
    const id = setInterval(fetchData, REFRESH_INTERVAL)
    return () => clearInterval(id)
  }, [fetchData])
  // Live: any change on the floor reloads the board (bursts of events: at most once a second)
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null)
  useLiveEvents(['task-started', 'task-updated', 'task-completed', 'task-pieces', 'task-activity', 'piece-claims', 'machine-status-changed', 'tasks-changed', 'machine-signal', 'stop-reason-needed', 'stop-reason-given'], () => {
    if (pending.current) return
    pending.current = setTimeout(() => { pending.current = null; void fetchData() }, 1000)
  })
  useEffect(() => () => { if (pending.current) clearTimeout(pending.current) }, [])

  const running = data.filter((m) => m.currentStatus === 'RUNNING').length
  const shift = data[0]?.shift ?? null
  const breakdown = data.filter((m) => m.currentStatus === 'BREAKDOWN').length

  return (
    <div className="min-w-0 space-y-4">
      {/* Title bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-xl font-bold text-foreground">Live Floor</h1>
          {/* Pulsing green dot */}
          <span className="relative flex h-2.5 w-2.5">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
            <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500" />
          </span>
          {!loading && data.length > 0 && (
            <span className="rounded-full border px-2 py-0.5 text-xs font-medium">
              {shift ? <>{/shift/i.test(shift.name) ? shift.name : `${shift.name} shift`} · {shift.startTime}–{shift.endTime}</> : 'Between shifts'}
            </span>
          )}
          {lastUpdated && (
            <span className="text-xs text-muted-foreground">
              Updated {lastUpdated.toLocaleTimeString()}
            </span>
          )}
        </div>

        <div className="flex max-w-full flex-wrap items-center gap-2">
          {/* Summary pills */}
          {!loading && data.length > 0 && (
            <div className="flex items-center gap-2 text-xs">
              <span className="rounded-full bg-emerald-100 text-emerald-700 px-2 py-0.5 font-medium">
                {running} Running
              </span>
              {breakdown > 0 && (
                <span className="rounded-full bg-red-100 text-red-700 px-2 py-0.5 font-medium">
                  {breakdown} Breakdown
                </span>
              )}
            </div>
          )}

          <button
            onClick={fetchData}
            className="flex items-center gap-1.5 rounded-md border border-border bg-card px-3 py-1.5 text-xs text-muted-foreground hover:bg-accent transition-colors"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>

          <Link
            to="/live"
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-1.5 rounded-md bg-foreground px-3 py-1.5 text-xs font-medium text-background hover:opacity-90 transition-colors"
          >
            <Monitor className="h-3.5 w-3.5" />
            Open TV mode ↗
          </Link>
        </div>
      </div>

      {/* States */}
      {loading && (
        <MachineLoader label="Loading live floor..." />
      )}

      {!loading && error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {!loading && !error && data.length === 0 && (
        <div className="flex flex-col items-center justify-center py-16 text-muted-foreground gap-2">
          <Monitor className="h-10 w-10" />
          <p className="text-sm">No active machines found</p>
        </div>
      )}

      {!loading && !error && data.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {data.map((m) => (
            <MachineCard key={m.machineId} m={m} />
          ))}
        </div>
      )}
    </div>
  )
}
