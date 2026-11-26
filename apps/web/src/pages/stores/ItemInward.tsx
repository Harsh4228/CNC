import { usePermanentDelete } from '@/components/shared/PermanentDelete'
import { useState } from 'react'
import { useTableQuery } from '@/hooks/useTableQuery'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Eye } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { Modal } from '@/components/shared/Modal'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { storesApi } from '@/lib/api'
import { formatDate, formatQty } from '@/lib/utils'

type Row = {
  id: string; receiptNo: string; source: 'VENDOR' | 'CUSTOMER'; challanNo: string; challanDate: string
  vehicleNo: string | null; party: string | null; lineCount: number; totalQty: string
}

export default function ItemInward() {
  const del = usePermanentDelete('item-receipts', { document: true })
  const tableQuery = useTableQuery('pages-stores-item-inward')


  const navigate = useNavigate()
  const [selected, setSelected] = useState<string | null>(null)

  const { data, isLoading , error: tableError0, refetch: retryTable0 } = useQuery({
    queryKey: ['item-receipts', ...tableQuery.queryKey],
    queryFn: () => storesApi.getItemReceipts({ ...tableQuery.params }),
  })
  const { data: detail } = useQuery({
    queryKey: ['item-receipt', selected],
    queryFn: () => storesApi.getItemReceipt(selected!),
    enabled: !!selected,
  })

  const columns: ColumnDef<Row>[] = [
    { accessorKey: 'receiptNo', header: 'Receipt', cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span> },
    {
      accessorKey: 'source', header: 'From',
      cell: ({ getValue }) => getValue() === 'CUSTOMER'
        ? <Badge variant="info" className="whitespace-nowrap text-xs">Customer</Badge>
        : <Badge variant="outline" className="whitespace-nowrap text-xs">Vendor</Badge>,
    },
    { accessorKey: 'party', header: 'Name', cell: ({ getValue }) => (getValue() as string) || '-' },
    {
      id: 'challan', header: 'Challan',
      cell: ({ row: { original: r } }) => (
        <div className="text-xs"><p className="font-mono">{r.challanNo}</p><p className="text-muted-foreground">{formatDate(r.challanDate)}</p></div>
      ), accessorFn: (record) => [record?.challanNo, record?.challanDate].filter(value => value !== null && value !== undefined).join(' ')},
    { accessorKey: 'lineCount', header: 'Lines' , meta: { filterType: 'number' }},
    { accessorKey: 'totalQty', header: 'Accepted qty', cell: ({ getValue }) => Number(getValue()).toLocaleString('en-IN') , meta: { filterType: 'number' }},
    {
      id: 'actions', header: '',
      cell: ({ row }) => <Button variant="outline" size="sm" onClick={() => setSelected(row.original.id)}><Eye className="mr-1 h-3 w-3" />View</Button>,
    },
  ]

  return (
    <div>
      <PageHeader
        title="Item Inward"
        description="Items received on a challan, from vendors and customers"
        breadcrumbs={[{ label: 'Stores' }, { label: 'Item Inward' }]}
        actions={<Button onClick={() => navigate('/stores/item-inward/new')}><Plus className="mr-2 h-4 w-4" />Receive Items</Button>}
      />
      <DataTable error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<Row>(params => storesApi.getItemReceipts({ ...params }))}
        columns={columns}
        data={data?.items ?? []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        {...tableQuery.tableProps}
       {...del.tableProps} toolbar={del.button}/>
      {del.dialog}
      <Modal open={!!selected} onOpenChange={(o) => { if (!o) setSelected(null) }}
        title={detail ? `Receipt ${detail.receiptNo}` : 'Receipt'} description={detail ? `${detail.party ?? ''} · Challan ${detail.challanNo}` : ''}>
        {detail && (
          <div className="space-y-2">
            {detail.lines.map((l: any) => (
              <div key={l.id} className="rounded-md border p-3 text-sm">
                <p className="font-medium">{l.itemName} <span className="font-mono text-xs text-muted-foreground">{l.itemCode}</span></p>
                <p className="text-xs text-muted-foreground">
                  Received {formatQty(l.qtyReceived, l.unit)} · Accepted {formatQty(l.qtyAccepted, l.unit)}
                  {Number(l.qtyRejected) > 0 && <> · Rejected {formatQty(l.qtyRejected, l.unit)}{l.rejectionReason ? ` (${l.rejectionReason})` : ''}</>}
                </p>
              </div>
            ))}
          </div>
        )}
      </Modal>
    </div>
  )
}
