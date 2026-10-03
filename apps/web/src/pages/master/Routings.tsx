import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Eye, Edit, MoreHorizontal, Plus } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { editUrl } from '@/components/shared/DetailPage'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { usePermissions } from '@/hooks/usePermissions'
import { masterApi } from '@/lib/api'
import { formatDate } from '@/lib/utils'
import type { Routing } from '@/types'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { ItemCombobox } from '@/components/shared/ItemCombobox'

export default function Routings() {
  const navigate = useNavigate()
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  // Each item has one routing: "New Routing" picks the item and opens its Routing tab (created there on first open)
  const [newOpen, setNewOpen] = useState(false)
  const [pickedItemId, setPickedItemId] = useState('')
  const { canEdit } = usePermissions()

  const { data, isLoading } = useQuery({
    queryKey: ['routings', page, search],
    queryFn: () => masterApi.getRoutings({ page, limit: 20, search }),
  })

  const columns: ColumnDef<Routing>[] = [
    {
      id: 'item',
      header: 'Item',
      cell: ({ row }) => (
        <div>
          <p className="font-medium">{row.original.item?.name || '-'}</p>
          <p className="text-xs text-muted-foreground font-mono">{row.original.item?.code || ''}</p>
        </div>
      ),
    },
    {
      id: 'ops',
      header: 'Operations',
      cell: ({ row }) => {
        const count = row.original.operationCount ?? row.original.operations?.length ?? 0
        return count > 0
          ? <span className="text-xs bg-slate-100 rounded-full px-2 py-0.5">{count} ops</span>
          : <span className="text-xs text-amber-600">No operations</span>
      },
    },
    {
      accessorKey: 'status', header: 'Status',
      cell: ({ row }) => (
        <div className="flex flex-wrap items-center gap-1">
          <StatusBadge status={row.original.status} />
          {row.original.needsReview && <Badge variant="outline" className="border-amber-300 text-xs text-amber-700">Drawing changed — review</Badge>}
        </div>
      ),
    },
    {
      id: 'approved',
      header: 'Approved',
      cell: ({ row }) => row.original.approvedAt ? (
        <span className="text-xs text-muted-foreground">{formatDate(row.original.approvedAt)}</span>
      ) : <span className="text-xs text-muted-foreground">-</span>,
    },
    {
      id: 'actions',
      header: 'Actions',
      cell: ({ row }) => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" onClick={(e) => e.stopPropagation()}><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
          {/* Portal events still bubble through the React tree — keep them off the row's onRowClick */}
          <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
            <DropdownMenuItem onClick={() => navigate(`/master/routings/${row.original.id}`)}><Eye className="mr-2 h-4 w-4" />View</DropdownMenuItem>
            {/* Old routings are read-only: they open in view mode */}
            {canEdit('master/routings') && row.original.isActive !== false && (
              <DropdownMenuItem onClick={() => navigate(editUrl(`/master/routings/${row.original.id}`))}><Edit className="mr-2 h-4 w-4" />Edit</DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
  ]

  return (
    <div>
      <PageHeader
        title="Routings"
        description="One routing per item — the operation sequence used for quoting and production"
        breadcrumbs={[{ label: 'Master Data' }, { label: 'Routings' }]}
        actions={canEdit('master/routings') && <Button onClick={() => setNewOpen(true)}><Plus className="mr-2 h-4 w-4" />New Routing</Button>}
      />
      <DataTable
        columns={columns}
        data={data?.items || []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        onPageChange={setPage}
        searchable
        onSearch={setSearch}
        searchPlaceholder="Search routings..."
        onRowClick={(row) => navigate(`/master/routings/${row.id}`)}
      />
      <Modal open={newOpen} onOpenChange={(v) => { setNewOpen(v); if (!v) setPickedItemId('') }} title="New Routing" size="sm"
        description="Pick the item. Its routing opens in the item's Routing tab, where you add the operations."
        footer={<>
          <Button variant="outline" onClick={() => setNewOpen(false)}>Cancel</Button>
          <Button disabled={!pickedItemId} onClick={() => navigate(`/master/items/${pickedItemId}?tab=routing`)}>Open Routing</Button>
        </>}>
        <FormField label="Item" required>
          <ItemCombobox value={pickedItemId} onChange={setPickedItemId} placeholder="Search item..." />
        </FormField>
      </Modal>
    </div>
  )
}
