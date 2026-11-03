import { useTableQuery } from '@/hooks/useTableQuery'
import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Edit, MoreHorizontal, AlertTriangle, PackageOpen } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { KPICard } from '@/components/shared/KPICard'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { toast } from '@/components/ui/use-toast'
import { masterApi } from '@/lib/api'
import { cn, formatCurrency } from '@/lib/utils'
import { usePermissions } from '@/hooks/usePermissions'
import type { CuttingInsert, InsertShape } from '@/types'

// ── Shape option labels ───────────────────────────────────────────────────────
const SHAPE_LABELS: Record<InsertShape, string> = {
  C: 'C – Rhombic 80°',
  D: 'D – Rhombic 55°',
  R: 'R – Round',
  S: 'S – Square',
  T: 'T – Triangle',
  V: 'V – Rhombic 35°',
  W: 'W – Trigon',
  K: 'K – 55° Parallelogram',
  B: 'B – Special',
}

// ── Zod schemas ───────────────────────────────────────────────────────────────
const insertFormSchema = z.object({
  code: z.string().trim().min(1, 'Required').max(100),
  name: z.string().trim().min(1, 'Required').max(255),
  shape: z.enum(['C', 'D', 'R', 'S', 'T', 'V', 'W', 'K', 'B'] as const).nullable().optional(),
  grade: z.string().trim().max(100).optional().nullable(),
  coating: z.string().trim().max(100).optional().nullable(),
  material: z.string().trim().max(100).optional().nullable(),
  inscribedCircleMm: z.preprocess(
    v => (v === '' || v === undefined || v === null ? null : v),
    z.coerce.number().positive().nullable().optional().transform(v => (v == null ? null : String(v))),
  ),
  thicknessMm: z.preprocess(
    v => (v === '' || v === undefined || v === null ? null : v),
    z.coerce.number().positive().nullable().optional().transform(v => (v == null ? null : String(v))),
  ),
  cornerRadiusMm: z.preprocess(
    v => (v === '' || v === undefined || v === null ? null : v),
    z.coerce.number().positive().nullable().optional().transform(v => (v == null ? null : String(v))),
  ),
  cuttingEdges: z.preprocess(v => (v === '' ? 4 : v), z.coerce.number().int().min(1).max(16).default(4)),
  piecesPerEdge: z.preprocess(
    v => (v === '' || v === undefined || v === null ? null : v),
    z.coerce.number().int().positive().nullable().optional(),
  ),
  pricePerInsert: z.preprocess(
    v => (v === '' || v === undefined || v === null ? '0' : v),
    z.coerce.number().min(0).default(0).transform(v => String(v)),
  ),
  minStockQty: z.preprocess(v => (v === '' ? 5 : v), z.coerce.number().int().min(0).default(5)),
  vendorId: z.string().uuid().nullable().optional(),
  notes: z.string().trim().max(5000).optional().nullable(),
  isActive: z.boolean().default(true),
})

const adjustStockSchema = z.object({
  delta: z.coerce.number().int().refine(v => v !== 0, 'Must be non-zero'),
  reason: z.string().trim().min(1, 'Required'),
})

type InsertFormData = z.infer<typeof insertFormSchema>
type AdjustStockData = z.infer<typeof adjustStockSchema>

// ── Component ─────────────────────────────────────────────────────────────────
export default function CuttingInserts() {
  const tableQuery = useTableQuery('pages-master-cutting-inserts')


  const qc = useQueryClient()
  const { can } = usePermissions()
  const canEdit = can('master.edit')
  const canAdjustStock = can('stores.edit')

  const [tab, setTab] = useState<'all' | 'low-stock'>('all')

  const [formOpen, setFormOpen] = useState(false)
  const [editInsert, setEditInsert] = useState<CuttingInsert | null>(null)
  const [adjustInsert, setAdjustInsert] = useState<CuttingInsert | null>(null)

  // ── Queries ────────────────────────────────────────────────────────────────
  const { data, isLoading , error: tableError0, refetch: retryTable0 } = useQuery({
    queryKey: ['cutting-inserts', tab, ...tableQuery.queryKey],
    queryFn: () => masterApi.getCuttingInserts({ lowStock: tab === 'low-stock', ...tableQuery.params }),
  })

  const { data: vendorData } = useQuery({
    queryKey: ['vendors-picker'],
    queryFn: () => masterApi.getVendors({ pageSize: 200, isActive: true }),
  })

  const inserts: CuttingInsert[] = data?.items ?? []
  const lowStockCount = inserts.filter(i => i.currentStock <= i.minStockQty).length

  // ── Insert form ────────────────────────────────────────────────────────────
  const form = useForm<InsertFormData>({
    resolver: zodResolver(insertFormSchema),
    defaultValues: { cuttingEdges: 4, minStockQty: 5, isActive: true },
  })

  const openNew = () => {
    setEditInsert(null)
    form.reset({ cuttingEdges: 4, minStockQty: 5, isActive: true })
    setFormOpen(true)
  }

  const openEdit = (row: CuttingInsert) => {
    setEditInsert(row)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    form.reset({
      code: row.code,
      name: row.name,
      shape: row.shape ?? null,
      grade: row.grade ?? null,
      coating: row.coating ?? null,
      material: row.material ?? null,
      inscribedCircleMm: row.inscribedCircleMm != null ? (Number(row.inscribedCircleMm) as any) : null,
      thicknessMm: row.thicknessMm != null ? (Number(row.thicknessMm) as any) : null,
      cornerRadiusMm: row.cornerRadiusMm != null ? (Number(row.cornerRadiusMm) as any) : null,
      cuttingEdges: row.cuttingEdges,
      piecesPerEdge: row.piecesPerEdge ?? null,
      pricePerInsert: String(Number(row.pricePerInsert)) as any,
      minStockQty: row.minStockQty,
      vendorId: row.vendorId ?? null,
      notes: row.notes ?? null,
      isActive: row.isActive,
    })
    setFormOpen(true)
  }

  const saveMutation = useMutation({
    mutationFn: (data: InsertFormData) =>
      editInsert
        ? masterApi.updateCuttingInsert(editInsert.id, data)
        : masterApi.createCuttingInsert(data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['cutting-inserts'] })
      toast({ title: editInsert ? 'Insert updated' : 'Insert created' })
      setFormOpen(false)
    },
    onError: (err: any) =>
      toast({ title: 'Error', description: err?.response?.data?.message ?? String(err), variant: 'destructive' }),
  })

  // ── Adjust stock form ──────────────────────────────────────────────────────
  const adjustForm = useForm<AdjustStockData>({ resolver: zodResolver(adjustStockSchema) })

  const adjustMutation = useMutation({
    mutationFn: ({ id, delta, reason }: { id: string; delta: number; reason: string }) =>
      masterApi.adjustInsertStock(id, delta, reason),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['cutting-inserts'] })
      toast({ title: 'Stock adjusted' })
      setAdjustInsert(null)
      adjustForm.reset()
    },
    onError: (err: any) =>
      toast({ title: 'Error', description: err?.response?.data?.message ?? String(err), variant: 'destructive' }),
  })

  // ── Table columns ──────────────────────────────────────────────────────────
  const columns: ColumnDef<CuttingInsert>[] = [
    {
      accessorKey: 'code',
      header: 'Code',
      cell: ({ getValue }) => <span className="font-mono text-sm">{getValue() as string}</span>,
    },
    { accessorKey: 'name', header: 'Name' },
    {
      accessorKey: 'shape',
      header: 'Shape',
      cell: ({ getValue }) => {
        const s = getValue() as InsertShape | null
        return s ? <span className="font-mono font-semibold">{s}</span> : <span className="text-muted-foreground">—</span>
      },
    },
    {
      id: 'grade',
      header: 'Grade / Coating',
      cell: ({ row }) => {
        const { grade, coating } = row.original
        if (!grade && !coating) return <span className="text-muted-foreground">—</span>
        return (
          <div className="text-sm">
            {grade && <div className="font-medium">{grade}</div>}
            {coating && <div className="text-muted-foreground text-xs">{coating}</div>}
          </div>
        )
      },
    },
    {
      accessorKey: 'cuttingEdges',
      header: 'Edges',
      cell: ({ getValue }) => <span className="text-center">{getValue() as number}</span>, meta: { filterType: 'number' }},
    {
      accessorKey: 'piecesPerEdge',
      header: 'Life / Edge',
      cell: ({ getValue }) => {
        const v = getValue() as number | null
        return v ? <span>{v} pcs</span> : <span className="text-muted-foreground">—</span>
      }, meta: { filterType: 'number' }},
    {
      id: 'stock',
      header: 'Stock',
      cell: ({ row }) => {
        const { currentStock, minStockQty } = row.original
        const isLow = currentStock <= minStockQty
        return (
          <div className="flex items-center gap-1.5">
            <span className={cn('font-medium', isLow ? 'text-red-600' : '')}>{currentStock}</span>
            {isLow && (
              <Badge variant="destructive" className="text-xs px-1.5 py-0">
                <AlertTriangle className="h-3 w-3 mr-1" />Low
              </Badge>
            )}
          </div>
        )
      },
    },
    {
      accessorKey: 'pricePerInsert',
      header: 'Price / Insert',
      cell: ({ row }) => {
        const price = Number(row.original.pricePerInsert)
        const edges = row.original.cuttingEdges || 1
        const ppe = row.original.piecesPerEdge
        const pricePerEdge = price / edges
        return (
          <div className="text-sm">
            <div>{formatCurrency(price)}</div>
            {ppe && <div className="text-xs text-muted-foreground">{formatCurrency(pricePerEdge / ppe)} / pc</div>}
          </div>
        )
      }, meta: { filterType: 'number' }},
    {
      id: 'actions',
      header: 'Actions',
      cell: ({ row }) => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon"><MoreHorizontal className="h-4 w-4" /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {canEdit && (
              <DropdownMenuItem onClick={() => openEdit(row.original)}>
                <Edit className="mr-2 h-4 w-4" />Edit
              </DropdownMenuItem>
            )}
            {canAdjustStock && (
              <DropdownMenuItem onClick={() => { setAdjustInsert(row.original); adjustForm.reset() }}>
                <PackageOpen className="mr-2 h-4 w-4" />Adjust Stock
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
  ]

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <div className="space-y-6">
      <PageHeader
        title="Cutting Inserts"
        description="Manage indexable cutting insert catalog and inventory"
        breadcrumbs={[{ label: 'Master Data' }, { label: 'Cutting Inserts' }]}
        actions={
          canEdit
            ? <Button onClick={openNew}><Plus className="mr-2 h-4 w-4" />New Insert</Button>
            : undefined
        }
      />

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
        <KPICard title="Total Inserts" value={data?.total ?? 0} icon={PackageOpen} color="blue" />
        <KPICard title="Low Stock Alerts" value={lowStockCount} icon={AlertTriangle} color="red" />
      </div>

      <Tabs value={tab} onValueChange={(v) => { setTab(v as 'all' | 'low-stock'); tableQuery.resetPage() }}>
        <TabsList>
          <TabsTrigger value="all">All Inserts</TabsTrigger>
          <TabsTrigger value="low-stock">
            Low Stock
            {lowStockCount > 0 && (
              <Badge variant="destructive" className="ml-1.5 text-xs px-1.5 py-0">{lowStockCount}</Badge>
            )}
          </TabsTrigger>
        </TabsList>
      </Tabs>

      <DataTable error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<CuttingInsert>(params => masterApi.getCuttingInserts({ lowStock: tab === 'low-stock', ...params }))}
        columns={columns}
        data={inserts}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        {...tableQuery.tableProps}
        searchable

        searchPlaceholder="Search by code or name…"
      />

      {/* ── Insert Form Modal ─────────────────────────────────────────────── */}
      <Modal
        open={formOpen}
        onOpenChange={(o) => !o && setFormOpen(false)}
        title={editInsert ? `Edit: ${editInsert.code}` : 'New Cutting Insert'}
        size="xl"
        footer={
          <>
            <Button variant="outline" onClick={() => setFormOpen(false)}>Cancel</Button>
            <Button
              onClick={form.handleSubmit((d) => saveMutation.mutate(d))}
              disabled={saveMutation.isPending}
            >
              {saveMutation.isPending ? 'Saving…' : editInsert ? 'Save Changes' : 'Create Insert'}
            </Button>
          </>
        }
      >
        <form className="grid grid-cols-2 gap-4 p-1">
          {/* Row 1: Code + Name */}
          <FormField label="ISO Code" required error={form.formState.errors.code?.message}>
            <Input {...form.register('code')} placeholder="e.g. CNMG120408-MF" className="font-mono" />
          </FormField>
          <FormField label="Name / Description" required error={form.formState.errors.name?.message}>
            <Input {...form.register('name')} placeholder="Friendly name" />
          </FormField>

          {/* Row 2: Shape + Grade */}
          <FormField label="Shape" error={form.formState.errors.shape?.message}>
            <Select
              value={form.watch('shape') ?? ''}
              onValueChange={(v) => form.setValue('shape', v === '' ? null : (v as InsertShape))}
            >
              <SelectTrigger><SelectValue placeholder="Select shape…" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="">— None —</SelectItem>
                {(Object.keys(SHAPE_LABELS) as InsertShape[]).map((s) => (
                  <SelectItem key={s} value={s}>{SHAPE_LABELS[s]}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
          <FormField label="Grade" error={form.formState.errors.grade?.message}>
            <Input {...form.register('grade')} placeholder="e.g. P25, K20, M10" />
          </FormField>

          {/* Row 3: Coating + Material */}
          <FormField label="Coating" error={form.formState.errors.coating?.message}>
            <Input {...form.register('coating')} placeholder="e.g. TiAlN, CVD, PVD" />
          </FormField>
          <FormField label="Compatible Material" error={form.formState.errors.material?.message}>
            <Input {...form.register('material')} placeholder="e.g. Steel, Cast Iron, Aluminium" />
          </FormField>

          {/* Row 4: IC + Thickness + Corner R */}
          <FormField label="Inscribed Circle (mm)" error={form.formState.errors.inscribedCircleMm?.message}>
            <Input {...form.register('inscribedCircleMm')} type="number" step="0.01" min="0" placeholder="e.g. 12.7" />
          </FormField>
          <FormField label="Thickness (mm)" error={form.formState.errors.thicknessMm?.message}>
            <Input {...form.register('thicknessMm')} type="number" step="0.01" min="0" placeholder="e.g. 4.76" />
          </FormField>

          {/* Row 5: Corner Radius + Cutting Edges */}
          <FormField label="Corner Radius (mm)" error={form.formState.errors.cornerRadiusMm?.message}>
            <Input {...form.register('cornerRadiusMm')} type="number" step="0.01" min="0" placeholder="e.g. 0.8" />
          </FormField>
          <FormField label="Cutting Edges" error={form.formState.errors.cuttingEdges?.message}>
            <Input {...form.register('cuttingEdges')} type="number" min="1" max="16" step="1" placeholder="4" />
          </FormField>

          {/* Row 6: Life per edge + Price */}
          <FormField label="Pieces per Edge (life)" error={form.formState.errors.piecesPerEdge?.message}>
            <Input {...form.register('piecesPerEdge')} type="number" min="1" step="1" placeholder="Expected life per cutting edge" />
          </FormField>
          <FormField label="Price per Insert (₹)" error={form.formState.errors.pricePerInsert?.message}>
            <Input {...form.register('pricePerInsert')} type="number" min="0" step="0.01" placeholder="0.00" />
          </FormField>

          {/* Row 7: Min Stock + Vendor */}
          <FormField label="Min Stock Qty" error={form.formState.errors.minStockQty?.message}>
            <Input {...form.register('minStockQty')} type="number" min="0" step="1" placeholder="5" />
          </FormField>
          <FormField label="Vendor" error={form.formState.errors.vendorId?.message}>
            <Select
              value={form.watch('vendorId') ?? ''}
              onValueChange={(v) => form.setValue('vendorId', v === '' ? null : v)}
            >
              <SelectTrigger><SelectValue placeholder="Select vendor…" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="">— None —</SelectItem>
                {vendorData?.items?.map((v: { id: string; name: string }) => (
                  <SelectItem key={v.id} value={v.id}>{v.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>

          {/* Notes full width */}
          <div className="col-span-2">
            <FormField label="Notes" error={form.formState.errors.notes?.message}>
              <Textarea {...form.register('notes')} rows={3} placeholder="Additional notes…" />
            </FormField>
          </div>
        </form>
      </Modal>

      {/* ── Adjust Stock Modal ────────────────────────────────────────────── */}
      <Modal
        open={!!adjustInsert}
        onOpenChange={(o) => !o && setAdjustInsert(null)}
        title={`Adjust Stock: ${adjustInsert?.code ?? ''}`}
        size="sm"
        footer={
          <>
            <Button variant="outline" onClick={() => setAdjustInsert(null)}>Cancel</Button>
            <Button
              onClick={adjustForm.handleSubmit((d) =>
                adjustInsert && adjustMutation.mutate({ id: adjustInsert.id, delta: d.delta, reason: d.reason }),
              )}
              disabled={adjustMutation.isPending}
            >
              {adjustMutation.isPending ? 'Saving…' : 'Adjust'}
            </Button>
          </>
        }
      >
        <form className="space-y-4">
          {adjustInsert && (
            <div className="rounded bg-muted p-3 text-sm">
              <span className="text-muted-foreground">Current stock: </span>
              <strong>{adjustInsert.currentStock}</strong>
              <span className="ml-3 text-muted-foreground">Min: </span>
              <strong>{adjustInsert.minStockQty}</strong>
            </div>
          )}
          <FormField
            label="Delta (positive = add, negative = issue)"
            required
            error={adjustForm.formState.errors.delta?.message}
          >
            <Input
              {...adjustForm.register('delta')}
              type="number"
              step="1"
              placeholder="e.g. 50 or -10"
            />
          </FormField>
          <FormField label="Reason" required error={adjustForm.formState.errors.reason?.message}>
            <Input {...adjustForm.register('reason')} placeholder="e.g. Purchase receipt, Issued to machine" />
          </FormField>
        </form>
      </Modal>
    </div>
  )
}
