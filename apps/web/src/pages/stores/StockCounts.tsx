import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Plus } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { storesApi } from '@/lib/api'
import { usePermissions } from '@/hooks/usePermissions'
import { formatDateTime } from '@/lib/utils'
import { apiMessage } from '@/lib/errors'

type Row = { id: string; countNo: string; scope: string; status: string; notes: string | null; createdAt: string; postedAt: string | null; createdBy: string | null; lines: number; counted: number; adjusted: number }
const SCOPE: Record<string, string> = { ALL: 'Everything', MATERIAL: 'Raw material lots', ITEM: 'Item lots', SCRAP: 'Scrap' }

/** Stores → Stock Count. A sheet of what the system says is on the shelf; count, then post the differences as adjustments. */
export default function StockCounts() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const canMake = usePermissions().can('stores.edit')
  const [open, setOpen] = useState(false)
  const [scope, setScope] = useState('ALL')
  const [notes, setNotes] = useState('')
  const { data = [], isLoading, error, refetch } = useQuery<Row[]>({ queryKey: ['stock-counts'], queryFn: storesApi.getStockCounts })

  const make = useMutation({
    mutationFn: () => storesApi.createStockCount({ scope, notes: notes.trim() || undefined }),
    onSuccess: (r: { id: string; countNo: string; lines: number }) => {
      void qc.invalidateQueries({ queryKey: ['stock-counts'] })
      toast({ title: `${r.countNo} made`, description: `${r.lines} lines to count` })
      setOpen(false); setNotes('')
      navigate(`/stores/counts/${r.id}`)
    },
    onError: (e: unknown) => toast({ title: 'Could not make the sheet', description: apiMessage(e), variant: 'destructive' }),
  })

  const columns: ColumnDef<Row>[] = [
    { accessorKey: 'countNo', header: 'Count', cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span> },
    { accessorKey: 'scope', header: 'Covers', cell: ({ getValue }) => SCOPE[getValue() as string] ?? (getValue() as string), meta: { filterType: 'select' } },
    { accessorKey: 'status', header: 'Status', cell: ({ getValue }) => <StatusBadge status={getValue() === 'OPEN' ? 'IN_PROGRESS' : (getValue() as string)} />, meta: { filterType: 'select' } },
    { id: 'progress', header: 'Counted', accessorFn: (r) => r.counted, cell: ({ row: { original: r } }) => <span>{r.counted} of {r.lines}</span>, meta: { filterType: 'number' } },
    { accessorKey: 'adjusted', header: 'Corrected', cell: ({ row: { original: r } }) => r.status === 'POSTED' ? r.adjusted : <span className="text-muted-foreground">-</span>, meta: { filterType: 'number' } },
    { accessorKey: 'createdAt', header: 'Made', cell: ({ row: { original: r } }) => <div><p>{formatDateTime(r.createdAt)}</p><p className="text-xs text-muted-foreground">{r.createdBy ?? ''}</p></div>, meta: { filterType: 'date' } },
    { accessorKey: 'notes', header: 'Notes', cell: ({ getValue }) => (getValue() as string) ?? '' },
  ]

  return (
    <div className="space-y-4">
      <PageHeader
        title="Physical Stock Count"
        description="Count what is on the shelf against what the system says. Posting a count corrects the stock with an adjustment per difference, each with its reason."
        breadcrumbs={[{ label: 'Stores' }, { label: 'Stock Count' }]}
        actions={canMake && <Button onClick={() => setOpen(true)}><Plus className="mr-2 h-4 w-4" />New count</Button>}
      />
      <DataTable tableId="pages-stores-stock-counts" columns={columns} data={data} isLoading={isLoading}
        error={error ? apiMessage(error) : undefined} onRetry={() => { void refetch() }}
        onRowClick={(r) => navigate(`/stores/counts/${r.id}`)} emptyMessage="No stock count yet. Make one to check the shelves against the system." />

      <Modal open={open} onOpenChange={setOpen} title="New stock count"
        footer={<>
          <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button onClick={() => make.mutate()} disabled={make.isPending}>{make.isPending ? 'Making the sheet...' : 'Make the sheet'}</Button>
        </>}>
        <div className="space-y-4">
          <FormField label="What to count" hint="The sheet lists the lots (or scrap types) with the quantity the system holds now.">
            <Select value={scope} onValueChange={setScope}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{Object.entries(SCOPE).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
            </Select>
          </FormField>
          <FormField label="Notes"><Textarea rows={2} placeholder="e.g. month-end count, store A" value={notes} onChange={(e) => setNotes(e.target.value)} /></FormField>
        </div>
      </Modal>
    </div>
  )
}
