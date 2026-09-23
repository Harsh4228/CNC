import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Eye, AlertTriangle, Wrench, Clock } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { KPICard } from '@/components/shared/KPICard'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { maintenanceApi, masterApi } from '@/lib/api'
import { formatDateTime } from '@/lib/utils'

const schema = z.object({
  machineId: z.string().min(1, 'Machine is required'),
  ticketType: z.enum(['BREAKDOWN', 'PREVENTIVE', 'PREDICTIVE', 'MODIFICATION']),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).default('MEDIUM'),
  description: z.string().min(5, 'Description must be at least 5 characters'),
})

type FormData = z.infer<typeof schema>

const TICKET_TYPE_LABELS: Record<string, string> = {
  BREAKDOWN: 'Breakdown',
  PREVENTIVE: 'Preventive',
  PREDICTIVE: 'Predictive',
  MODIFICATION: 'Modification',
}

export default function MaintenanceTickets() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [modalOpen, setModalOpen] = useState(false)

  const { data, isLoading } = useQuery({
    queryKey: ['maintenance-tickets', page, search],
    queryFn: () => maintenanceApi.getTickets({ page, pageSize: 20, search: search || undefined }),
  })

  const { data: machinesData } = useQuery({
    queryKey: ['machines-list'],
    queryFn: () => masterApi.getMachines({ page: 1, limit: 100 }),
  })

  const { register, handleSubmit, reset, control, formState: { errors } } = useForm<FormData>({
    resolver: zodResolver(schema),
    defaultValues: { priority: 'MEDIUM' },
  })

  const createMutation = useMutation({
    mutationFn: maintenanceApi.createTicket,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['maintenance-tickets'] })
      toast({ title: 'Ticket created' })
      setModalOpen(false)
      reset()
    },
    onError: (error: any) => toast({ title: 'Error', description: error?.response?.data?.message, variant: 'destructive' }),
  })

  const allTickets: any[] = data?.items ?? []
  // KPI counts are computed by the API across all matching tickets
  const open: number = data?.summary?.open ?? 0
  const inProgress: number = data?.summary?.inProgress ?? 0
  const critical: number = data?.summary?.critical ?? 0

  const columns: ColumnDef<any>[] = [
    {
      accessorKey: 'ticketNo',
      header: 'Ticket#',
      cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span>,
    },
    {
      id: 'machine',
      header: 'Machine',
      cell: ({ row }) => row.original.machineName
        ? <span>{row.original.machineCode} — {row.original.machineName}</span>
        : <span className="text-muted-foreground">—</span>,
    },
    {
      accessorKey: 'ticketType',
      header: 'Type',
      cell: ({ getValue }) => <span className="text-xs font-medium">{TICKET_TYPE_LABELS[getValue() as string] ?? getValue() as string}</span>,
    },
    {
      accessorKey: 'description',
      header: 'Description',
      cell: ({ getValue }) => <span className="truncate max-w-[200px] block text-sm">{getValue() as string}</span>,
    },
    {
      accessorKey: 'priority',
      header: 'Priority',
      cell: ({ getValue }) => <StatusBadge status={getValue() as string} />,
    },
    {
      accessorKey: 'status',
      header: 'Status',
      cell: ({ getValue }) => <StatusBadge status={getValue() as string} />,
    },
    {
      id: 'assignedTo',
      header: 'Assigned To',
      cell: ({ row }) => row.original.assignedToName
        ? <span>{row.original.assignedToName}</span>
        : <span className="text-muted-foreground text-sm">Unassigned</span>,
    },
    {
      accessorKey: 'createdAt',
      header: 'Reported',
      cell: ({ getValue }) => formatDateTime(getValue() as string),
    },
    {
      id: 'actions',
      header: 'Actions',
      cell: ({ row }) => (
        <Button variant="outline" size="sm" onClick={() => navigate(`/maintenance/tickets/${row.original.id}`)}>
          <Eye className="mr-1 h-3 w-3" />View
        </Button>
      ),
    },
  ]

  return (
    <div className="space-y-6">
      <PageHeader
        title="Maintenance Tickets"
        description="Track and manage machine maintenance requests"
        breadcrumbs={[{ label: 'Maintenance' }, { label: 'Tickets' }]}
        actions={<Button onClick={() => setModalOpen(true)}><Plus className="mr-2 h-4 w-4" />New Ticket</Button>}
      />

      <div className="grid grid-cols-3 gap-4">
        <KPICard title="Open Tickets" value={open} icon={Wrench} color="red" />
        <KPICard title="In Progress" value={inProgress} icon={Clock} color="yellow" />
        <KPICard title="Critical Priority" value={critical} icon={AlertTriangle} color="red" />
      </div>

      <DataTable
        columns={columns}
        data={allTickets}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: Math.ceil(data.total / data.pageSize) } : undefined}
        onPageChange={setPage}
        searchable
        onSearch={setSearch}
        searchPlaceholder="Search by ticket number..."
      />

      <Modal
        open={modalOpen}
        onOpenChange={(o) => { setModalOpen(o); if (!o) reset() }}
        title="New Maintenance Ticket"
        footer={
          <>
            <Button variant="outline" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button onClick={handleSubmit((d) => createMutation.mutate(d))} disabled={createMutation.isPending}>
              {createMutation.isPending ? 'Creating...' : 'Create'}
            </Button>
          </>
        }
      >
        <form className="space-y-4">
          <FormField label="Machine" required error={errors.machineId?.message}>
            <Controller
              control={control}
              name="machineId"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger><SelectValue placeholder="Select machine" /></SelectTrigger>
                  <SelectContent>
                    {(machinesData?.items ?? []).map((m: any) => (
                      <SelectItem key={m.id} value={m.id}>{m.code} — {m.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          </FormField>
          <div className="grid grid-cols-2 gap-4">
            <FormField label="Type" required error={errors.ticketType?.message}>
              <Controller
                control={control}
                name="ticketType"
                render={({ field }) => (
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger><SelectValue placeholder="Select type" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="BREAKDOWN">Breakdown</SelectItem>
                      <SelectItem value="PREVENTIVE">Preventive (PM)</SelectItem>
                      <SelectItem value="PREDICTIVE">Predictive / Corrective</SelectItem>
                      <SelectItem value="MODIFICATION">Modification</SelectItem>
                    </SelectContent>
                  </Select>
                )}
              />
            </FormField>
            <FormField label="Priority" error={errors.priority?.message}>
              <Controller
                control={control}
                name="priority"
                render={({ field }) => (
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="LOW">Low</SelectItem>
                      <SelectItem value="MEDIUM">Medium</SelectItem>
                      <SelectItem value="HIGH">High</SelectItem>
                      <SelectItem value="CRITICAL">Critical</SelectItem>
                    </SelectContent>
                  </Select>
                )}
              />
            </FormField>
          </div>
          <FormField label="Description" required error={errors.description?.message}>
            <Textarea {...register('description')} placeholder="Describe the issue in detail..." rows={3} />
          </FormField>
        </form>
      </Modal>
    </div>
  )
}
