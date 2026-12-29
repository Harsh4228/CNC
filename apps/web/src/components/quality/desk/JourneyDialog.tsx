import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { Modal } from '@/components/shared/Modal'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { qualityApi } from '@/lib/api'
import { apiMessage } from '@/lib/errors'
import { formatDateTime } from '@/lib/utils'

type Data = {
  piece: { id: string; serialNo: string; status: string; rejectReason: string | null; lotNo: string; woNo: string; itemCode: string | null }
  setups: {
    id: string; sequence: number; name: string; status: string; startedAt: string | null; completedAt: string | null; operator: string | null
    machine: string | null; rejectReason: string | null; timesRedone: number; readingsOk: number; readingsNg: number; corrections: number
  }[]
  events: { decision: string; reason: string | null; from: string | null; to: string | null; ncrNo: string | null; at: string; by: string | null; detail: string | null }[]
}
const WORD: Record<string, string> = { ACCEPT: 'Set OK', REWORK: 'Sent back for rework', REJECT: 'Rejected', MOVE: 'Moved', READING_CHANGED: 'Reading changed', READING_ADDED: 'Reading added' }

/** The whole story of one piece: each setup (status, who, which machine, how many times redone, readings) and every decision. */
export function JourneyDialog({ pieceId, onClose }: { pieceId: string; onClose: () => void }) {
  const { data, isLoading, error } = useQuery<Data>({ queryKey: ['desk-journey', pieceId], queryFn: () => qualityApi.deskJourney(pieceId) })
  return (
    <Modal open onOpenChange={(o) => { if (!o) onClose() }} title={`Full history · ${data?.piece.serialNo ?? ''}`} size="2xl" footer={<Button variant="outline" onClick={onClose}>Close</Button>}>
      {isLoading && <p className="text-sm text-muted-foreground">Loading...</p>}
      {error && <p className="text-sm text-destructive">{apiMessage(error)}</p>}
      {data && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <StatusBadge status={data.piece.status} /><span className="text-muted-foreground">Batch {data.piece.lotNo} · {data.piece.woNo} · {data.piece.itemCode}</span>
            <Link className="text-primary hover:underline" to={`/quality/pieces?serial=${encodeURIComponent(data.piece.serialNo)}`}>Piece record</Link>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="py-2 pr-3">Setup</th><th className="pr-3">Now</th><th className="pr-3">Operator · machine</th><th className="pr-3">Started</th><th className="pr-3">Done</th><th className="pr-3">Redone</th><th>Readings</th></tr></thead>
              <tbody>
                {data.setups.map((s) => (
                  <tr key={s.id} className="border-b last:border-0 align-top">
                    <td className="py-2 pr-3">{s.sequence} · {s.name}</td>
                    <td className="pr-3"><StatusBadge status={s.status} />{s.rejectReason && <p className="text-xs text-muted-foreground">{s.rejectReason}</p>}</td>
                    <td className="pr-3 text-xs">{s.operator ?? '-'}{s.machine ? ` · ${s.machine}` : ''}</td>
                    <td className="pr-3 text-xs">{s.startedAt ? formatDateTime(s.startedAt) : '-'}</td>
                    <td className="pr-3 text-xs">{s.completedAt ? formatDateTime(s.completedAt) : '-'}</td>
                    <td className="pr-3 tabular-nums">{s.timesRedone ? `${s.timesRedone}×` : '-'}</td>
                    <td className="text-xs tabular-nums">{s.readingsOk + s.readingsNg ? `${s.readingsOk} OK · ${s.readingsNg} NG` : '-'}{s.corrections ? ` · ${s.corrections} corrected` : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div>
            <p className="mb-1 text-xs font-medium text-muted-foreground">Everything done to this piece, latest first</p>
            {data.events.length === 0 && <p className="text-sm text-muted-foreground">Nothing was changed by quality yet.</p>}
            <ul className="space-y-1 text-sm">
              {data.events.map((e, i) => (
                <li key={i} className="flex flex-wrap gap-x-2">
                  <span className="font-medium">{WORD[e.decision] ?? e.decision}</span>
                  {(e.from || e.to) && <span>{e.from ?? ''}{e.from && e.to ? ' → ' : ''}{e.to ?? ''}</span>}
                  {e.detail && <span className="font-mono text-xs">{e.detail}</span>}
                  {e.reason && <span className="text-muted-foreground">{e.reason}</span>}
                  {e.ncrNo && <span className="text-muted-foreground">NCR {e.ncrNo}</span>}
                  <span className="text-xs text-muted-foreground">{e.by ?? ''} · {formatDateTime(e.at)}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </Modal>
  )
}
