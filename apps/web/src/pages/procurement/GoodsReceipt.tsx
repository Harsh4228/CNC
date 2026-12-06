import { usePermanentDelete } from '@/components/shared/PermanentDelete'
import { useEffect, useState } from 'react'
import { useTableQuery } from '@/hooks/useTableQuery'
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { usePermissions } from '@/hooks/usePermissions'
import ItemInward from '@/pages/stores/ItemInward'
import { SupplierReturnDialog, type SupplierReturnSource } from '@/components/stores/SupplierReturnDialog'
import { ColumnDef } from '@tanstack/react-table'
import { Eye, PackageCheck, CheckCircle, XCircle, Plus, Printer, Undo2, X } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { VendorCombobox } from '@/components/shared/VendorCombobox'
import { CustomerCombobox } from '@/components/shared/CustomerCombobox'
import { PageHeader } from '@/components/shared/PageHeader'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { DataTable } from '@/components/shared/DataTable'
import { Modal } from '@/components/shared/Modal'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { procurementApi } from '@/lib/api'
import { formatDate, formatDateTime, formatQty } from '@/lib/utils'

type GrnRow = {
  id: string
  grnNo: string
  source: 'PO' | 'DIRECT'
  challanDate: string | null
  receivedDate: string
  vehicleNo: string | null
  challanNo: string | null
  notes: string | null
  createdAt: string
  vendor: { name: string; code: string } | null
  po: { poNo: string; poType: string } | null
  parts: string | null
  totalQty: string | null
}

interface Filters { from: string; to: string; vendorId: string; customerId: string; source: '' | 'PO' | 'DIRECT'; part: string }
const NO_FILTERS: Filters = { from: '', to: '', vendorId: '', customerId: '', source: '', part: '' }
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
/** Quick date ranges for the filter bar */
const RANGES: { label: string; range: () => [Date, Date] }[] = [
  { label: 'Today', range: () => [new Date(), new Date()] },
  { label: 'Last 7 days', range: () => { const t = new Date(); return [new Date(t.getFullYear(), t.getMonth(), t.getDate() - 6), t] } },
  { label: 'This month', range: () => { const t = new Date(); return [new Date(t.getFullYear(), t.getMonth(), 1), t] } },
  { label: 'Last month', range: () => { const t = new Date(); return [new Date(t.getFullYear(), t.getMonth() - 1, 1), new Date(t.getFullYear(), t.getMonth(), 0)] } },
  // Indian financial year: 1 April
  { label: 'This year', range: () => { const t = new Date(); const y = t.getMonth() >= 3 ? t.getFullYear() : t.getFullYear() - 1; return [new Date(y, 3, 1), t] } },
]

export default function GoodsReceipt() {
  const canStores = usePermissions().can('stores.view')
  const canStoresEdit = usePermissions().can('stores.edit')
  const [toSupplier, setToSupplier] = useState<SupplierReturnSource | null>(null)
  const [tabParams, setTabParams] = useSearchParams()
  const tab = tabParams.get('tab') === 'customer' ? 'customer' : 'vendor'
  const del = usePermanentDelete('goods-receipts', { document: true })
  const tableQuery = useTableQuery('pages-procurement-goods-receipt')


  const navigate = useNavigate()
  const [selectedGrn, setSelectedGrn] = useState<string | null>(null)

  // Filters: date range, vendor, customer, with / without PO, part code / name / drawing / lot
  const [f, setF] = useState<Filters>(NO_FILTERS)
  const [partText, setPartText] = useState('')
  useEffect(() => { const t = setTimeout(() => setF((x) => (x.part === partText.trim() ? x : { ...x, part: partText.trim() })), 350); return () => clearTimeout(t) }, [partText])
  const { resetPage } = tableQuery
  useEffect(() => { resetPage() }, [f, resetPage])
  const set = (patch: Partial<Filters>) => setF((x) => ({ ...x, ...patch }))
  const filterParams = Object.fromEntries(Object.entries(f).filter(([, v]) => v))
  const filtered = Object.keys(filterParams).length > 0

  const { data, isLoading , error: tableError0, refetch: retryTable0 } = useQuery({
    queryKey: ['grns', ...tableQuery.queryKey, filterParams],
    queryFn: () => procurementApi.getGRNs({ ...tableQuery.params, ...filterParams }),
    select: (d: any) => d,
  })

  const { data: grnDetail, isLoading: detailLoading } = useQuery({
    queryKey: ['grn', selectedGrn],
    queryFn: () => procurementApi.getGRN(selectedGrn!),
    enabled: !!selectedGrn,
    select: (d: any) => d,
  })

  const columns: ColumnDef<GrnRow>[] = [
    {
      accessorKey: 'grnNo',
      header: 'GRN Number',
      cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span>,
    },
    {
      id: 'vendor',
      header: 'Vendor',
      cell: ({ row }) => (
        <div>
          <p className="text-sm font-medium">{row.original.vendor?.name || '-'}</p>
          <p className="text-xs text-muted-foreground font-mono">{row.original.vendor?.code}</p>
        </div>
      ), accessorFn: (record) => [record?.vendor?.name, record?.vendor?.code].filter(value => value !== null && value !== undefined).join(' ')},
    {
      id: 'po',
      header: 'Against PO',
      cell: ({ row }) => (
        row.original.po ? (
          <div>
            <p className="text-sm font-mono">{row.original.po.poNo}</p>
            <p className="text-xs text-muted-foreground">{row.original.po.poType}</p>
          </div>
        ) : <Badge variant="outline" className="text-xs">Without PO</Badge>
      ), accessorFn: (record) => [record?.po, record?.po?.poNo, record?.po?.poType].filter(value => value !== null && value !== undefined).join(' ')},
    {
      id: 'parts',
      header: 'Parts',
      enableSorting: false,
      cell: ({ row }) => (
        <div className="max-w-[260px]">
          <p className="truncate font-mono text-xs" title={row.original.parts ?? ''}>{row.original.parts || '—'}</p>
          {row.original.totalQty != null && <p className="text-xs text-muted-foreground">Qty {formatQty(row.original.totalQty, null)}</p>}
        </div>
      ), accessorFn: (record) => record?.parts ?? ''},
    {
      id: 'challan',
      header: 'Challan / Vehicle',
      cell: ({ row }) => (
        <div className="text-xs">
          {row.original.challanNo && <p className="font-mono">DC: {row.original.challanNo}{row.original.challanDate ? ` · ${formatDate(row.original.challanDate)}` : ''}</p>}
          {row.original.vehicleNo && <p className="text-muted-foreground">Vehicle: {row.original.vehicleNo}</p>}
          {!row.original.challanNo && !row.original.vehicleNo && <span className="text-muted-foreground">—</span>}
        </div>
      ), accessorFn: (record) => [record?.challanNo, record?.challanDate, record?.vehicleNo].filter(value => value !== null && value !== undefined).join(' ')},
    {
      accessorKey: 'receivedDate',
      header: 'Received Date',
      cell: ({ getValue }) => <span className="text-sm">{formatDate(getValue() as string)}</span>, meta: { filterType: 'date' }},
    {
      accessorKey: 'createdAt',
      header: 'Entered At',
      cell: ({ getValue }) => <span className="text-xs text-muted-foreground">{formatDateTime(getValue() as string)}</span>, meta: { filterType: 'date' }},
    {
      id: 'actions',
      header: '',
      cell: ({ row }) => (
        <Button variant="outline" size="sm" onClick={() => setSelectedGrn(row.original.id)}>
          <Eye className="mr-1 h-3 w-3" />View
        </Button>
      ),
    },
  ]

  return (
    <div>
      <PageHeader
        title="Goods Receipt"
        description="Everything that comes in: from vendors (against a PO or without one) and customers' material for job work"
        breadcrumbs={[{ label: 'Purchase' }, { label: 'Goods Receipt' }]}
        // One form: pick the vendor, then its PO — or none (on the vendor's challan only)
        actions={<div className="flex gap-2">
          <Button onClick={() => navigate('/procurement/grn/new')}><Plus className="mr-2 h-4 w-4" />From vendor (PO / no PO)</Button>
          {canStores && <Button variant="outline" onClick={() => navigate('/stores/item-inward/new')}><Plus className="mr-2 h-4 w-4" />Customer material</Button>}
        </div>}
      />
      {/* One place for every receipt: vendors' goods and customers' job-work material (was Stores → Item Inward) */}
      {canStores && (
        <div className="mb-4 flex gap-1 border-b" role="tablist">
          {([['vendor', 'From vendors'], ['customer', 'Customer material (job work)']] as const).map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTabParams(k === 'vendor' ? {} : { tab: k }, { replace: true })}
              className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium ${tab === k ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground'}`}>{label}</button>
          ))}
        </div>
      )}
      {tab === 'customer' && canStores ? <ItemInward embedded /> : <>

      <div className="mb-4 space-y-3 rounded-lg border bg-card p-3">
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1"><Label htmlFor="grn-from">From</Label><Input id="grn-from" type="date" className="w-40" value={f.from} max={f.to || undefined} onChange={(e) => set({ from: e.target.value })} /></div>
          <div className="space-y-1"><Label htmlFor="grn-to">To</Label><Input id="grn-to" type="date" className="w-40" value={f.to} min={f.from || undefined} onChange={(e) => set({ to: e.target.value })} /></div>
          <div className="space-y-1"><Label htmlFor="grn-part">Part code / name / drawing / lot</Label>
            <Input id="grn-part" className="w-64" value={partText} onChange={(e) => setPartText(e.target.value)} placeholder="e.g. 7012-A, flange, LPI4521" /></div>
          <div className="w-60 space-y-1"><Label>Vendor</Label><VendorCombobox value={f.vendorId} onChange={(id) => set({ vendorId: id })} placeholder="Any vendor" /></div>
          <div className="w-60 space-y-1"><Label>Customer (of the part)</Label><CustomerCombobox value={f.customerId} onChange={(id) => set({ customerId: id })} placeholder="Any customer" /></div>
          <div className="space-y-1"><Label htmlFor="grn-source">Received</Label>
            <select id="grn-source" className="h-10 rounded-md border bg-background px-3 text-sm" value={f.source} onChange={(e) => set({ source: e.target.value as Filters['source'] })}>
              <option value="">With or without PO</option><option value="PO">Against PO</option><option value="DIRECT">Without PO</option>
            </select></div>
          {filtered && <Button variant="ghost" onClick={() => { setF(NO_FILTERS); setPartText('') }}><X className="mr-1 h-4 w-4" />Clear filters</Button>}
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-muted-foreground">Quick:</span>
          {RANGES.map((r) => {
            const [a, b] = r.range()
            const on = f.from === ymd(a) && f.to === ymd(b)
            return <button key={r.label} type="button" onClick={() => set(on ? { from: '', to: '' } : { from: ymd(a), to: ymd(b) })}
              className={`rounded-full border px-2.5 py-0.5 ${on ? 'border-primary bg-primary/10 text-primary' : 'hover:bg-muted'}`}>{r.label}</button>
          })}
          {filtered && data && <span className="ml-auto text-muted-foreground">{data.total} receipt{data.total === 1 ? '' : 's'} found</span>}
        </div>
      </div>

      <DataTable error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<GrnRow>(params => procurementApi.getGRNs({ ...params, ...filterParams }))}
        columns={columns}
        data={data?.items ?? []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        {...tableQuery.tableProps}
        searchPlaceholder="Search GRNs..."
       {...del.tableProps} toolbar={del.button}/>
      {del.dialog}

      {/* GRN Detail Modal */}
      <Modal
        open={!!selectedGrn}
        onOpenChange={(o) => { if (!o) setSelectedGrn(null) }}
        title={grnDetail ? `GRN: ${grnDetail.grnNo}` : 'GRN Detail'}
        description={grnDetail ? `${grnDetail.vendor?.name || ''} • ${formatDate(grnDetail.receivedDate)}` : ''}
        footer={selectedGrn ? (
          // The receipt note (inward challan): print, or "Save as PDF" in the print dialog to download
          <Button variant="outline" asChild>
            <a href={`/procurement/grn/${selectedGrn}/print`} target="_blank" rel="noreferrer"><Printer className="mr-2 h-4 w-4" />Print / Download PDF</a>
          </Button>
        ) : undefined}
      >
        {detailLoading ? (
          <MachineLoader label="Loading goods receipts..." size="sm" />
        ) : grnDetail ? (
          <div className="space-y-4">
            {/* Header Info */}
            <div className="grid grid-cols-2 gap-3 text-sm rounded-md bg-muted/40 p-3">
              <div>
                <p className="text-muted-foreground">Against PO</p>
                <p className="font-mono font-medium">{grnDetail.po?.poNo || 'Without PO (vendor challan)'}</p>
              </div>
              <div>
                <p className="text-muted-foreground">Vendor</p>
                <p className="font-medium">{grnDetail.vendor?.name || '—'}</p>
              </div>
              <div>
                <p className="text-muted-foreground">Challan No.</p>
                <p className="font-mono">{grnDetail.challanNo || '—'}</p>
              </div>
              <div>
                <p className="text-muted-foreground">Vehicle No.</p>
                <p className="font-mono">{grnDetail.vehicleNo || '—'}</p>
              </div>
              <div>
                <p className="text-muted-foreground">Challan Date</p>
                <p>{grnDetail.challanDate ? formatDate(grnDetail.challanDate) : '—'}</p>
              </div>
              <div>
                <p className="text-muted-foreground">Received Date</p>
                <p>{formatDate(grnDetail.receivedDate)}</p>
              </div>
              <div>
                <p className="text-muted-foreground">Entered</p>
                <p>{formatDateTime(grnDetail.createdAt)}</p>
              </div>
              {grnDetail.notes && (
                <div className="col-span-2">
                  <p className="text-muted-foreground">Notes</p>
                  <p>{grnDetail.notes}</p>
                </div>
              )}
            </div>

            {/* Items */}
            <div>
              <p className="text-sm font-medium mb-2">Received Items</p>
              <div className="space-y-2">
                {(grnDetail.items as any[]).map((item: any) => {
                  const accepted = Number(item.qtyAccepted ?? item.qtyReceived)
                  const rejected = Number(item.qtyRejected ?? 0)
                  const received = Number(item.qtyReceived)
                  const acceptPct = Number(item.acceptPct ?? 0) // computed by the API

                  return (
                    <div key={item.id} className="rounded-md border p-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-medium text-sm">
                            {item.material?.name || item.description || 'Unknown item'}
                          </p>
                          {item.material && (
                            <p className="text-xs text-muted-foreground font-mono">
                              {item.material.code} • {item.material.unit}
                            </p>
                          )}
                        </div>
                        <Badge variant={acceptPct === 100 ? 'default' : 'secondary'} className="shrink-0">
                          {acceptPct}% Accepted
                        </Badge>
                      </div>
                      <div className="mt-2 flex gap-4 text-xs">
                        <span className="text-muted-foreground">
                          Received: <span className="font-medium text-foreground">{formatQty(received, item.material?.unit)}</span>
                        </span>
                        <span className="text-green-600 flex items-center gap-0.5">
                          <CheckCircle className="h-3 w-3" />{formatQty(accepted, item.material?.unit)} accepted
                        </span>
                        {rejected > 0 && (
                          <span className="text-destructive flex items-center gap-0.5">
                            <XCircle className="h-3 w-3" />{formatQty(rejected, item.material?.unit)} rejected
                          </span>
                        )}
                      </div>
                      {item.rejectionReason && (
                        <p className="mt-1 text-xs text-destructive">Rejection: {item.rejectionReason}</p>
                      )}
                      {/* Rejected raw material back to the supplier (rejected parts go back from the Customer material / inward line) */}
                      {rejected > 0 && item.material && !item.itemId && canStoresEdit && (
                        <Button size="sm" variant="outline" className="mt-2 h-7 text-xs"
                          onClick={() => setToSupplier({ kind: 'grnReject', id: item.id, label: `${item.material?.code ?? ''} rejected on ${grnDetail.grnNo}`, max: rejected, unit: item.material?.unit })}>
                          <Undo2 className="mr-1 h-3 w-3" />Return rejected to supplier
                        </Button>
                      )}
                      {item.lotId && (
                        <p className="mt-1 text-xs text-muted-foreground flex items-center gap-1">
                          <PackageCheck className="h-3 w-3" />Stock lot created
                        </p>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          </div>
        ) : null}
      </Modal>
      </>}
      <SupplierReturnDialog source={toSupplier} onClose={() => setToSupplier(null)} />
    </div>
  )
}
