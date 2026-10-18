import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { ItemCombobox } from '@/components/shared/ItemCombobox'
import { FormField } from '@/components/shared/FormField'
import { Badge } from '@/components/ui/badge'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { storesApi } from '@/lib/api'
import { formatDateTime, formatQty } from '@/lib/utils'

type Row = {
  id: string; createdAt: string; txnType: 'RECEIPT' | 'ISSUE' | 'ADJUSTMENT'; qty: string; balanceAfter: string
  ownerType: 'OWN' | 'CUSTOMER'; referenceNo: string | null; challanNo: string | null; notes: string | null
  itemCode: string; itemName: string; unit: string; customerName: string | null; lotNo: string | null
  doneBy: string | null; doneByCode: string | null
}

const TXN_COLORS: Record<string, string> = {
  RECEIPT: 'bg-green-100 text-green-800',
  ISSUE: 'bg-red-100 text-red-800',
  ADJUSTMENT: 'bg-yellow-100 text-yellow-800',
}

/** Every movement of item stock: what, how much, the balance after it, the paper it came from, and who did it. */
export default function ItemLedger() {
  const [page, setPage] = useState(1)
  const [itemId, setItemId] = useState('')
  const [owner, setOwner] = useState<'ALL' | 'OWN' | 'CUSTOMER'>('ALL')

  const { data, isLoading } = useQuery({
    queryKey: ['item-stock-ledger', page, itemId, owner],
    queryFn: () => storesApi.getItemStockLedger({ page, pageSize: 50, itemId: itemId || undefined, owner: owner === 'ALL' ? undefined : owner }),
  })

  const columns: ColumnDef<Row>[] = [
    { accessorKey: 'createdAt', header: 'When', cell: ({ getValue }) => <span className="whitespace-nowrap text-xs">{formatDateTime(getValue() as string)}</span> },
    {
      accessorKey: 'txnType', header: 'Type',
      cell: ({ getValue }) => <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${TXN_COLORS[getValue() as string] ?? ''}`}>{getValue() as string}</span>,
    },
    {
      id: 'item', header: 'Item',
      cell: ({ row: { original: r } }) => <div><p className="font-medium">{r.itemName}</p><p className="font-mono text-xs text-muted-foreground">{r.itemCode}</p></div>,
    },
    {
      id: 'owner', header: 'Owner',
      cell: ({ row: { original: r } }) => r.ownerType === 'CUSTOMER'
        ? <div><Badge variant="info" className="whitespace-nowrap text-xs">Customer</Badge><p className="mt-0.5 text-xs text-muted-foreground">{r.customerName}</p></div>
        : <Badge variant="outline" className="whitespace-nowrap text-xs">Own</Badge>,
    },
    {
      id: 'qty', header: 'Qty',
      cell: ({ row: { original: r } }) => {
        const q = Number(r.qty)
        return <span className={`font-semibold ${q < 0 ? 'text-red-600' : 'text-green-600'}`}>{q < 0 ? '' : '+'}{formatQty(q, r.unit)}</span>
      },
    },
    { id: 'balance', header: 'Balance after', cell: ({ row: { original: r } }) => <span className="font-mono text-sm">{formatQty(r.balanceAfter, r.unit)}</span> },
    {
      id: 'ref', header: 'Reference',
      cell: ({ row: { original: r } }) => (
        <div className="text-xs">
          <p className="font-mono">{r.referenceNo ?? '-'}</p>
          {r.challanNo && <p className="text-muted-foreground">Challan {r.challanNo}</p>}
          {r.lotNo && <p className="text-muted-foreground">{r.lotNo}</p>}
        </div>
      ),
    },
    {
      id: 'by', header: 'Done by',
      cell: ({ row: { original: r } }) => <div className="text-xs"><p>{r.doneBy ?? '-'}</p>{r.doneByCode && r.doneBy !== r.doneByCode && <p className="font-mono text-muted-foreground">{r.doneByCode}</p>}</div>,
    },
    { accessorKey: 'notes', header: 'Notes', cell: ({ getValue }) => <span className="text-xs text-muted-foreground">{(getValue() as string) || '-'}</span> },
  ]

  return (
    <div className="space-y-4">
      <PageHeader title="Item Ledger" description="Every movement of item stock, with who did it" breadcrumbs={[{ label: 'Stores' }, { label: 'Item Ledger' }]} />
      <div className="flex flex-wrap items-end gap-3">
        <FormField label="Item" className="w-72"><ItemCombobox value={itemId} onChange={(id) => { setItemId(id); setPage(1) }} placeholder="All items" /></FormField>
        <FormField label="Owner" className="w-44">
          <Select value={owner} onValueChange={(v) => { setOwner(v as typeof owner); setPage(1) }}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">All</SelectItem>
              <SelectItem value="OWN">Own</SelectItem>
              <SelectItem value="CUSTOMER">Customers'</SelectItem>
            </SelectContent>
          </Select>
        </FormField>
      </div>
      <DataTable
        columns={columns}
        data={data?.items ?? []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        onPageChange={setPage}
      />
    </div>
  )
}
