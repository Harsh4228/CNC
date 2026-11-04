import { DataTable } from '@/components/shared/DataTable'
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { Modal } from '@/components/shared/Modal'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { Badge } from '@/components/ui/badge'
import { masterApi } from '@/lib/api'
import { formatDateTime } from '@/lib/utils'

interface Snapshot {
  id: string
  approvedAt: string
  approvedByName: string | null
  stepCount: number
  drawing: { drawingNo: string; revision: string | null } | null
  steps: Array<{
    id: string; sequence: number; machineType: string | null; setupTimeMin: string | null; cycleTimeMin: string | null
    isExternal: boolean; operation: { name: string; code: string } | null; tools?: unknown[]
  }>
}

/**
 * Read-only history of the item's one routing: the steps exactly as they were at each approval
 * (users never manage routing revisions — this answers "what did we approve / run back then").
 */
export function RoutingHistoryDialog({ routingId, open, onOpenChange }: {
  routingId: string
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [expanded, setExpanded] = useState<string | null>(null)
  const { data: history = [], isLoading } = useQuery<Snapshot[]>({
    queryKey: ['routing-history', routingId],
    queryFn: () => masterApi.getRoutingHistory(routingId),
    enabled: open,
  })

  return (
    <Modal open={open} onOpenChange={onOpenChange} title="Routing history" size="lg"
      description="Every approval is kept with its steps, newest first. Editing the routing never changes these.">
      {isLoading ? (
        <MachineLoader label="Loading history..." size="sm" />
      ) : history.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">Not approved yet — the first approval is recorded here.</p>
      ) : (
        <div className="max-h-[65vh] space-y-2 overflow-y-auto md:max-h-none md:overflow-visible">
          {history.map((h, i) => {
            const open_ = expanded === h.id
            return (
              <div key={h.id} className="rounded-md border">
                <button type="button" className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-muted/40"
                  onClick={() => setExpanded(open_ ? null : h.id)}>
                  <span className="flex items-center gap-2">
                    {open_ ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                    <span className="font-medium">{formatDateTime(h.approvedAt)}</span>
                    {i === 0 && <Badge variant="success" className="text-[10px]">latest approval</Badge>}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {h.stepCount} step{h.stepCount === 1 ? '' : 's'}
                    {h.drawing ? ` · drawing ${h.drawing.drawingNo} Rev ${h.drawing.revision ?? '—'}` : ''}
                    {h.approvedByName ? ` · by ${h.approvedByName}` : ''}
                  </span>
                </button>
                {open_ && (
                  <DataTable<NonNullable<NonNullable<typeof h>['steps']>[number], unknown> tableId="pages-master-routing-history-dialog-detail-1" data={h.steps ?? []} columns={[
                      {
                          id: 'sequence', header: "#", accessorFn: (s, index) => s?.sequence, cell: ({ row }) => {
                              const s = row.original;
                              return <div className="px-3 py-1 font-mono">{s.sequence}</div>;
                          }
                      },
                      {
                          id: 'operation', header: "Operation", accessorFn: (s, index) => s?.operation?.name, cell: ({ row }) => {
                              const s = row.original;
                              return <div className="px-3 py-1">{s.operation?.name ?? '—'}</div>;
                          }
                      },
                      {
                          id: 'isExternal', header: "Machine type", accessorFn: (s, index) => s?.isExternal ? 'Outsourced' : s?.machineType ?? '—', cell: ({ row }) => {
                              const s = row.original;
                              return <div className="px-3 py-1">{s.isExternal ? 'Outsourced' : s.machineType ?? '—'}</div>;
                          }
                      },
                      {
                          id: 'setupTimeMin', header: "Setup", accessorFn: (s, index) => s?.setupTimeMin, cell: ({ row }) => {
                              const s = row.original;
                              return <div className="px-3 py-1 text-right">{s.setupTimeMin ?? '—'}min</div>;
                          }, meta: { filterType: 'number' }
                      },
                      {
                          id: 'cycleTimeMin', header: "Cycle", accessorFn: (s, index) => s?.cycleTimeMin, cell: ({ row }) => {
                              const s = row.original;
                              return <div className="px-3 py-1 text-right">{s.cycleTimeMin == null ? '—' : Number(s.cycleTimeMin)}min</div>;
                          }, meta: { filterType: 'number' }
                      }
                  ]} />
                )}
              </div>
            )
          })}
        </div>
      )}
    </Modal>
  )
}
