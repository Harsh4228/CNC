import { usePermanentDelete } from '@/components/shared/PermanentDelete'
import { LotCertificate } from '@/components/stores/LotCertificate'
import { useTableQuery } from '@/hooks/useTableQuery'
import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import { useSearchParams } from 'react-router-dom'
import { ColumnDef } from '@tanstack/react-table'
import { Eye, SlidersHorizontal, Undo2 } from 'lucide-react'
import { SupplierReturnDialog, type SupplierReturnSource } from '@/components/stores/SupplierReturnDialog'
import { DataTable } from '@/components/shared/DataTable'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { MaterialCombobox } from '@/components/shared/MaterialCombobox'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { storesApi } from '@/lib/api'
import { formatDate, formatQty, isPieceUnit } from '@/lib/utils'
import { apiMessage } from '@/lib/errors'

type LotRow = {
  id: string
  lotNo: string
  materialId: string
  grId: string | null
  qtyReceived: string
  qtyAvailable: string
  unit: string
  supplierLotNo: string | null
  certificateFile?: string | null
  expiryDate: string | null
  isExpired?: boolean
  storageLocation: string | null
  status: string
  barLengthMm?: string | null
  barsReceived?: number | null
  barsAvailable?: number | null
  isRemnant?: boolean
  createdAt: string
  material: { id: string; code: string; name: string; materialType: string } | null
  grnNo: string | null
}

const LOT_STATUS_COLORS: Record<string, string> = {
  AVAILABLE: 'bg-green-100 text-green-800',
  DEPLETED: 'bg-gray-100 text-gray-600',
  QUARANTINE: 'bg-orange-100 text-orange-800',
  REJECTED: 'bg-red-100 text-red-800',
}

type AdjustForm = { qty: string; notes: string }
type StatusForm = { status: string }

/** Material lots: receipts, status and adjustments. The "Material lots" tab of Stores → Stock. */
export function MaterialLotsTab() {
  const [toSupplier, setToSupplier] = useState<SupplierReturnSource | null>(null)
  const del = usePermanentDelete('material-lots', { document: true })
  const tableQuery = useTableQuery('pages-stores-material-lots-tab')

  const qc = useQueryClient()
  const [searchParams] = useSearchParams()
  const [materialId, setMaterialId] = useState(searchParams.get('materialId') ?? '')
  const [selectedLot, setSelectedLot] = useState<LotRow | null>(null)
  const [adjustOpen, setAdjustOpen] = useState(false)
  const [statusOpen, setStatusOpen] = useState(false)

  const { data, isLoading , error: tableError0, refetch: retryTable0 } = useQuery({
    queryKey: ['material-lots', materialId, ...tableQuery.queryKey],
    queryFn: () => storesApi.getMaterialLots({ materialId: materialId || undefined, ...tableQuery.params }),
    select: (d: any) => d,
  })

  const adjustForm = useForm<AdjustForm>({ defaultValues: { qty: '', notes: '' } })
  const statusForm = useForm<StatusForm>({ defaultValues: { status: '' } })

  const adjustMutation = useMutation({
    mutationFn: (d: AdjustForm) => storesApi.adjustStock(selectedLot!.id, d),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['material-lots'] })
      qc.invalidateQueries({ queryKey: ['stock'] })
      toast({ title: 'Stock adjusted' })
      setAdjustOpen(false)
      adjustForm.reset()
    },
    onError: (e: unknown) => toast({ title: 'Error', description: apiMessage(e), variant: 'destructive' }),
  })

  const statusMutation = useMutation({
    mutationFn: (d: StatusForm) => storesApi.updateLotStatus(selectedLot!.id, d.status),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['material-lots'] })
      toast({ title: 'Lot status updated' })
      setStatusOpen(false)
    },
    onError: (e: unknown) => toast({ title: 'Error', description: apiMessage(e), variant: 'destructive' }),
  })

  const openAdjust = (lot: LotRow) => {
    setSelectedLot(lot)
    adjustForm.reset({ qty: '', notes: '' })
    setAdjustOpen(true)
  }

  const openStatus = (lot: LotRow) => {
    setSelectedLot(lot)
    statusForm.reset({ status: lot.status })
    setStatusOpen(true)
  }

  const columns: ColumnDef<LotRow>[] = [
    {
      accessorKey: 'lotNo',
      header: 'Lot No.',
      cell: ({ row: { original: r } }) => (
        <div>
          <span className="font-mono font-medium">{r.lotNo}</span>
          {r.isRemnant && <span className="ml-1.5 rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">Leftover</span>}
        </div>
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
      ), accessorFn: (record) => [record?.material?.name, record?.material?.code].filter(value => value !== null && value !== undefined).join(' ')},
    {
      id: 'grn',
      header: 'GRN',
      cell: ({ row }) => (
        <span className="font-mono text-xs">{row.original.grnNo ?? '—'}</span>
      ), accessorFn: (record) => record?.grnNo},
    {
      id: 'qty',
      header: 'Received / Available',
      cell: ({ row: { original: r } }) => (
        <div className="text-sm">
          <p className="text-muted-foreground">Rcvd: {formatQty(r.qtyReceived, r.unit)}</p>
          <p className="font-semibold text-foreground">Avail: {formatQty(r.qtyAvailable, r.unit)}</p>
          {r.barsReceived ? <p className="text-xs text-muted-foreground">{r.barsAvailable ?? 0} of {r.barsReceived} bar{r.barsReceived === 1 ? '' : 's'} × {Number(r.barLengthMm)} mm</p> : null}
        </div>
      ), accessorFn: (record) => [record?.qtyReceived, record?.unit, record?.qtyAvailable].filter(value => value !== null && value !== undefined).join(' ')},
    {
      accessorKey: 'storageLocation',
      header: 'Location',
      cell: ({ getValue }) => <span className="text-sm">{(getValue() as string) || '—'}</span>,
    },
    {
      id: 'certificate',
      header: 'Certificate',
      cell: ({ row }) => <LotCertificate kind="material" lotId={row.original.id} lotNo={row.original.lotNo} path={row.original.certificateFile} invalidate="material-lots" />,
      accessorFn: (record) => (record?.certificateFile ? 'Yes' : 'No'),
    },
    {
      id: 'supplier',
      header: 'Heat / Supplier Lot',
      cell: ({ row }) => <span className="font-mono text-xs">{row.original.supplierLotNo || '—'}</span>, accessorFn: (record) => record?.supplierLotNo},
    {
      accessorKey: 'expiryDate',
      header: 'Expiry',
      cell: ({ getValue, row }) => {
        const v = getValue() as string | null
        if (!v) return <span className="text-muted-foreground text-xs">—</span>
        const isExpired = !!row.original.isExpired // computed by the API
        return <span className={`text-xs ${isExpired ? 'text-red-600 font-medium' : ''}`}>{formatDate(v)}</span>
      }, meta: { filterType: 'date' }},
    {
      id: 'status',
      header: 'Status',
      cell: ({ row }) => (
        <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${LOT_STATUS_COLORS[row.original.status] ?? ''}`}>
          {row.original.status}
        </span>
      ), accessorFn: (record) => record?.status},
    {
      id: 'actions',
      header: '',
      cell: ({ row }) => (
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="sm" onClick={() => openAdjust(row.original)} title="Adjust qty">
            <Eye className="h-3.5 w-3.5" />
          </Button>
          <Button variant="ghost" size="sm" onClick={() => openStatus(row.original)} title="Change status">
            <SlidersHorizontal className="h-3.5 w-3.5" />
          </Button>
          {row.original.grId && Number(row.original.qtyAvailable) > 0 && (
            <Button variant="outline" size="sm" className="h-7 px-2 text-xs" title="Send back to the supplier it was bought from (purchase return)"
              onClick={() => setToSupplier({ kind: 'lot', id: row.original.id, label: `${row.original.material?.code ?? ''} · Lot ${row.original.lotNo}${row.original.grnNo ? ` · ${row.original.grnNo}` : ''}`, max: Number(row.original.qtyAvailable), unit: row.original.unit })}>
              <Undo2 className="mr-1 h-3 w-3" />Return to supplier
            </Button>
          )}
        </div>
      ),
    },
  ]

  return (
    <div>
      <div className="mb-4 flex items-end gap-4 px-1">
        <FormField label="Filter by Material" className="w-80">
          <MaterialCombobox
            value={materialId}
            onChange={(id) => { setMaterialId(id); tableQuery.resetPage() }}
            placeholder="All materials"
          />
        </FormField>
        {materialId && (
          <button
            type="button"
            onClick={() => { setMaterialId(''); tableQuery.resetPage() }}
            className="mb-0.5 text-xs text-muted-foreground hover:text-foreground underline"
          >
            Clear filter
          </button>
        )}
      </div>

      <DataTable error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<LotRow>(params => storesApi.getMaterialLots({ materialId: materialId || undefined, ...params }))}
        columns={columns}
        data={data?.items ?? []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        {...tableQuery.tableProps}
        searchable

        searchPlaceholder="Search by lot no, material..."
       {...del.tableProps} toolbar={del.button}/>
      {del.dialog}

      {/* Adjust Stock Modal */}
      <Modal
        open={adjustOpen}
        onOpenChange={setAdjustOpen}
        title="Adjust Stock"
        description={selectedLot ? `Lot: ${selectedLot.lotNo} • Available: ${formatQty(selectedLot.qtyAvailable, selectedLot.unit)}` : ''}
        footer={
          <>
            <Button variant="outline" onClick={() => setAdjustOpen(false)}>Cancel</Button>
            <Button onClick={adjustForm.handleSubmit((d) => adjustMutation.mutate(d))} disabled={adjustMutation.isPending}>
              {adjustMutation.isPending ? 'Adjusting...' : 'Adjust'}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <FormField
            label="Adjustment Qty"
            required
            hint="Positive to add stock, negative to deduct"
            error={adjustForm.formState.errors.qty?.message}
          >
            <Input
              {...adjustForm.register('qty', {
                required: 'Required',
                validate: (v) => !isPieceUnit(selectedLot?.unit) || Number.isInteger(Number(v)) || 'Must be a whole number',
              })}
              type="number"
              step={isPieceUnit(selectedLot?.unit) ? 1 : 0.001}
              placeholder="e.g. 10 or -5"
            />
          </FormField>
          <FormField label="Reason / Notes" required error={adjustForm.formState.errors.notes?.message}>
            <Textarea
              {...adjustForm.register('notes', { required: 'Required' })}
              rows={2}
              placeholder="Reason for adjustment..."
            />
          </FormField>
        </div>
      </Modal>

      {/* Status Change Modal */}
      <Modal
        open={statusOpen}
        onOpenChange={setStatusOpen}
        title="Change Lot Status"
        description={selectedLot ? `Lot: ${selectedLot.lotNo}` : ''}
        footer={
          <>
            <Button variant="outline" onClick={() => setStatusOpen(false)}>Cancel</Button>
            <Button onClick={statusForm.handleSubmit((d) => statusMutation.mutate(d))} disabled={statusMutation.isPending}>
              {statusMutation.isPending ? 'Updating...' : 'Update Status'}
            </Button>
          </>
        }
      >
        <FormField label="New Status" required>
          <Controller
            control={statusForm.control}
            name="status"
            render={({ field }) => (
              <Select value={field.value} onValueChange={field.onChange}>
                <SelectTrigger><SelectValue placeholder="Select status" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="AVAILABLE">Available</SelectItem>
                  <SelectItem value="QUARANTINE">Quarantine</SelectItem>
                  <SelectItem value="REJECTED">Rejected</SelectItem>
                  <SelectItem value="DEPLETED">Depleted</SelectItem>
                </SelectContent>
              </Select>
            )}
          />
        </FormField>
      </Modal>
      <SupplierReturnDialog source={toSupplier} onClose={() => setToSupplier(null)} />
    </div>
  )
}
