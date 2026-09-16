import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Eye, Play, AlertTriangle, MoreHorizontal, Factory, Clipboard, Clock } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { KPICard } from '@/components/shared/KPICard'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { ItemCombobox } from '@/components/shared/ItemCombobox'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { toast } from '@/components/ui/use-toast'
import { productionApi, salesApi } from '@/lib/api'
import { formatDate, isOverdue, daysUntil } from '@/lib/utils'
import { cn } from '@/lib/utils'

interface WORow {
  id: string
  woNo: string
  qty: string
  qtyCompleted: string
  qtyRejected: string
  dueDate: string | null
  priority: string
  status: string
  item?: { name: string; code: string } | null
  customer?: { name: string } | null
}

const schema = z.object({
  itemId: z.string().min(1, 'Item is required'),
  soId: z.string().optional(),
  qty: z.coerce.number().min(1, 'Quantity must be at least 1'),
  startDate: z.string().min(1, 'Start date is required'),
  dueDate: z.string().min(1, 'Due date is required'),
  priority: z.enum(['LOW', 'NORMAL', 'HIGH', 'URGENT']).default('NORMAL'),
  notes: z.string().optional(),
})

type FormData = z.infer<typeof schema>

export default function WorkOrders() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [modalOpen, setModalOpen] = useState(false)

  const { data, isLoading } = useQuery({
    queryKey: ['work-orders', page, search],
    queryFn: () => productionApi.getWorkOrders({ page, limit: 20, search }),
  })

  const { register, handleSubmit, reset, control, setValue, formState: { errors } } = useForm<FormData>({
    resolver: zodResolver(schema),
    defaultValues: { priority: 'NORMAL' },
  })

  const { data: openSOs } = useQuery({
    queryKey: ['sales-orders-open'],
    queryFn: () => salesApi.getOrders({ pageSize: 100, status: 'OPEN' }),
    enabled: modalOpen,
    staleTime: 30_000,
  })

  const createMutation = useMutation({
    mutationFn: productionApi.createWorkOrder,
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['work-orders'] }); toast({ title: 'Work Order created' }); setModalOpen(false); reset() },
    onError: (error: any) => toast({ title: 'Error', description: error?.response?.data?.message, variant: 'destructive' }),
  })

  const releaseMutation = useMutation({
    mutationFn: (id: string) => productionApi.releaseWorkOrder(id),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['work-orders'] }); toast({ title: 'Work Order released' }) },
  })

  const allWOs: WORow[] = data?.items || []
  const openWOs = allWOs.filter(wo => ['PLANNED', 'RELEASED', 'IN_PROGRESS'].includes(wo.status)).length
  const inProgressWOs = allWOs.filter(wo => wo.status === 'IN_PROGRESS').length
  const dueThisWeek = allWOs.filter(wo => {
    const days = daysUntil(wo.dueDate)
    return days !== null && days >= 0 && days <= 7
  }).length
  const overdueWOs = allWOs.filter(wo => isOverdue(wo.dueDate) && wo.status !== 'COMPLETED').length

  const columns: ColumnDef<WORow>[] = [
    { accessorKey: 'woNo', header: 'WO#', cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span> },
    { id: 'item', header: 'Item', cell: ({ row }) => (
      <div>
        <div className="font-medium text-sm">{row.original.item?.name || '-'}</div>
        <div className="text-xs text-muted-foreground">{row.original.item?.code}</div>
      </div>
    )},
    { id: 'customer', header: 'Customer', cell: ({ row }) => row.original.customer?.name || '-' },
    {
      id: 'progress', header: 'Qty / Progress',
      cell: ({ row }) => {
        const wo = row.original
        const qty = Number(wo.qty ?? 0)
        const completed = Number(wo.qtyCompleted ?? 0)
        const pct = qty > 0 ? Math.round((completed / qty) * 100) : 0
        return (
          <div className="min-w-[140px]">
            <div className="text-xs mb-1">{completed}/{qty} pcs ({pct}%)</div>
            <Progress value={pct} className="h-2" />
          </div>
        )
      },
    },
    {
      accessorKey: 'dueDate', header: 'Due Date',
      cell: ({ getValue, row }) => {
        const d = getValue() as string
        const overdue = isOverdue(d) && row.original.status !== 'COMPLETED'
        return (
          <span className={cn('font-medium', overdue && 'text-red-600')}>
            {formatDate(d)}
            {overdue && <AlertTriangle className="ml-1 inline h-3 w-3" />}
          </span>
        )
      },
    },
    { accessorKey: 'priority', header: 'Priority', cell: ({ getValue }) => <StatusBadge status={getValue() as string} /> },
    { accessorKey: 'status', header: 'Status', cell: ({ getValue }) => <StatusBadge status={getValue() as string} /> },
    {
      id: 'actions', header: 'Actions',
      cell: ({ row }) => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="ghost" size="icon"><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => navigate(`/production/work-orders/${row.original.id}`)}><Eye className="mr-2 h-4 w-4" />View</DropdownMenuItem>
            {row.original.status === 'PLANNED' && (
              <DropdownMenuItem onClick={() => releaseMutation.mutate(row.original.id)}><Play className="mr-2 h-4 w-4" />Release</DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
  ]

  return (
    <div className="space-y-6">
      <PageHeader
        title="Work Orders"
        description="Manage production work orders"
        breadcrumbs={[{ label: 'Production' }, { label: 'Work Orders' }]}
        actions={<Button onClick={() => setModalOpen(true)}><Plus className="mr-2 h-4 w-4" />New WO</Button>}
      />

      <div className="grid grid-cols-4 gap-4">
        <KPICard title="Total Open" value={openWOs} icon={Factory} color="blue" />
        <KPICard title="In Progress" value={inProgressWOs} icon={Clock} color="green" />
        <KPICard title="Due This Week" value={dueThisWeek} icon={Clipboard} color="yellow" />
        <KPICard title="Overdue" value={overdueWOs} icon={AlertTriangle} color="red" />
      </div>

      <DataTable
        columns={columns}
        data={allWOs}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        onPageChange={setPage}
        searchable
        onSearch={setSearch}
        searchPlaceholder="Search work orders..."
      />

      <Modal open={modalOpen} onOpenChange={setModalOpen} title="New Work Order" size="md"
        footer={<>
          <Button variant="outline" onClick={() => { setModalOpen(false); reset() }}>Cancel</Button>
          <Button onClick={handleSubmit((d) => createMutation.mutate(d))} disabled={createMutation.isPending}>
            {createMutation.isPending ? 'Creating...' : 'Create WO'}
          </Button>
        </>}
      >
        <form className="grid grid-cols-2 gap-4">
          <FormField label="Item / Part" required error={errors.itemId?.message} className="col-span-2">
            <Controller
              name="itemId"
              control={control}
              render={({ field }) => (
                <ItemCombobox value={field.value} onChange={field.onChange} placeholder="Search and select item..." />
              )}
            />
          </FormField>

          <FormField label="Against Sales Order" error={errors.soId?.message} className="col-span-2">
            <Controller
              name="soId"
              control={control}
              render={({ field }) => (
                <Select onValueChange={(v) => field.onChange(v === '__none__' ? undefined : v)} value={field.value ?? '__none__'}>
                  <SelectTrigger><SelectValue placeholder="Select SO (optional)" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">— No SO (standalone WO) —</SelectItem>
                    {(openSOs?.items ?? []).map((so: any) => (
                      <SelectItem key={so.id} value={so.id}>
                        {so.soNo} — {so.customer?.name ?? so.customerId}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          </FormField>

          <FormField label="Planned Qty" required error={errors.qty?.message}>
            <Input {...register('qty')} type="number" min={1} placeholder="0" />
          </FormField>

          <FormField label="Priority" error={errors.priority?.message}>
            <Controller
              name="priority"
              control={control}
              render={({ field }) => (
                <Select onValueChange={field.onChange} value={field.value}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="LOW">Low</SelectItem>
                    <SelectItem value="NORMAL">Normal</SelectItem>
                    <SelectItem value="HIGH">High</SelectItem>
                    <SelectItem value="URGENT">Urgent</SelectItem>
                  </SelectContent>
                </Select>
              )}
            />
          </FormField>

          <FormField label="Start Date" required error={errors.startDate?.message}>
            <Input {...register('startDate')} type="date" />
          </FormField>
          <FormField label="Due Date" required error={errors.dueDate?.message}>
            <Input {...register('dueDate')} type="date" />
          </FormField>

          <FormField label="Notes" error={errors.notes?.message} className="col-span-2">
            <Input {...register('notes')} placeholder="Optional notes or instructions..." />
          </FormField>
        </form>
      </Modal>
    </div>
  )
}
