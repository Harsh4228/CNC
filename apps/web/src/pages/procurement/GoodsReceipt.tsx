import { usePermanentDelete } from '@/components/shared/PermanentDelete'
import { useState } from 'react'
import { useTableQuery } from '@/hooks/useTableQuery'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { ColumnDef } from '@tanstack/react-table'
import { Eye, PackageCheck, CheckCircle, XCircle, Plus, FileText, Printer } from 'lucide-react'
import { ReceiveAgainstPoDialog } from '@/components/procurement/ReceiveAgainstPoDialog'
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
}

export default function GoodsReceipt() {
  const del = usePermanentDelete('goods-receipts', { document: true })
  const tableQuery = useTableQuery('pages-procurement-goods-receipt')


  const navigate = useNavigate()
  // Receive against PO: pick the PO, its receive form opens
  const [pickPo, setPickPo] = useState(false)
  const [selectedGrn, setSelectedGrn] = useState<string | null>(null)

  const { data, isLoading , error: tableError0, refetch: retryTable0 } = useQuery({
    queryKey: ['grns', ...tableQuery.queryKey],
    queryFn: () => procurementApi.getGRNs({ ...tableQuery.params }),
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
        description="Goods from vendors: against a purchase order, or on the vendor's challan without one"
        breadcrumbs={[{ label: 'Purchase' }, { label: 'Goods Receipt' }]}
        actions={<div className="flex flex-wrap gap-2">
          <Button onClick={() => setPickPo(true)}><FileText className="mr-2 h-4 w-4" />Receive against PO</Button>
          <Button variant="outline" onClick={() => navigate('/procurement/grn/new')}><Plus className="mr-2 h-4 w-4" />Receive Without PO</Button>
        </div>}
      />
      {pickPo && <ReceiveAgainstPoDialog onClose={() => setPickPo(false)} />}

      <DataTable error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<GrnRow>(params => procurementApi.getGRNs({ ...params }))}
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
    </div>
  )
}
