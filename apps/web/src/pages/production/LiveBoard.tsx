import { useEffect, useState, useCallback } from 'react'
import { Link } from 'react-router-dom'
import { Monitor, RefreshCw } from 'lucide-react'
import { productionApi } from '@/lib/api'
import type { MachineLiveSnapshot } from '@/types/production'
import type { MachineStatus } from '@/types'
import { cn } from '@/lib/utils'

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
              <p className="text-xs text-muted-foreground truncate">Operator: {m.currentTask.operatorName}</p>
            )}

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
                  {m.currentTask.qtyOk} / {m.currentTask.plannedQty} pcs
                  {m.currentTask.qtyRejected > 0 && (
                    <span className="text-red-500 ml-1">({m.currentTask.qtyRejected} rej)</span>
                  )}
                </p>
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

  const running = data.filter((m) => m.currentStatus === 'RUNNING').length
  const breakdown = data.filter((m) => m.currentStatus === 'BREAKDOWN').length

  return (
    <div className="p-4 sm:p-6 space-y-4">
      {/* Title bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h1 className="text-xl font-bold text-foreground">Live Floor</h1>
          {/* Pulsing green dot */}
          <span className="relative flex h-2.5 w-2.5">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
            <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500" />
          </span>
          {lastUpdated && (
            <span className="text-xs text-muted-foreground">
              Updated {lastUpdated.toLocaleTimeString()}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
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
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="h-48 animate-pulse rounded-xl bg-muted" />
          ))}
        </div>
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
