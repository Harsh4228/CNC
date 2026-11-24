import { useTableQuery } from '@/hooks/useTableQuery'
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { DataTable } from '@/components/shared/DataTable'
import { ItemCombobox } from '@/components/shared/ItemCombobox'
import { FormField } from '@/components/shared/FormField'
import { Badge } from '@/components/ui/badge'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { storesApi } from '@/lib/api'
import { formatDateTime, formatQty } from '@/lib/utils'
import { useT } from '@/lib/i18n'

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

/** Every movement of item stock: what, how much, the balance after it, the paper it came from, and who did it. The "Items" tab of Stores → Ledger. */
export function ItemLedgerTab() {
  const t = useT()
  const tableQuery = useTableQuery('pages-stores-item-ledger-tab')

  const [itemId, setItemId] = useState('')
  const [owner, setOwner] = useState<'ALL' | 'OWN' | 'CUSTOMER'>('ALL')

  const { data, isLoading , error: tableError0, refetch: retryTable0 } = useQuery({
    queryKey: ['item-stock-ledger', itemId, owner, ...tableQuery.queryKey],
    queryFn: () => storesApi.getItemStockLedger({ itemId: itemId || undefined, owner: owner === 'ALL' ? undefined : owner, ...tableQuery.params }),
  })

  const columns: ColumnDef<Row>[] = [
    { accessorKey: 'createdAt', header: t('When'), cell: ({ getValue }) => <span className="whitespace-nowrap text-xs">{formatDateTime(getValue() as string)}</span> , meta: { filterType: 'date' }},
    {
      accessorKey: 'txnType', header: t('Type'),
      cell: ({ getValue }) => <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${TXN_COLORS[getValue() as string] ?? ''}`}>{getValue() as string}</span>, meta: { filterType: 'select' }},
    {
      id: 'item', header: t('Item'),
      cell: ({ row: { original: r } }) => <div><p className="font-medium">{r.itemName}</p><p className="font-mono text-xs text-muted-foreground">{r.itemCode}</p></div>, accessorFn: (record) => [record?.itemName, record?.itemCode].filter(value => value !== null && value !== undefined).join(' ')},
    {
      id: 'owner', header: t('Owner'),
      cell: ({ row: { original: r } }) => r.ownerType === 'CUSTOMER'
        ? <div><Badge variant="info" className="whitespace-nowrap text-xs">{t('Customer')}</Badge><p className="mt-0.5 text-xs text-muted-foreground">{r.customerName}</p></div>
        : <Badge variant="outline" className="whitespace-nowrap text-xs">{t('Own')}</Badge>, accessorFn: (record) => [record?.ownerType, record?.customerName].filter(value => value !== null && value !== undefined).join(' ')},
    {
      id: 'qty', header: t('Qty'),
      cell: ({ row: { original: r } }) => {
        const q = Number(r.qty)
        return <span className={`font-semibold ${q < 0 ? 'text-red-600' : 'text-green-600'}`}>{q < 0 ? '' : '+'}{formatQty(q, r.unit)}</span>
      }, accessorFn: (record) => record?.qty},
    { id: 'balance', header: t('Balance after'), cell: ({ row: { original: r } }) => <span className="font-mono text-sm">{formatQty(r.balanceAfter, r.unit)}</span> , accessorFn: (record) => record?.balanceAfter},
    {
      id: 'ref', header: t('Reference'),
      cell: ({ row: { original: r } }) => (
        <div className="text-xs">
          <p className="font-mono">{r.referenceNo ?? '-'}</p>
          {r.challanNo && <p className="text-muted-foreground">Challan {r.challanNo}</p>}
          {r.lotNo && <p className="text-muted-foreground">{r.lotNo}</p>}
        </div>
      ), accessorFn: (record) => [record?.referenceNo, record?.challanNo, record?.lotNo].filter(value => value !== null && value !== undefined).join(' ')},
    {
      id: 'by', header: t('Done by'),
      cell: ({ row: { original: r } }) => <div className="text-xs"><p>{r.doneBy ?? '-'}</p>{r.doneByCode && r.doneBy !== r.doneByCode && <p className="font-mono text-muted-foreground">{r.doneByCode}</p>}</div>, accessorFn: (record) => [record?.doneBy, record?.doneByCode].filter(value => value !== null && value !== undefined).join(' ')},
    { accessorKey: 'notes', header: t('Notes'), cell: ({ getValue }) => <span className="text-xs text-muted-foreground">{(getValue() as string) || '-'}</span> },
  ]

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <FormField label={t('Item')} className="w-72"><ItemCombobox value={itemId} onChange={(id) => { setItemId(id); tableQuery.resetPage() }} placeholder={t('All items')} /></FormField>
        <FormField label={t('Owner')} className="w-44">
          <Select value={owner} onValueChange={(v) => { setOwner(v as typeof owner); tableQuery.resetPage() }}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">{t('All')}</SelectItem>
              <SelectItem value="OWN">{t('Own')}</SelectItem>
              <SelectItem value="CUSTOMER">Customers'</SelectItem>
            </SelectContent>
          </Select>
        </FormField>
      </div>
      <DataTable error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<Row>(params => storesApi.getItemStockLedger({ itemId: itemId || undefined, owner: owner === 'ALL' ? undefined : owner, ...params }))}
        columns={columns}
        data={data?.items ?? []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        {...tableQuery.tableProps}
      />
    </div>
  )
}
