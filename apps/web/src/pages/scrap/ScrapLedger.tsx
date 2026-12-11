import { useTableQuery } from '@/hooks/useTableQuery'
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { FormField } from '@/components/shared/FormField'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { scrapApi } from '@/lib/api'
import { formatDateTime } from '@/lib/utils'
import { kg, SOURCE_LABEL, TXN_COLOR } from './scrapUi'

type Row = {
  id: string; createdAt: string; txnType: 'PRODUCED' | 'SOLD' | 'ADJUSTMENT'; source: 'MACHINING' | 'REJECTION' | 'OFFCUT' | null
  qtyKg: string; balanceAfter: string; pieces: string | null; notes: string | null
  scrapTypeName: string; woNo: string | null; soNo: string | null; saleNo: string | null; itemCode: string | null; doneBy: string | null
}

/** Every movement of scrap: made, sold or corrected — with the balance after it and who did it. */
export default function ScrapLedger() {
  const tableQuery = useTableQuery('pages-scrap-scrap-ledger')


  const [scrapTypeId, setScrapTypeId] = useState('ALL')
  const [txnType, setTxnType] = useState('ALL')

  const { data: types } = useQuery<{ id: string; name: string }[]>({ queryKey: ['scrap-types'], queryFn: scrapApi.getTypes })
  const { data, isLoading , error: tableError0, refetch: retryTable0 } = useQuery({
    queryKey: ['scrap-ledger', scrapTypeId, txnType, ...tableQuery.queryKey],
    queryFn: () => scrapApi.getLedger({ scrapTypeId: scrapTypeId === 'ALL' ? undefined : scrapTypeId, txnType: txnType === 'ALL' ? undefined : txnType, ...tableQuery.params }),
  })

  const columns: ColumnDef<Row>[] = [
    { accessorKey: 'createdAt', header: 'When', cell: ({ getValue }) => <span className="whitespace-nowrap text-xs">{formatDateTime(getValue() as string)}</span> , meta: { filterType: 'date' }},
    {
      accessorKey: 'txnType', header: 'Type',
      cell: ({ row: { original: r } }) => (
        <div><span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${TXN_COLOR[r.txnType]}`}>{r.txnType === 'PRODUCED' ? 'Produced' : r.txnType === 'SOLD' ? 'Sold' : 'Adjusted'}</span>
          {r.source && <p className="mt-0.5 text-xs text-muted-foreground">{SOURCE_LABEL[r.source]}</p>}</div>
      ), meta: { filterType: 'select' }},
    { accessorKey: 'scrapTypeName', header: 'Scrap type' , meta: { filterType: 'select' }},
    {
      accessorKey: 'qtyKg', header: 'Qty',
      cell: ({ getValue }) => { const q = Number(getValue()); return <span className={`font-semibold ${q < 0 ? 'text-red-600' : 'text-green-600'}`}>{q < 0 ? '' : '+'}{kg(q)}</span> }, meta: { filterType: 'number' }},
    { accessorKey: 'balanceAfter', header: 'Balance after', cell: ({ getValue }) => <span className="font-mono text-sm">{kg(getValue() as string)}</span> , meta: { filterType: 'number' }},
    {
      id: 'ref', header: 'Reference',
      cell: ({ row: { original: r } }) => (
        <div className="font-mono text-xs">
          {r.saleNo && <p>{r.saleNo}</p>}{r.woNo && <p>{r.woNo}</p>}{r.soNo && <p className="text-muted-foreground">{r.soNo}</p>}
          {!r.saleNo && !r.woNo && !r.soNo && '-'}
        </div>
      ), accessorFn: (record) => [record?.saleNo, record?.woNo, record?.soNo].filter(value => value !== null && value !== undefined).join(' ')},
    { accessorKey: 'doneBy', header: 'By', cell: ({ getValue }) => <span className="text-xs">{(getValue() as string) || 'System'}</span> },
    { accessorKey: 'notes', header: 'Notes', cell: ({ getValue }) => <span className="text-xs text-muted-foreground">{(getValue() as string) || '-'}</span> },
  ]

  return (
    <div className="space-y-4">
      <PageHeader title="Scrap Ledger" description="Every movement of scrap, with who did it" breadcrumbs={[{ label: 'Scrap' }, { label: 'Ledger' }]} />
      <div className="flex flex-wrap gap-3">
        <FormField label="Scrap type" className="w-56">
          <Select value={scrapTypeId} onValueChange={(v) => { setScrapTypeId(v); tableQuery.resetPage() }}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="ALL">All types</SelectItem>{(types ?? []).map((t) => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}</SelectContent>
          </Select>
        </FormField>
        <FormField label="Movement" className="w-44">
          <Select value={txnType} onValueChange={(v) => { setTxnType(v); tableQuery.resetPage() }}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">All</SelectItem><SelectItem value="PRODUCED">Produced</SelectItem>
              <SelectItem value="SOLD">Sold</SelectItem><SelectItem value="ADJUSTMENT">Adjusted</SelectItem>
            </SelectContent>
          </Select>
        </FormField>
      </div>
      <DataTable error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<Row>(params => scrapApi.getLedger({ scrapTypeId: scrapTypeId === 'ALL' ? undefined : scrapTypeId, txnType: txnType === 'ALL' ? undefined : txnType, ...params }))}
        columns={columns}
        data={data?.items ?? []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        {...tableQuery.tableProps}
      />
    </div>
  )
}
