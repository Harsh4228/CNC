/**
 * Pick a drawing from the Ballooning module (one that belongs to no item yet), to use for an item instead of
 * uploading and reading the file again: its file, dimensions and balloons come over as they are.
 */
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { CircleDot, X } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Modal } from '@/components/shared/Modal'
import { usePermissions } from '@/hooks/usePermissions'
import { ballooningApi, type BalloonDrawingRow } from '@/lib/api'
import { apiMessage } from '@/lib/errors'
import { formatDate } from '@/lib/utils'

export type BalloonedPick = Pick<BalloonDrawingRow, 'revId' | 'drawingId' | 'drawingNo' | 'title' | 'revision' | 'balloons' | 'dimensions'>

/** Whether this user can use ballooned drawings at all (the Ballooning module is on and they may see it) */
export const useCanUseBallooned = () => usePermissions().can('ballooning.view')

export function BalloonedDrawingPicker({ open, onOpenChange, onPick }: { open: boolean; onOpenChange: (o: boolean) => void; onPick: (d: BalloonedPick) => void }) {
  const [search, setSearch] = useState('')
  const { data, isLoading, error } = useQuery({
    queryKey: ['ballooned-picker', search],
    queryFn: () => ballooningApi.list({ search: search || undefined, pageSize: 30 }),
    enabled: open,
  })
  const rows: BalloonDrawingRow[] = data?.items ?? []
  return (
    <Modal open={open} onOpenChange={onOpenChange} size="lg" title="Use a ballooned drawing"
      description="Drawings from the Ballooning module that no item uses yet. The file, the dimensions and the balloons come over as they are — nothing is read again. The drawing then belongs to the item and leaves the Ballooning list.">
      <div className="space-y-3">
        <Input autoFocus value={search} onChange={e => setSearch(e.target.value)} placeholder="Search by drawing no or title…" />
        <div className="max-h-[50vh] overflow-auto rounded-md border">
          {isLoading && <p className="px-4 py-8 text-center text-sm text-muted-foreground">Loading…</p>}
          {error != null && <p className="px-4 py-8 text-center text-sm text-destructive">{apiMessage(error)}</p>}
          {!isLoading && !error && rows.length === 0 && (
            <p className="px-4 py-8 text-center text-sm text-muted-foreground">No ballooned drawings{search ? ' match' : ' yet'}. Upload and balloon one in the Ballooning module first.</p>
          )}
          <ul className="divide-y">
            {rows.map(r => {
              const blocked = r.approvedAt ? 'Approved — approval belongs to Engineering' : null
              return (
                <li key={r.revId}>
                  <button type="button" disabled={!!blocked} onClick={() => { onPick(r); onOpenChange(false) }}
                    className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50">
                    <span className="min-w-0 flex-1">
                      <span className="block font-mono text-sm font-semibold">{r.drawingNo} <span className="font-sans text-xs font-normal text-muted-foreground">Rev {r.revision}</span></span>
                      <span className="block truncate text-xs text-muted-foreground">{r.title || 'No title'} · uploaded {formatDate(r.createdAt)}</span>
                    </span>
                    {blocked
                      ? <Badge variant="warning">{blocked}</Badge>
                      : r.dimensions === 0
                        ? <Badge variant="warning">Not ballooned</Badge>
                        : <span className="shrink-0 text-xs"><CircleDot className="mr-1 inline h-3 w-3 text-red-600" />{r.balloons}{r.balloons < r.dimensions ? ` of ${r.dimensions}` : ''} balloons</span>}
                  </button>
                </li>
              )
            })}
          </ul>
        </div>
      </div>
    </Modal>
  )
}

/** The chosen ballooned drawing, shown where the file would be */
export function BalloonedChip({ drawing, onRemove }: { drawing: BalloonedPick; onRemove?: () => void }) {
  return (
    <div className="flex items-center gap-2 rounded-md border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm">
      <CircleDot className="h-4 w-4 shrink-0 text-red-600" />
      <span className="min-w-0 flex-1">
        <span className="font-mono font-semibold">{drawing.drawingNo}</span> Rev {drawing.revision}
        <span className="block text-xs text-muted-foreground">{drawing.title ? `${drawing.title} · ` : ''}{drawing.dimensions} dimensions, {drawing.balloons} on the drawing — taken over as they are</span>
      </span>
      {onRemove && <Button type="button" variant="ghost" size="sm" onClick={onRemove}><X className="mr-1 h-3.5 w-3.5" />Remove</Button>}
    </div>
  )
}
