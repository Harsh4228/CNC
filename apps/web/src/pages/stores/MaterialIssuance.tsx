import { useTableQuery } from '@/hooks/useTableQuery'
import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, RotateCcw, AlertTriangle } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { MaterialCombobox } from '@/components/shared/MaterialCombobox'
import { JobCardCombobox } from '@/components/shared/JobCardCombobox'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { storesApi } from '@/lib/api'
import { formatDateTime, formatQty, isPieceUnit } from '@/lib/utils'
import { useT } from '@/lib/i18n'

type IssueRow = {
  id: string
  issueNo: string
  jobCardId: string
  materialId: string
  materialLotId: string
  qtyIssued: string
  issuedBy: string | null
  issuedAt: string
  material: { name: string; code: string; unit: string } | null
  lotNo: string | null
  jcNo: string | null
  woNo?: string | null
}

type IssueForm = {
  jobCardId: string
  materialId: string
  materialLotId: string
  qtyIssued: string
}

type ReturnForm = {
  materialId: string
  materialLotId: string
  qtyReturned: string
  jobCardId: string
  notes: string
}

type LotOption = {
  id: string
  lotNo: string
  qtyAvailable: string
  unit: string
  storageLocation: string | null
  expiryDate: string | null
  isExpired?: boolean
}

type SelectedJc = {
  id: string
  jcNo: string
  status: string
  plannedQty: string
  itemName: string | null
  itemCode: string | null
  operationName: string | null
}

const TXN_COLORS: Record<string, string> = {
  ISSUE:  'bg-red-100 text-red-800',
  RETURN: 'bg-blue-100 text-blue-800',
}

export default function MaterialIssuance() {
  const t = useT()
  const tableQuery = useTableQuery('pages-stores-material-issuance')


  const qc = useQueryClient()
  const [issueOpen, setIssueOpen] = useState(false)
  const [returnOpen, setReturnOpen] = useState(false)

  const [issueMaterialId, setIssueMaterialId] = useState('')
  const [returnMaterialId, setReturnMaterialId] = useState('')
  const [selectedIssueJc, setSelectedIssueJc] = useState<SelectedJc | null>(null)

  const { data, isLoading , error: tableError0, refetch: retryTable0 } = useQuery({
    queryKey: ['material-issues', ...tableQuery.queryKey],
    queryFn: () => storesApi.getMaterialIssues({ ...tableQuery.params }),
    select: (d: any) => d,
  })

  // Lots for selected material (FIFO — oldest first via service ordering by createdAt asc)
  const { data: issueLots, isLoading: lotsLoading } = useQuery({
    queryKey: ['lots-for-material', issueMaterialId],
    queryFn: () => storesApi.getLotsForMaterial(issueMaterialId),
    enabled: !!issueMaterialId,
    select: (d: any) => d as LotOption[],
  })

  const { data: returnLots } = useQuery({
    queryKey: ['lots-for-material', returnMaterialId],
    queryFn: () => storesApi.getLotsForMaterial(returnMaterialId),
    enabled: !!returnMaterialId,
    select: (d: any) => d as LotOption[],
  })

  const {
    register: regIssue,
    handleSubmit: handleIssue,
    control: issueCtrl,
    reset: resetIssue,
    watch: watchIssue,
    setValue: setIssueVal,
    formState: { errors: issueErrors },
  } = useForm<IssueForm>({
    defaultValues: { jobCardId: '', materialId: '', materialLotId: '', qtyIssued: '' },
  })

  const {
    register: regReturn,
    handleSubmit: handleReturn,
    control: returnCtrl,
    reset: resetReturn,
    watch: watchReturn,
    setValue: setReturnVal,
    formState: { errors: returnErrors },
  } = useForm<ReturnForm>({
    defaultValues: { materialId: '', materialLotId: '', qtyReturned: '', jobCardId: '', notes: '' },
  })

  const returnLotId = watchReturn('materialLotId')
  const returnWhole = isPieceUnit((returnLots ?? []).find((l) => l.id === returnLotId)?.unit)
  const selectedIssueLotId = watchIssue('materialLotId')
  const selectedIssueLot = (issueLots ?? []).find((l) => l.id === selectedIssueLotId)
  const issueQty = watchIssue('qtyIssued')
  const availableQty = selectedIssueLot ? Number(selectedIssueLot.qtyAvailable) : null
  const isOverIssue = availableQty !== null && Number(issueQty) > availableQty
  const issueWhole = isPieceUnit(selectedIssueLot?.unit)

  const openIssue = () => {
    setIssueMaterialId('')
    setSelectedIssueJc(null)
    resetIssue()
    setIssueOpen(true)
  }

  const openReturn = () => {
    setReturnMaterialId('')
    resetReturn()
    setReturnOpen(true)
  }

  const issueMutation = useMutation({
    mutationFn: (d: IssueForm) => storesApi.issueMaterial(d),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['material-issues'] })
      qc.invalidateQueries({ queryKey: ['stock'] })
      qc.invalidateQueries({ queryKey: ['lots-for-material', issueMaterialId] })
      qc.invalidateQueries({ queryKey: ['material-lots'] })
      toast({ title: t('Material issued successfully') })
      setIssueOpen(false)
      setIssueMaterialId('')
      setSelectedIssueJc(null)
      resetIssue()
    },
    onError: (e: any) => toast({ title: t('Error'), description: e?.response?.data?.message, variant: 'destructive' }),
  })

  const returnMutation = useMutation({
    mutationFn: (d: ReturnForm) => storesApi.returnMaterial(d),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['material-issues'] })
      qc.invalidateQueries({ queryKey: ['stock'] })
      qc.invalidateQueries({ queryKey: ['lots-for-material', returnMaterialId] })
      qc.invalidateQueries({ queryKey: ['material-lots'] })
      toast({ title: t('Material returned to stock') })
      setReturnOpen(false)
      setReturnMaterialId('')
      resetReturn()
    },
    onError: (e: any) => toast({ title: t('Error'), description: e?.response?.data?.message, variant: 'destructive' }),
  })

  const columns: ColumnDef<IssueRow>[] = [
    {
      accessorKey: 'issueNo',
      header: t('Issue No.'),
      cell: ({ getValue }) => <span className="font-mono font-medium text-sm">{getValue() as string}</span>,
    },
    {
      id: 'jobCard',
      header: t('Job Card / WO'),
      cell: ({ row }) => (
        <span className="font-mono text-sm font-medium">{row.original.jcNo ?? row.original.woNo ?? '—'}</span>
      ), accessorFn: (record) => record?.jcNo ?? record?.woNo},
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
      header: t('Lot No.'),
      cell: ({ row }) => (
        <span className="font-mono text-xs">{row.original.lotNo ?? '—'}</span>
      ), accessorFn: (record) => record?.lotNo},
    {
      id: 'qty',
      header: t('Qty Issued'),
      cell: ({ row: { original: r } }) => (
        <span className="font-semibold text-red-600">
          {formatQty(r.qtyIssued, r.material?.unit)}
        </span>
      ), accessorFn: (record) => record?.qtyIssued},
    {
      accessorKey: 'issuedAt',
      header: t('Issued At'),
      cell: ({ getValue }) => (
        <span className="text-xs text-muted-foreground">{formatDateTime(getValue() as string)}</span>
      ), meta: { filterType: 'date' }},
  ]

  const lotSelectPlaceholder = !issueMaterialId
    ? 'Select material first'
    : lotsLoading
    ? 'Loading lots...'
    : (issueLots?.length ?? 0) === 0
    ? 'No available lots for this material'
    : 'Select lot (FIFO — oldest first)...'

  return (
    <div>
      <PageHeader
        title={t('Material Issuance')}
        description={t('Issue materials from stock to job cards; track returns')}
        breadcrumbs={[{ label: t('Stores') }, { label: t('Issuance') }]}
        actions={
          <div className="flex gap-2">
            <Button variant="outline" onClick={openReturn}>
              <RotateCcw className="mr-2 h-4 w-4" />{t('Return Material')}
            </Button>
            <Button onClick={openIssue}>
              <Plus className="mr-2 h-4 w-4" />{t('Issue Material')}
            </Button>
          </div>
        }
      />

      <DataTable error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<IssueRow>(params => storesApi.getMaterialIssues({ ...params }))}
        columns={columns}
        data={data?.items ?? []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        {...tableQuery.tableProps}
      />

      {/* ── Issue Material Modal ─────────────────────────────────────────── */}
      <Modal
        open={issueOpen}
        onOpenChange={(o) => { setIssueOpen(o); if (!o) { setIssueMaterialId(''); setSelectedIssueJc(null); resetIssue() } }}
        title={t('Issue Material to Job Card')}
        description="All fields are mandatory. Material is deducted from stock immediately on submission."
        footer={
          <>
            <Button variant="outline" onClick={() => setIssueOpen(false)}>{t('Cancel')}</Button>
            <Button
              onClick={handleIssue((d) => issueMutation.mutate(d))}
              disabled={issueMutation.isPending || isOverIssue}
            >
              {issueMutation.isPending ? 'Issuing...' : 'Confirm Issue'}
            </Button>
          </>
        }
      >
        <div className="space-y-4">

          {/* Job Card — must be selected first to verify it exists */}
          <FormField label="Job Card" required error={issueErrors.jobCardId?.message}>
            <Controller
              control={issueCtrl}
              name="jobCardId"
              rules={{ required: 'Job card is required' }}
              render={({ field }) => (
                <JobCardCombobox
                  value={field.value}
                  onChange={(id, jc) => {
                    field.onChange(id)
                    setSelectedIssueJc(jc ?? null)
                  }}
                  filterStatus={['PENDING', 'IN_PROGRESS', 'ON_HOLD']}
                />
              )}
            />
          </FormField>

          {/* Show job card details for confirmation */}
          {selectedIssueJc && (
            <div className="rounded-md border bg-muted/30 px-3 py-2 text-sm space-y-0.5">
              <div className="flex items-center gap-2">
                <span className="text-muted-foreground w-20">Item:</span>
                <span className="font-medium">{selectedIssueJc.itemName ?? '—'}</span>
                <span className="font-mono text-xs text-muted-foreground">{selectedIssueJc.itemCode}</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-muted-foreground w-20">Operation:</span>
                <span>{selectedIssueJc.operationName ?? '—'}</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-muted-foreground w-20">Planned Qty:</span>
                <span>{Number(selectedIssueJc.plannedQty).toFixed(0)}</span>
                <span className={`ml-auto text-xs font-medium px-2 py-0.5 rounded-full ${
                  selectedIssueJc.status === 'IN_PROGRESS' ? 'bg-blue-100 text-blue-800' :
                  selectedIssueJc.status === 'PENDING' ? 'bg-muted text-foreground' :
                  'bg-orange-100 text-orange-800'
                }`}>{selectedIssueJc.status}</span>
              </div>
            </div>
          )}

          {/* Material */}
          <FormField label={t('Material')} required error={issueErrors.materialId?.message}>
            <Controller
              control={issueCtrl}
              name="materialId"
              rules={{ required: 'Material is required' }}
              render={({ field }) => (
                <MaterialCombobox
                  addNew
                  value={field.value}
                  onChange={(id) => {
                    field.onChange(id)
                    setIssueMaterialId(id)
                    setIssueVal('materialLotId', '')
                  }}
                />
              )}
            />
          </FormField>

          {/* Lot — loads after material selected, FIFO order */}
          <FormField label="Lot (FIFO)" required error={issueErrors.materialLotId?.message}>
            <Controller
              control={issueCtrl}
              name="materialLotId"
              rules={{ required: 'Lot selection is required' }}
              render={({ field }) => (
                <Select
                  value={field.value}
                  onValueChange={field.onChange}
                  disabled={!issueMaterialId || lotsLoading || (issueLots?.length ?? 0) === 0}
                >
                  <SelectTrigger>
                    <SelectValue placeholder={lotSelectPlaceholder} />
                  </SelectTrigger>
                  <SelectContent>
                    {(issueLots ?? []).map((l) => {
                      const expired = !!l.isExpired // computed by the API
                      return (
                        <SelectItem key={l.id} value={l.id}>
                          <div className="flex items-center gap-2">
                            <span className="font-mono">{l.lotNo}</span>
                            <span className="text-muted-foreground text-xs">
                              {formatQty(l.qtyAvailable, l.unit)} avail
                              {l.storageLocation ? ` · ${l.storageLocation}` : ''}
                              {expired ? ' · ⚠ EXPIRED' : ''}
                            </span>
                          </div>
                        </SelectItem>
                      )
                    })}
                  </SelectContent>
                </Select>
              )}
            />
          </FormField>

          {/* Selected lot info strip */}
          {selectedIssueLot && (
            <div className={`rounded-md px-3 py-2 text-sm flex items-center justify-between ${
              isOverIssue ? 'bg-red-50 border border-red-200' : 'bg-muted/40'
            }`}>
              <div>
                <span className="text-muted-foreground">Available in lot: </span>
                <span className="font-semibold">
                  {formatQty(selectedIssueLot.qtyAvailable, selectedIssueLot.unit)}
                </span>
                {selectedIssueLot.storageLocation && (
                  <span className="ml-2 text-muted-foreground">· {selectedIssueLot.storageLocation}</span>
                )}
              </div>
              {isOverIssue && (
                <span className="flex items-center gap-1 text-red-600 text-xs font-medium">
                  <AlertTriangle className="h-3.5 w-3.5" />Over available qty
                </span>
              )}
            </div>
          )}

          {/* Quantity */}
          <FormField label="Quantity to Issue" required error={issueErrors.qtyIssued?.message}>
            <Input
              {...regIssue('qtyIssued', {
                required: 'Quantity is required',
                validate: (v) => {
                  if (Number(v) <= 0) return 'Must be greater than 0'
                  if (issueWhole && !Number.isInteger(Number(v))) return 'Must be a whole number'
                  if (availableQty !== null && Number(v) > availableQty)
                    return `Cannot exceed available qty (${formatQty(availableQty, selectedIssueLot?.unit)})`
                  return true
                },
              })}
              type="number"
              step={issueWhole ? 1 : 0.001}
              min={issueWhole ? 1 : 0.001}
              max={availableQty ?? undefined}
              placeholder={issueWhole ? "0" : "0.000"}
            />
          </FormField>
        </div>
      </Modal>

      {/* ── Return Material Modal ────────────────────────────────────────── */}
      <Modal
        open={returnOpen}
        onOpenChange={(o) => { setReturnOpen(o); if (!o) { setReturnMaterialId(''); resetReturn() } }}
        title={t('Return Material to Stock')}
        description="Return unused material from a job card. Reason is mandatory."
        footer={
          <>
            <Button variant="outline" onClick={() => setReturnOpen(false)}>{t('Cancel')}</Button>
            <Button
              onClick={handleReturn((d) => returnMutation.mutate(d))}
              disabled={returnMutation.isPending}
            >
              {returnMutation.isPending ? 'Returning...' : 'Return to Stock'}
            </Button>
          </>
        }
      >
        <div className="space-y-4">

          <FormField label="Job Card (optional)" error={returnErrors.jobCardId?.message}>
            <Controller
              control={returnCtrl}
              name="jobCardId"
              render={({ field }) => (
                <JobCardCombobox
                  value={field.value}
                  onChange={(id) => field.onChange(id)}
                  placeholder="Select job card (optional)..."
                />
              )}
            />
          </FormField>

          <FormField label={t('Material')} required error={returnErrors.materialId?.message}>
            <Controller
              control={returnCtrl}
              name="materialId"
              rules={{ required: 'Material is required' }}
              render={({ field }) => (
                <MaterialCombobox
                  addNew
                  value={field.value}
                  onChange={(id) => {
                    field.onChange(id)
                    setReturnMaterialId(id)
                    setReturnVal('materialLotId', '')
                  }}
                />
              )}
            />
          </FormField>

          <FormField label="Return to Lot" required error={returnErrors.materialLotId?.message}>
            <Controller
              control={returnCtrl}
              name="materialLotId"
              rules={{ required: 'Lot is required' }}
              render={({ field }) => (
                <Select
                  value={field.value}
                  onValueChange={field.onChange}
                  disabled={!returnMaterialId || (returnLots?.length ?? 0) === 0}
                >
                  <SelectTrigger>
                    <SelectValue placeholder={!returnMaterialId ? 'Select material first' : 'Select lot to return to...'} />
                  </SelectTrigger>
                  <SelectContent>
                    {(returnLots ?? []).map((l) => (
                      <SelectItem key={l.id} value={l.id}>
                        <span className="font-mono">{l.lotNo}</span>
                        <span className="ml-2 text-muted-foreground text-xs">
                          (current: {formatQty(l.qtyAvailable, l.unit)}
                          {l.storageLocation ? ` · ${l.storageLocation}` : ''})
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          </FormField>

          <FormField label="Quantity to Return" required error={returnErrors.qtyReturned?.message}>
            <Input
              {...regReturn('qtyReturned', {
                required: 'Quantity is required',
                validate: (v) => Number(v) <= 0 ? 'Must be greater than 0' : returnWhole && !Number.isInteger(Number(v)) ? 'Must be a whole number' : true,
              })}
              type="number"
              step={returnWhole ? 1 : 0.001}
              min={returnWhole ? 1 : 0.001}
              placeholder={returnWhole ? "0" : "0.000"}
            />
          </FormField>

          <FormField label="Reason / Notes" required error={returnErrors.notes?.message}>
            <Textarea
              {...regReturn('notes', { required: 'Return reason is mandatory' })}
              rows={2}
              placeholder="e.g. Excess material after job completion, wrong material issued, job cancelled..."
            />
          </FormField>
        </div>
      </Modal>
    </div>
  )
}
