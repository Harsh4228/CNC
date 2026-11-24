import { useTableQuery } from '@/hooks/useTableQuery'
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import { ColumnDef } from '@tanstack/react-table'
import { DataTable } from '@/components/shared/DataTable'
import { MaterialCombobox } from '@/components/shared/MaterialCombobox'
import { FormField } from '@/components/shared/FormField'
import { storesApi } from '@/lib/api'
import { formatDateTime, formatQty } from '@/lib/utils'
import { useT } from '@/lib/i18n'

type LedgerRow = {
  id: string
  materialId: string
  lotId: string | null
  txnType: string
  qty: string
  referenceId: string | null
  referenceType: string | null
  txnDate: string
  balanceAfter: string | null
  notes: string | null
  material: { name: string; code: string; unit: string } | null
  lotNo: string | null
}

const TXN_COLORS: Record<string, string> = {
  RECEIPT:    'bg-green-100 text-green-800',
  ISSUE:      'bg-red-100 text-red-800',
  RETURN:     'bg-blue-100 text-blue-800',
  ADJUSTMENT: 'bg-yellow-100 text-yellow-800',
  SCRAP:      'bg-gray-100 text-gray-600',
}

/** Every movement of materials. The "Materials" tab of Stores → Ledger. */
export function MaterialLedger() {
  const t = useT()
  const tableQuery = useTableQuery('pages-stores-material-ledger')

  const [searchParams] = useSearchParams()
  const [materialId, setMaterialId] = useState(searchParams.get('materialId') ?? '')

  const { data, isLoading , error: tableError0, refetch: retryTable0 } = useQuery({
    queryKey: ['stock-ledger', materialId, ...tableQuery.queryKey],
    queryFn: () => storesApi.getStockLedger({ materialId: materialId || undefined, ...tableQuery.params }),
    select: (d: any) => d,
  })

  const columns: ColumnDef<LedgerRow>[] = [
    {
      accessorKey: 'txnDate',
      header: t('Date / Time'),
      cell: ({ getValue }) => (
        <span className="text-xs text-muted-foreground">{formatDateTime(getValue() as string)}</span>
      ), meta: { filterType: 'date' }},
    {
      id: 'txnType',
      header: t('Type'),
      cell: ({ row }) => (
        <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold ${TXN_COLORS[row.original.txnType] ?? ''}`}>
          {row.original.txnType}
        </span>
      ), accessorFn: (record) => record?.txnType},
    {
      id: 'material',
      header: t('Material'),
      cell: ({ row: { original: r } }) => (
        <div>
          <p className="font-medium text-sm">{r.material?.name ?? '—'}</p>
          <p className="text-xs text-muted-foreground font-mono">{r.material?.code}</p>
        </div>
      ), accessorFn: (record) => [record?.material?.name, record?.material?.code].filter(value => value !== null && value !== undefined).join(' ')},
    {
      id: 'lot',
      header: t('Lot'),
      cell: ({ row }) => <span className="font-mono text-xs">{row.original.lotNo ?? '—'}</span>, accessorFn: (record) => record?.lotNo},
    {
      id: 'qty',
      header: t('Qty'),
      cell: ({ row: { original: r } }) => {
        const qty = Number(r.qty)
        const isNeg = qty < 0
        return (
          <span className={`font-semibold ${isNeg ? 'text-red-600' : 'text-green-600'}`}>
            {isNeg ? '' : '+'}{formatQty(qty, r.material?.unit)}
          </span>
        )
      }, accessorFn: (record) => record?.qty},
    {
      id: 'balance',
      header: t('Balance After'),
      cell: ({ row }) => (
        <span className="font-mono text-sm">
          {row.original.balanceAfter ? formatQty(row.original.balanceAfter, row.original.material?.unit) : '—'}
        </span>
      ), accessorFn: (record) => record?.balanceAfter},
    {
      id: 'reference',
      header: t('Reference'),
      cell: ({ row: { original: r } }) => (
        <div className="text-xs text-muted-foreground">
          {r.referenceType && <p>{r.referenceType}</p>}
          {r.referenceId && <p className="font-mono">{r.referenceId.slice(0, 8)}…</p>}
          {!r.referenceType && !r.referenceId && '—'}
        </div>
      ), accessorFn: (record) => [record?.referenceType, record?.referenceId].filter(value => value !== null && value !== undefined).join(' ')},
    {
      accessorKey: 'notes',
      header: t('Notes'),
      cell: ({ getValue }) => <span className="text-xs text-muted-foreground">{(getValue() as string) || '—'}</span>,
    },
  ]

  return (
    <div className="space-y-4">
      <div className="flex items-end gap-4 px-1">
        <FormField label={t('Filter by Material')} className="w-80">
          <MaterialCombobox
            value={materialId}
            onChange={(id) => { setMaterialId(id); tableQuery.resetPage() }}
            placeholder={t('All materials')}
          />
        </FormField>
        {materialId && (
          <button
            type="button"
            onClick={() => setMaterialId('')}
            className="mb-0.5 text-xs text-muted-foreground hover:text-foreground underline"
          >
            Clear filter
          </button>
        )}
      </div>

      <DataTable error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<LedgerRow>(params => storesApi.getStockLedger({ materialId: materialId || undefined, ...params }))}
        columns={columns}
        data={data?.items ?? []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        {...tableQuery.tableProps}
      />
    </div>
  )
}
