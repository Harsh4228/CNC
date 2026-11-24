import { useEffect, useState, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { X } from 'lucide-react'
import { productionApi } from '@/lib/api'
import { runningWhileBroken, type MachineLiveSnapshot } from '@/types/production'
import type { MachineStatus } from '@/types'
import { cn } from '@/lib/utils'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { BrandLogo } from '@/components/shared/BrandLogo'

// ── Status helpers ────────────────────────────────────────────────────────────

const STATUS_BADGE: Record<MachineStatus, string> = {
  RUNNING:     'text-emerald-400 bg-emerald-900/40',
  IDLE:        'text-slate-400 bg-slate-700/60',
  BREAKDOWN:   'text-red-400 bg-red-900/40',
  MAINTENANCE: 'text-amber-400 bg-amber-900/40',
  OFFLINE:     'text-slate-500 bg-slate-800/60',
}

const STATUS_DOT: Record<MachineStatus, string> = {
  RUNNING:     'bg-emerald-400',
  IDLE:        'bg-slate-500',
  BREAKDOWN:   'bg-red-500',
  MAINTENANCE: 'bg-amber-400',
  OFFLINE:     'bg-slate-700',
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

// ── Machine Card (dark theme) ─────────────────────────────────────────────────

function TvMachineCard({ m }: { m: MachineLiveSnapshot }) {
  const progress = m.currentTask
    ? m.currentTask.plannedQty > 0
      ? Math.min(100, Math.round((m.currentTask.qtyOk / m.currentTask.plannedQty) * 100))
      : 0
    : 0

  return (
    <div className="rounded-xl border border-slate-700 bg-slate-800 overflow-hidden flex flex-col">
      {/* Header */}
      <div className="flex items-center justify-between px-4 pt-3 pb-2">
        <div className="flex items-center gap-2">
          <span className={cn('h-2.5 w-2.5 rounded-full', STATUS_DOT[m.currentStatus])} />
          <span className={cn('rounded px-1.5 py-0.5 text-xs font-semibold tracking-wide', STATUS_BADGE[m.currentStatus])}>
            {m.currentStatus}
          </span>
        </div>
        <span className="font-bold text-white text-sm">{m.code}</span>
      </div>

      {/* Machine name */}
      <div className="px-4 pb-2 text-slate-400 text-xs truncate">{m.name}</div>

      {/* Running on its own report, but still marked BREAKDOWN */}
      {runningWhileBroken(m) && (
        <div className="mx-3 mb-2 rounded border border-amber-700 bg-amber-950/60 px-3 py-1.5 text-xs font-medium text-amber-300">
          Running, but still marked breakdown{m.openBreakdownTicket ? ` — ticket ${m.openBreakdownTicket.ticketNo} open` : ''}
        </div>
      )}

      {/* Downtime banner */}
      {m.downtime && (
        <div className={cn(
          'mx-3 mb-2 rounded px-3 py-1.5 text-xs font-medium',
          m.downtime.reasonCategory === 'BREAKDOWN'
            ? 'bg-red-950/60 text-red-400 border border-red-800'
            : 'bg-amber-950/60 text-amber-400 border border-amber-800',
        )}>
          {DOWNTIME_LABEL[m.downtime.reasonCategory] ?? m.downtime.reasonCategory}
          {' — '}
          {m.downtime.durationMin >= 60
            ? `${Math.floor(m.downtime.durationMin / 60)}h ${m.downtime.durationMin % 60}m`
            : `${m.downtime.durationMin}m`}
        </div>
      )}

      {/* Task section */}
      <div className="border-t border-slate-700 px-4 py-3 flex-1 flex flex-col gap-1">
        {m.currentTask ? (
          <>
            <p className="text-xs text-white font-medium truncate">
              <span className="text-emerald-400">{m.currentTask.woNo}</span>
              {m.currentTask.itemName && <span className="text-slate-400"> · {m.currentTask.itemName}</span>}
            </p>
            {m.currentTask.operationName && (
              <p className="text-xs text-slate-400 truncate">{m.currentTask.operationName}</p>
            )}
            {m.currentTask.operatorName && (
              <p className="text-xs text-slate-500 truncate">Operator: {m.currentTask.operatorName}</p>
            )}

            {/* Progress bar */}
            {m.currentTask.plannedQty > 0 && (
              <div className="mt-2">
                <div className="h-1.5 w-full rounded-full bg-slate-700 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-emerald-500 transition-all duration-300"
                    style={{ width: `${progress}%` }}
                  />
                </div>
                <p className="mt-1 text-xs text-slate-400 text-right">
                  {m.currentTask.qtyOk} / {m.currentTask.plannedQty} pcs
                  {m.currentTask.qtyRejected > 0 && (
                    <span className="text-red-400 ml-1">({m.currentTask.qtyRejected} rej)</span>
                  )}
                </p>
              </div>
            )}
          </>
        ) : (
          <p className="text-xs text-slate-600 italic">No active task</p>
        )}
      </div>

      {/* Today's totals */}
      <div className="border-t border-slate-700 px-4 py-2 flex items-center gap-3 bg-slate-900/40">
        <span className="text-xs text-slate-500">Today:</span>
        <span className="text-xs font-semibold text-emerald-400">{m.todayGoodQty} OK</span>
        <span className="text-slate-700">·</span>
        <span className={cn('text-xs font-semibold', m.todayRejectQty > 0 ? 'text-red-400' : 'text-slate-600')}>
          {m.todayRejectQty} Rejected
        </span>
      </div>
    </div>
  )
}

// ── TV Display Page ───────────────────────────────────────────────────────────

const TV_REFRESH_INTERVAL = 10_000

export default function TvDisplay() {
  const navigate = useNavigate()
  const [data, setData] = useState<MachineLiveSnapshot[]>([])
  const [loading, setLoading] = useState(true)
  const [now, setNow] = useState(new Date())

  const fetchData = useCallback(async () => {
    try {
      const result = await productionApi.getLiveBoard()
      setData(result)
    } catch {
      // silently keep last data on error
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    fetchData()
    const dataId = setInterval(fetchData, TV_REFRESH_INTERVAL)
    const clockId = setInterval(() => setNow(new Date()), 1_000)
    return () => {
      clearInterval(dataId)
      clearInterval(clockId)
    }
  }, [fetchData])

  // Same counting as the Live Board: a machine reporting RUNNING itself counts as running, even with a breakdown open
  const running = data.filter((m) => m.currentStatus === 'RUNNING' || runningWhileBroken(m)).length
  const breakdown = data.filter((m) => m.currentStatus === 'BREAKDOWN' && !runningWhileBroken(m)).length
  const total = data.length

  return (
    <div className="min-h-screen bg-slate-950 text-white flex flex-col">
      {/* Top bar */}
      <div className="flex items-center justify-between px-6 py-3 border-b border-slate-800">
        <div className="flex items-center gap-3">
          <BrandLogo variant="mark" className="h-10 w-10 rounded-lg bg-white p-1" />
          <h1 className="text-lg font-bold tracking-wide text-white">Live Floor</h1>
          {/* Pulsing dot */}
          <span className="relative flex h-2.5 w-2.5">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
            <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500" />
          </span>

          {!loading && (
            <div className="flex items-center gap-3 text-sm">
              <span className="text-emerald-400 font-semibold">{running}/{total}</span>
              <span className="text-slate-500 text-xs">machines running</span>
              {breakdown > 0 && (
                <span className="rounded-full bg-red-900/50 text-red-400 px-2 py-0.5 text-xs font-medium border border-red-800">
                  {breakdown} Breakdown
                </span>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center gap-4">
          <span className="text-slate-400 text-sm tabular-nums">
            {now.toLocaleDateString()} {now.toLocaleTimeString()}
          </span>
          <button
            onClick={() => navigate('/production/live')}
            className="flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-400 hover:text-white hover:border-slate-500 transition-colors"
          >
            <X className="h-3.5 w-3.5" />
            Exit TV mode
          </button>
        </div>
      </div>

      {/* Grid */}
      <div className="flex-1 p-4 overflow-auto">
        {loading && (
          <MachineLoader label="Loading live machines..." className="[&_p]:text-slate-300" />
        )}

        {!loading && data.length === 0 && (
          <div className="flex flex-col items-center justify-center h-full gap-3 text-slate-600 py-20">
            <span className="text-5xl">🏭</span>
            <p className="text-lg">No active machines</p>
          </div>
        )}

        {!loading && data.length > 0 && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3">
            {data.map((m) => (
              <TvMachineCard key={m.machineId} m={m} />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
