// The stock of one tool / insert on its master page: what is on the shelf, the reorder point and bin, and the stock
// actions of Tool Room → Tooling Stock (receive, count, scrap, min / max, history) without leaving the master.
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, Boxes, ClipboardCheck, History, PackagePlus, Settings2, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { usePermissions } from '@/hooks/usePermissions'
import { toolroomApi } from '@/lib/api'
import {
  CountDialog, HistoryDialog, ReceiveDialog, ScrapDialog, SettingsDialog, type StockRow,
} from '@/pages/toolroom/ToolingStock'
import { onShelf, usedNotEntered } from '@/lib/toolingStock'

type Action = 'receive' | 'count' | 'scrap' | 'settings' | 'history'

export function ToolingStockPanel({ kind, id }: { kind: 'tool' | 'insert'; id: string }) {
  const { can } = usePermissions()
  const canEdit = can('toolroom.edit')
  const canView = canEdit || can('toolroom.view')
  const [open, setOpen] = useState<Action | null>(null)
  const { data, isLoading, isError, refetch } = useQuery<StockRow[]>({
    queryKey: ['tooling-stock'],
    queryFn: toolroomApi.getToolingStock,
    enabled: canView,
  })
  if (!canView) return null
  const row = data?.find((r) => r.kind === kind && r.id === id)

  return (
    <div className="rounded-xl border bg-card p-4">
      <p className="mb-3 flex items-center gap-2 text-sm font-semibold"><Boxes className="h-4 w-4 text-muted-foreground" />Stock</p>
      {isLoading ? <MachineLoader size="sm" /> : isError ? (
        <div className="flex items-center justify-between gap-2 text-sm text-destructive">Could not load the stock.<Button size="sm" variant="outline" onClick={() => void refetch()}>Try again</Button></div>
      ) : !row ? (
        <p className="text-sm text-muted-foreground">Not in the tooling stock (inactive?).</p>
      ) : (
        <>
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className={`rounded-lg border p-2 ${row.low ? 'border-amber-300 bg-amber-50' : ''}`}>
              <p className="text-2xl font-bold tabular-nums">{onShelf(row.qty)}</p><p className="text-2xs text-muted-foreground">on the shelf</p>
            </div>
            {row.kind === 'tool' && !row.isConsumable
              ? <div className="rounded-lg border p-2"><p className="text-2xl font-bold tabular-nums">{row.out}</p><p className="text-2xs text-muted-foreground">issued out</p></div>
              : <div className="rounded-lg border p-2"><p className="text-2xl font-bold tabular-nums">{row.used}</p><p className="text-2xs text-muted-foreground">used</p></div>}
            <div className="rounded-lg border p-2"><p className="text-2xl font-bold tabular-nums">{row.minQty}</p><p className="text-2xs text-muted-foreground">min{row.maxQty !== null ? ` · max ${row.maxQty}` : ''}</p></div>
          </div>
          {usedNotEntered(row.qty) > 0 && <p className="mt-2 text-xs text-amber-800">{usedNotEntered(row.qty)} used, not entered — Receive or Stock count to put the real stock in.</p>}
          <p className="mt-2 text-xs text-muted-foreground">Bin: <b className="text-foreground">{row.location || '—'}</b></p>
          {row.low && (
            <p className="mt-2 flex items-center gap-1.5 text-xs font-medium text-amber-800">
              <AlertTriangle className="h-3.5 w-3.5" />Low stock{row.reorderQty ? ` — order ${row.reorderQty}` : ''}
            </p>
          )}
          <div className="mt-3 grid grid-cols-2 gap-2">
            {canEdit && <Button type="button" size="sm" onClick={() => setOpen('receive')}><PackagePlus className="mr-1.5 h-4 w-4" />Receive</Button>}
            {canEdit && <Button type="button" size="sm" variant="outline" onClick={() => setOpen('count')}><ClipboardCheck className="mr-1.5 h-4 w-4" />Stock count</Button>}
            {canEdit && <Button type="button" size="sm" variant="outline" onClick={() => setOpen('settings')}><Settings2 className="mr-1.5 h-4 w-4" />Min, max, bin</Button>}
            {canEdit && <Button type="button" size="sm" variant="outline" disabled={onShelf(row.qty) < 1} onClick={() => setOpen('scrap')}><Trash2 className="mr-1.5 h-4 w-4" />Scrap</Button>}
            <Button type="button" size="sm" variant="ghost" className="col-span-2" onClick={() => setOpen('history')}><History className="mr-1.5 h-4 w-4" />History</Button>
          </div>
          {open === 'receive' && <ReceiveDialog row={row} onClose={() => setOpen(null)} />}
          {open === 'count' && <CountDialog row={row} onClose={() => setOpen(null)} />}
          {open === 'scrap' && <ScrapDialog row={row} onClose={() => setOpen(null)} />}
          {open === 'settings' && <SettingsDialog row={row} onClose={() => setOpen(null)} />}
          {open === 'history' && <HistoryDialog row={row} onClose={() => setOpen(null)} />}
        </>
      )}
    </div>
  )
}
