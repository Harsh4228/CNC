import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { Modal } from '@/components/shared/Modal'
import { StatusBadge, statusTone } from '@/components/shared/StatusBadge'
import { StatTile } from '@/components/shared/StatTile'
import { Button } from '@/components/ui/button'
import { qualityApi } from '@/lib/api'
import { apiMessage } from '@/lib/errors'
import { cn, formatDateTime } from '@/lib/utils'
import { ArrowRight, Ban, CheckCircle2, MoveRight, Pencil, Plus, Undo2 } from 'lucide-react'
import type { ReactNode } from 'react'

type Data = {
  piece: { id: string; serialNo: string; status: string; rejectReason: string | null; lotNo: string; woNo: string; itemCode: string | null }
  setups: {
    id: string; sequence: number; name: string; status: string; startedAt: string | null; completedAt: string | null; operator: string | null
    machine: string | null; rejectReason: string | null; timesRedone: number; readingsOk: number; readingsNg: number; corrections: number
  }[]
  events: { decision: string; reason: string | null; from: string | null; to: string | null; ncrNo: string | null; at: string; by: string | null; detail: string | null }[]
}
// What each kind of entry is called, which colour it gets (a status key of StatusBadge) and its icon
const KIND: Record<string, { word: string; tone: string; icon: ReactNode }> = {
  ACCEPT: { word: 'Set OK', tone: 'OK', icon: <CheckCircle2 className="h-4 w-4" /> },
  REWORK: { word: 'Sent for rework', tone: 'REWORK', icon: <Undo2 className="h-4 w-4" /> },
  REJECT: { word: 'Rejected', tone: 'REJECTED', icon: <Ban className="h-4 w-4" /> },
  MOVE: { word: 'Moved to setup', tone: 'IN_PROCESS', icon: <MoveRight className="h-4 w-4" /> },
  READING_CHANGED: { word: 'Reading changed', tone: 'QUEUED', icon: <Pencil className="h-4 w-4" /> },
  READING_ADDED: { word: 'Reading added', tone: 'QUEUED', icon: <Plus className="h-4 w-4" /> },
}

/** The whole story of one piece: its route, each setup (status, who, which machine, how often redone, readings) and a timeline of everything done to it. */
export function JourneyDialog({ pieceId, onClose }: { pieceId: string; onClose: () => void }) {
  const { data, isLoading, error } = useQuery<Data>({ queryKey: ['desk-journey', pieceId], queryFn: () => qualityApi.deskJourney(pieceId) })
  const redone = data?.setups.reduce((n, s) => n + s.timesRedone, 0) ?? 0
  const corrected = data?.setups.reduce((n, s) => n + s.corrections, 0) ?? 0
  const okCount = data?.setups.filter((s) => s.status === 'OK').length ?? 0
  return (
    <Modal open onOpenChange={(o) => { if (!o) onClose() }} title={`Full history · ${data?.piece.serialNo ?? ''}`} size="2xl" footer={<Button variant="outline" onClick={onClose}>Close</Button>}>
      {isLoading && <p className="text-sm text-muted-foreground">Loading...</p>}
      {error && <p className="text-sm text-destructive">{apiMessage(error)}</p>}
      {data && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <StatusBadge status={data.piece.status} /><span className="text-muted-foreground">Batch {data.piece.lotNo} · {data.piece.woNo} · {data.piece.itemCode}</span>
            <Link className="text-primary hover:underline" to={`/quality/pieces?serial=${encodeURIComponent(data.piece.serialNo)}`}>Piece record</Link>
          </div>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <StatTile label="Setups done OK" value={`${okCount}/${data.setups.length}`} tone={okCount === data.setups.length ? 'success' : 'neutral'} />
            <StatTile label="Times redone" value={redone} tone={redone ? 'warning' : 'neutral'} />
            <StatTile label="Readings corrected" value={corrected} tone={corrected ? 'info' : 'neutral'} />
            <StatTile label="Changes by quality" value={data.events.length} />
          </div>

          <section aria-label="Route" className="space-y-2">
            <h3 className="text-sm font-semibold">Route</h3>
            <div className="flex flex-wrap items-center gap-1.5">
              {data.setups.map((s, i) => (
                <span key={s.id} className="flex items-center gap-1.5">
                  {i > 0 && <ArrowRight className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />}
                  <span className={cn('rounded-md border px-2 py-1 text-xs font-medium', statusTone(s.status))} title={s.status}>
                    {s.sequence} · {s.name}{s.timesRedone ? ` · ${s.timesRedone}× redone` : ''}
                  </span>
                </span>
              ))}
            </div>
          </section>

          <section aria-label="Setups" className="space-y-2">
            <h3 className="text-sm font-semibold">Setup by setup</h3>
            <div className="overflow-x-auto rounded-md border">
              <table className="w-full text-sm">
                <thead className="bg-muted/50"><tr className="border-b text-left text-xs text-muted-foreground">
                  <th className="px-3 py-2">Setup</th><th className="pr-3">Now</th><th className="pr-3">Operator · machine</th><th className="pr-3">Started</th><th className="pr-3">Done</th><th className="pr-3">Redone</th><th className="pr-3">Readings</th>
                </tr></thead>
                <tbody>
                  {data.setups.map((s) => (
                    <tr key={s.id} className="border-b last:border-0 align-top">
                      <td className="px-3 py-2 font-medium">{s.sequence} · {s.name}</td>
                      <td className="pr-3"><StatusBadge status={s.status} />{s.rejectReason && <p className="text-xs text-muted-foreground">{s.rejectReason}</p>}</td>
                      <td className="pr-3 text-xs">{s.operator ?? '-'}{s.machine ? <span className="text-muted-foreground"> · {s.machine}</span> : null}</td>
                      <td className="pr-3 text-xs tabular-nums">{s.startedAt ? formatDateTime(s.startedAt) : '-'}</td>
                      <td className="pr-3 text-xs tabular-nums">{s.completedAt ? formatDateTime(s.completedAt) : '-'}</td>
                      <td className="pr-3 tabular-nums">{s.timesRedone ? `${s.timesRedone}×` : '-'}</td>
                      <td className="pr-3 text-xs tabular-nums">{s.readingsOk + s.readingsNg ? `${s.readingsOk} OK · ${s.readingsNg} NG` : '-'}{s.corrections ? ` · ${s.corrections} corrected` : ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section aria-label="Timeline" className="space-y-2">
            <h3 className="text-sm font-semibold">Timeline <span className="font-normal text-muted-foreground">· latest first</span></h3>
            {data.events.length === 0 && <p className="text-sm text-muted-foreground">Nothing was changed by quality yet.</p>}
            <ol className="relative space-y-3 border-l pl-5">
              {data.events.map((e, i) => {
                const k = KIND[e.decision] ?? { word: e.decision, tone: 'QUEUED', icon: <Pencil className="h-4 w-4" /> }
                const [was, now] = e.detail?.includes(' → ') ? [e.detail.split(': ')[0], e.detail.split(': ').slice(1).join(': ')] : [null, null]
                return (
                  <li key={i} className="relative">
                    <span className={cn('absolute -left-[31px] flex h-6 w-6 items-center justify-center rounded-full border bg-background', statusTone(k.tone))} aria-hidden>{k.icon}</span>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="text-sm font-semibold">{k.word}</span>
                      {(e.from || e.to) && (
                        <span className="flex items-center gap-1 text-xs">
                          {e.from && <span className="rounded border px-1.5 py-0.5">{e.from}</span>}
                          {e.from && e.to && <ArrowRight className="h-3 w-3 text-muted-foreground" aria-hidden />}
                          {e.to && <span className="rounded border px-1.5 py-0.5">{e.to}</span>}
                        </span>
                      )}
                      {e.ncrNo && <span className="rounded bg-muted px-1.5 py-0.5 text-xs">NCR {e.ncrNo}</span>}
                      <span className="ml-auto text-xs tabular-nums text-muted-foreground">{formatDateTime(e.at)}{e.by ? ` · ${e.by}` : ''}</span>
                    </div>
                    {e.detail && (
                      <p className="mt-1 text-sm">
                        {was !== null && now !== null
                          ? <><span className="text-muted-foreground">{was}: </span><span className="font-mono">{now}</span></>
                          : <span className="font-mono">{e.detail}</span>}
                      </p>
                    )}
                    {e.reason && <p className="mt-0.5 text-sm text-muted-foreground">{e.reason}</p>}
                  </li>
                )
              })}
            </ol>
          </section>
        </div>
      )}
    </Modal>
  )
}
