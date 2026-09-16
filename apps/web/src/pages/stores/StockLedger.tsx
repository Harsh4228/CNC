import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import { ColumnDef } from '@tanstack/react-table'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { MaterialCombobox } from '@/components/shared/MaterialCombobox'
import { FormField } from '@/components/shared/FormField'
import { storesApi } from '@/lib/api'
import { formatDateTime } from '@/lib/utils'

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

export default function StockLedger() {
  const [searchParams] = useSearchParams()
  const [page, setPage] = useState(1)
  const [materialId, setMaterialId] = useState(searchParams.get('materialId') ?? '')

  const { data, isLoading } = useQuery({
    queryKey: ['stock-ledger', page, materialId],
    queryFn: () => storesApi.getStockLedger({ page, pageSize: 30, materialId: materialId || undefined }),
    select: (d: any) => d,
  })

  const columns: ColumnDef<LedgerRow>[] = [
    {
      accessorKey: 'txnDate',
      header: 'Date / Time',
      cell: ({ getValue }) => (
        <span className="text-xs text-muted-foreground">{formatDateTime(getValue() as string)}</span>
      ),
    },
    {
      id: 'txnType',
      header: 'Type',
      cell: ({ row }) => (
        <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold ${TXN_COLORS[row.original.txnType] ?? ''}`}>
          {row.original.txnType}
        </span>
      ),
    },
    {
      id: 'material',
      header: 'Material',
      cell: ({ row: { original: r } }) => (
        <div>
          <p className="font-medium text-sm">{r.material?.name ?? '—'}</p>
          <p className="text-xs text-muted-foreground font-mono">{r.material?.code}</p>
        </div>
      ),
    },
    {
      id: 'lot',
      header: 'Lot',
      cell: ({ row }) => <span className="font-mono text-xs">{row.original.lotNo ?? '—'}</span>,
    },
    {
      id: 'qty',
      header: 'Qty',
      cell: ({ row: { original: r } }) => {
        const qty = Number(r.qty)
        const isNeg = qty < 0
        return (
          <span className={`font-semibold ${isNeg ? 'text-red-600' : 'text-green-600'}`}>
            {isNeg ? '' : '+'}{qty.toFixed(3)} {r.material?.unit ?? ''}
          </span>
        )
      },
    },
    {
      id: 'balance',
      header: 'Balance After',
      cell: ({ row }) => (
        <span className="font-mono text-sm">
          {row.original.balanceAfter ? Number(row.original.balanceAfter).toFixed(3) : '—'}
          {' '}{row.original.material?.unit ?? ''}
        </span>
      ),
    },
    {
      id: 'reference',
      header: 'Reference',
      cell: ({ row: { original: r } }) => (
        <div className="text-xs text-muted-foreground">
          {r.referenceType && <p>{r.referenceType}</p>}
          {r.referenceId && <p className="font-mono">{r.referenceId.slice(0, 8)}…</p>}
          {!r.referenceType && !r.referenceId && '—'}
        </div>
      ),
    },
    {
      accessorKey: 'notes',
      header: 'Notes',
      cell: ({ getValue }) => <span className="text-xs text-muted-foreground">{(getValue() as string) || '—'}</span>,
    },
  ]

  return (
    <div className="space-y-4">
      <PageHeader
        title="Stock Ledger"
        description="Complete transaction history for all material movements"
        breadcrumbs={[{ label: 'Stores' }, { label: 'Ledger' }]}
      />

      <div className="flex items-end gap-4 px-1">
        <FormField label="Filter by Material" className="w-80">
          <MaterialCombobox
            value={materialId}
            onChange={(id) => { setMaterialId(id); setPage(1) }}
            placeholder="All materials"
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
