import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Cpu, Radio, Layers } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { shopfloorApi } from '@/lib/api'
import { useLiveEvents } from '@/lib/live'
import { cn } from '@/lib/utils'
import type { JobPieces, JobTimeline, PieceState } from '@/types'

const LABEL: Record<string, string> = {
  SETUP: 'Setup', FIRST_PIECE: 'First piece', LOADING: 'Loading', CYCLE: 'Cycle', UNLOADING: 'Unloading',
  INSPECTION: 'Inspection', DEBURRING: 'Deburring', TOOL_CHANGE: 'Tool change', WAITING: 'Waiting', OTHER: 'Other',
}
const DOT: Record<PieceState, string> = {
  AVAILABLE: 'bg-slate-200 text-slate-600', IN_PROCESS: 'bg-sky-500 text-white', REWORK: 'bg-amber-500 text-white',
  OK: 'bg-emerald-500 text-white', REJECTED: 'bg-red-500 text-white', WAITING_PREVIOUS: 'bg-slate-100 text-slate-400',
  REJECTED_EARLIER: 'bg-red-100 text-red-400',
}
const clock = (sec: number) => {
  const s = Math.max(0, Math.floor(sec)), m = Math.floor(s / 60)
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m}:${String(s % 60).padStart(2, '0')}`
}

/**
 * Production → job card: what is on the machine right now (piece, activity, running time) and every piece's
 * state at this operation — updated live as the operator works.
 */
export function JobLiveStatus({ jobCardId, woId, machineName, onChanged }: { jobCardId: string; woId?: string | null; machineName?: string | null; onChanged: () => void }) {
  const qc = useQueryClient()
  const { data } = useQuery<JobPieces>({ queryKey: ['job-pieces', jobCardId], queryFn: () => shopfloorApi.getJobPieces(jobCardId) })
  const { data: timeline } = useQuery<JobTimeline>({ queryKey: ['job-timeline', jobCardId], queryFn: () => shopfloorApi.getJobTimeline(jobCardId) })
  useLiveEvents(['job-activity', 'piece-completed', 'lot-created', 'job-started', 'job-completed', 'machine-status-changed'], (_e, d) => {
    // This job card, or its work order (a piece finished at the previous operation becomes ready here)
    if (d.jobCardId === jobCardId || (!!woId && d.woId === woId)) {
      void qc.invalidateQueries({ queryKey: ['job-pieces', jobCardId] })
      void qc.invalidateQueries({ queryKey: ['job-timeline', jobCardId] })
      onChanged()
    }
  })
  const current = data?.current ?? null
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    if (!current) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [current])

  if (!data) return null
  const s = timeline?.summary
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Radio className="h-5 w-5 text-emerald-600" />On the machine now</CardTitle>
        <CardDescription>Updates live while the operator works.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-center gap-4 rounded-lg border p-3">
          <span className="flex items-center gap-2 font-medium"><Cpu className="h-4 w-4" />{machineName ?? '—'}</span>
          {current ? (
            <span className="flex items-center gap-2 text-sm">
              <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-emerald-500" />
              <b>{LABEL[current.activity] ?? current.activity}</b>
              {current.pieceNo ? <>on <b>piece {current.pieceNo}</b> <span className="font-mono text-xs text-muted-foreground">{current.serialNo}</span></> : null}
              <span className="tabular-nums text-muted-foreground">· {clock((now - new Date(current.startedAt).getTime()) / 1000)}</span>
            </span>
          ) : (
            <span className="text-sm text-muted-foreground">No timer running</span>
          )}
          {s && (
            <span className="ml-auto text-sm text-muted-foreground">
              Setup {s.actual.setupMin.toFixed(1)} min{s.planned ? ` / plan ${s.planned.setupMin}` : ''}
              {s.actual.cycleMinPerPiece !== null ? ` · cycle ${s.actual.cycleMinPerPiece.toFixed(1)} min/pc${s.planned ? ` / plan ${s.planned.cycleMin}` : ''}` : ''}
            </span>
          )}
        </div>

        {data.lots.length === 0 ? (
          <p className="text-sm text-muted-foreground">No lot yet — pieces are counted by quantity on this work order.</p>
        ) : data.lots.map((l) => {
          const pieces = data.pieces.filter((p) => p.lotId === l.id)
          const ok = pieces.filter((p) => p.state === 'OK').length
          const rej = pieces.filter((p) => p.state === 'REJECTED').length
          return (
            <div key={l.id} className="space-y-1.5">
              <p className="flex flex-wrap items-center gap-2 text-sm">
                <Layers className="h-4 w-4" /><span className="font-mono font-semibold">{l.lotNo}</span>
                <span className="text-muted-foreground">{ok} OK · {rej} rejected · {pieces.length - ok - rej} open at this operation</span>
              </p>
              <div className="flex flex-wrap gap-1">
                {pieces.map((p) => (
                  <Link key={p.id} to={`/quality/pieces?serial=${encodeURIComponent(p.serialNo)}`} title={`${p.serialNo} · ${p.state.replace('_', ' ').toLowerCase()}`}
                    className={cn('flex h-7 min-w-7 items-center justify-center rounded px-1 text-xs font-semibold tabular-nums', DOT[p.state],
                      current?.pieceId === p.id && 'ring-2 ring-emerald-600 ring-offset-1')}>
                    {p.pieceNo}
                  </Link>
                ))}
              </div>
            </div>
          )
        })}
      </CardContent>
    </Card>
  )
}
