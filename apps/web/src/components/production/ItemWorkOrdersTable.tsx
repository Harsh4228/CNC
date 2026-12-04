// One item's work orders, line by line (Work Orders → an item): running first, then released / on hold / planned,
// then finished; newest first in each (the API's order). A row opens the work order.
import { AlertTriangle, Cpu, Play } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { formatDate, cn } from '@/lib/utils'
import type { WoStatus } from '@/types/production'
import { PriorityBadge, QtyBar, WoStatusBadge, toNum } from '@/components/production/board/boardUi'

export interface WORow {
  id: string
  woNo: string
  /** Production lot number (the planner's, or the generated one after release) */
  lotNo?: string | null
  qty: string
  qtyCompleted: string
  qtyRejected: string
  dueDate: string | null
  priority: string
  status: WoStatus
  item?: { name: string; code: string; customerPartNo?: string | null; drawingNo?: string | null; drawingRev?: string | null } | null
  progressPct?: number
  isOverdue?: boolean
  customer?: { name: string } | null
  salesOrder?: { soNo: string } | null
}

export function ItemWorkOrdersTable({ wos, canEdit, selectable, isSelected, toggle, onOpen, onRelease, onPlan }: {
  wos: WORow[]; canEdit: boolean
  selectable: boolean; isSelected: (id: string) => boolean; toggle: (w: WORow) => void
  onOpen: (w: WORow) => void; onRelease: (w: WORow) => void; onPlan: (w: WORow) => void
}) {
  return (
    <div className="overflow-x-auto rounded-lg border bg-card">
      <table className="w-full min-w-[820px] text-sm">
        <thead>
          <tr className="border-b text-left text-xs text-muted-foreground">
            {selectable && <th className="w-8 px-3 py-2" />}
            <th className="px-3 py-2">Work order</th><th className="px-3 py-2">For</th><th className="px-3 py-2">Status</th>
            <th className="px-3 py-2">Pieces</th><th className="px-3 py-2">Due</th><th className="px-3 py-2">Priority</th><th className="px-3 py-2" />
          </tr>
        </thead>
        <tbody className="divide-y">
          {wos.map((w) => {
            const qty = toNum(w.qty)
            const ok = toNum(w.qtyCompleted)
            const rej = toNum(w.qtyRejected)
            const closed = w.status === 'CANCELLED' || w.status === 'COMPLETED'
            const overdue = !!w.isOverdue && !closed
            return (
              <tr key={w.id} onClick={() => onOpen(w)} className={cn('cursor-pointer hover:bg-background', w.status === 'IN_PROGRESS' && 'bg-emerald-50/60 dark:bg-emerald-950/20', closed && 'text-muted-foreground')}>
                {selectable && (
                  <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}>
                    <input type="checkbox" className="h-4 w-4" aria-label={`Select ${w.woNo}`} checked={isSelected(w.id)} onChange={() => toggle(w)} />
                  </td>
                )}
                <td className="px-3 py-2">
                  <p className="font-mono font-semibold">{w.woNo}</p>
                  {w.lotNo && <p className="font-mono text-xs text-muted-foreground">Lot {w.lotNo}</p>}
                </td>
                <td className="px-3 py-2 text-xs">{w.salesOrder?.soNo ?? 'Stock'}{w.customer?.name && <p className="text-muted-foreground">{w.customer.name}</p>}</td>
                <td className="px-3 py-2"><WoStatusBadge status={w.status} /></td>
                <td className="w-48 px-3 py-2">
                  <p className="text-xs"><b className="tabular-nums text-emerald-700">{ok}</b> of {qty} OK{rej > 0 && <span className="ml-1 font-semibold text-red-600">· {rej} rej</span>}<span className="float-right font-semibold tabular-nums">{w.progressPct ?? 0}%</span></p>
                  <QtyBar ok={ok} rejected={rej} total={qty} className="mt-1" />
                </td>
                <td className={cn('px-3 py-2 text-xs', overdue && 'font-semibold text-red-600')}>
                  {w.dueDate ? formatDate(w.dueDate) : '—'}{overdue && <p className="flex items-center gap-0.5"><AlertTriangle className="h-3 w-3" />Overdue</p>}
                </td>
                <td className="px-3 py-2"><PriorityBadge priority={w.priority} /></td>
                <td className="px-3 py-2 text-right" onClick={(e) => e.stopPropagation()}>
                  {canEdit && w.status === 'PLANNED' && <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => onRelease(w)}><Play className="mr-1 h-3.5 w-3.5" />Release</Button>}
                  {canEdit && ['RELEASED', 'IN_PROGRESS', 'ON_HOLD'].includes(w.status) && (
                    <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => onPlan(w)}><Cpu className="mr-1 h-3.5 w-3.5" />Plan machines</Button>
                  )}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
