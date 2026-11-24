import { useEffect, useRef, useState, useCallback } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, Monitor, RefreshCw } from 'lucide-react'
import { productionApi } from '@/lib/api'
import { runningWhileBroken, type MachineLiveSnapshot } from '@/types/production'
import type { MachineStatus } from '@/types'
import { cn } from '@/lib/utils'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { useLiveEvents } from '@/lib/live'
import { useElapsedSec } from '@/lib/serverClock'
import { ACTIVITY_LABEL, clock } from '@/components/shopfloor/task/taskUi'
import { MachineSignalBadge } from '@/components/machineConnect/MachineSignalBadge'
import { useT } from '@/lib/i18n'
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

// ── Status helpers ────────────────────────────────────────────────────────────

const STATUS_BADGE: Record<MachineStatus, string> = {
  RUNNING:     'text-emerald-700 bg-emerald-100',
  IDLE:        'text-muted-foreground bg-muted',
  BREAKDOWN:   'text-red-700 bg-red-100',
  MAINTENANCE: 'text-amber-700 bg-amber-100',
  OFFLINE:     'text-muted-foreground bg-muted/50',
}

const STATUS_DOT: Record<MachineStatus, string> = {
  RUNNING:     'bg-emerald-500',
  IDLE:        'bg-slate-400',
  BREAKDOWN:   'bg-red-500',
  MAINTENANCE: 'bg-amber-500',
  OFFLINE:     'bg-slate-300',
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
  const t = useT()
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
            {m.currentStatus === 'RUNNING' ? t('Running') : m.currentStatus === 'BREAKDOWN' ? t('Breakdown') : m.currentStatus === 'IDLE' ? t('Idle')
              : m.currentStatus === 'MAINTENANCE' ? t('Maintenance') : m.currentStatus === 'OFFLINE' ? t('Offline') : m.currentStatus}
          </span>
        </div>
        <span className="font-bold text-foreground text-sm">{m.code}</span>
      </div>

      {/* Machine name */}
      <div className="px-4 pb-2 text-muted-foreground text-xs truncate">{m.name}</div>

      {/* What the machine itself reports (machine connection) */}
      {m.signal && <MachineSignalBadge signal={m.signal} className="mx-3 mb-2" />}

      {/* Running on its own report, but still marked BREAKDOWN: say which ticket is still open */}
      {runningWhileBroken(m) && (
        <div role="alert" className="mx-3 mb-2 flex items-start gap-1.5 rounded border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs text-amber-900">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          <span>
            <b>{t('Running, but still marked breakdown.')}</b>{' '}
            {m.openBreakdownTicket ? (() => {
              // The ticket number is a link in the middle of the sentence, in every language
              const [before, after = ''] = t('Ticket {no} is still open — close it if the machine is fixed.').split('{no}')
              return <>{before}<Link to={`/maintenance/tickets/${m.openBreakdownTicket.id}`} className="font-semibold underline">{m.openBreakdownTicket.ticketNo}</Link>{after}</>
            })() : t('No open ticket — check the machine and set its status.')}
          </span>
        </div>
      )}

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
            <p className="text-xs text-foreground font-medium truncate">
              <span className="text-primary">{m.currentTask.woNo}</span>
              {m.currentTask.itemName && <span className="text-muted-foreground"> · {m.currentTask.itemName}</span>}
            </p>
            {m.currentTask.operationName && (
              <p className="text-xs text-muted-foreground truncate">{m.currentTask.operationName}</p>
            )}
            {m.currentTask.operatorName && (
              <p className="text-xs text-muted-foreground truncate">{t('Operator: {name}', { name: m.currentTask.operatorName })}</p>
            )}
            {/* Piece level: what runs now, pieces in process, pieces open on a tablet */}
            {m.currentTask.timer && <NowOnMachine timer={m.currentTask.timer} />}
            {(m.currentTask.piecesInProcess?.length ?? 0) > 0 && (
              <p className="text-xs text-muted-foreground truncate">
                {t('In process:')} <b className="text-foreground">{m.currentTask.piecesInProcess!.slice(0, 12).join(', ')}{m.currentTask.piecesInProcess!.length > 12 ? ' …' : ''}</b>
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
                  {t('{done} / {planned} pcs', { done: m.currentTask.qtyOk, planned: m.currentTask.plannedQty })}
                  {m.currentTask.qtyRejected > 0 && (
                    <span className="text-red-500 ml-1">{t('({n} rej)', { n: m.currentTask.qtyRejected })}</span>
                  )}
                </p>
              </div>
            )}
          </>
        ) : (
          <p className="text-xs text-muted-foreground italic">{t('No active task')}</p>
        )}
      </div>

      {/* Today's totals */}
      <div className="border-t border-border px-4 py-2 flex items-center gap-3 bg-muted/30">
        <span className="text-xs text-muted-foreground">{t('Today:')}</span>
        <span className="text-xs font-semibold text-emerald-600">{t('{n} OK', { n: m.todayGoodQty })}</span>
        <span className="text-muted-foreground/40">·</span>
        <span className={cn('text-xs font-semibold', m.todayRejectQty > 0 ? 'text-red-500' : 'text-muted-foreground')}>
          {t('{n} Rejected', { n: m.todayRejectQty })}
        </span>
      </div>
    </div>
  )
}

// ── Page ──────────────────────────────────────────────────────────────────────

const REFRESH_INTERVAL = 15_000

export default function LiveBoard() {
  const t = useT()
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

  // A machine that reports RUNNING itself counts as running even while a breakdown is still open (then it is
  // counted in "check" as well, not silently left out of "Running")
  const running = data.filter((m) => m.currentStatus === 'RUNNING' || runningWhileBroken(m)).length
  const breakdown = data.filter((m) => m.currentStatus === 'BREAKDOWN' && !runningWhileBroken(m)).length
  const check = data.filter((m) => runningWhileBroken(m)).length

  return (
    <div className="min-w-0 space-y-4">
      {/* Title bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-xl font-bold text-foreground">{t('Live Floor')}</h1>
          {/* Pulsing green dot */}
          <span className="relative flex h-2.5 w-2.5">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
            <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500" />
          </span>
          {lastUpdated && (
            <span className="text-xs text-muted-foreground">
              {t('Updated {time}', { time: lastUpdated.toLocaleTimeString() })}
            </span>
          )}
        </div>

        <div className="flex max-w-full flex-wrap items-center gap-2">
          {/* Summary pills */}
          {!loading && data.length > 0 && (
            <div className="flex items-center gap-2 text-xs">
              <span className="rounded-full bg-emerald-100 text-emerald-700 px-2 py-0.5 font-medium">
                {t('{n} Running', { n: running })}
              </span>
              {breakdown > 0 && (
                <span className="rounded-full bg-red-100 text-red-700 px-2 py-0.5 font-medium">
                  {t('{n} Breakdown', { n: breakdown })}
                </span>
              )}
              {check > 0 && (
                <span className="rounded-full bg-amber-100 text-amber-800 px-2 py-0.5 font-medium" title={t('Running, but a breakdown ticket is still open')}>
                  {t('{n} To check', { n: check })}
                </span>
              )}
            </div>
          )}

          <button
            onClick={fetchData}
            className="flex items-center gap-1.5 rounded-md border border-border bg-card px-3 py-1.5 text-xs text-muted-foreground hover:bg-accent transition-colors"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            {t('Refresh')}
          </button>

          <Link
            to="/live"
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-1.5 rounded-md bg-foreground px-3 py-1.5 text-xs font-medium text-background hover:opacity-90 transition-colors"
          >
            <Monitor className="h-3.5 w-3.5" />
            {t('Open TV mode ↗')}
          </Link>
        </div>
      </div>

      {/* States */}
      {loading && (
        <MachineLoader label={t('Loading live floor...')} />
      )}

      {!loading && error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {t(error)}
        </div>
      )}

      {!loading && !error && data.length === 0 && (
        <div className="flex flex-col items-center justify-center py-16 text-muted-foreground gap-2">
          <Monitor className="h-10 w-10" />
          <p className="text-sm">{t('No active machines found')}</p>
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
