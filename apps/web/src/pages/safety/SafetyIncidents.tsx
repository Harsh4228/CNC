import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, AlertTriangle, Shield } from 'lucide-react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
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
import { safetyApi, masterApi } from '@/lib/api'
import { useToast } from '@/components/ui/use-toast'
import { formatDate } from '@/lib/utils'

const schema = z.object({
  incidentType: z.string().min(1, 'Type required'),
  severity: z.string().min(1, 'Severity required'),
  description: z.string().min(10, 'Provide at least 10 characters'),
  occurredAt: z.string().min(1, 'Date/time required'),
  machineId: z.string().optional(),
  employeeId: z.string().optional(),
  correctiveAction: z.string().optional(),
})
type FormData = z.infer<typeof schema>

interface SafetyIncident {
  id: string
  incidentNo: string
  incidentType: string
  severity: string
  description: string
  occurredAt: string
  reportedBy?: string
  correctiveAction?: string
  status: string
  machineId?: string
  employeeId?: string
}

const INCIDENT_TYPES = ['INJURY', 'NEAR_MISS', 'PROPERTY_DAMAGE', 'FIRE', 'CHEMICAL']
const SEVERITY_LEVELS = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']

export default function SafetyIncidents() {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [typeFilter, setTypeFilter] = useState('ALL')
  const [statusFilter, setStatusFilter] = useState('ALL')
  const [page, setPage] = useState(1)
  const queryClient = useQueryClient()
  const { toast } = useToast()

  const { data, isLoading } = useQuery({
    queryKey: ['safety-incidents', search, typeFilter, statusFilter, page],
    queryFn: () => safetyApi.getIncidents({
      page, pageSize: 20,
      ...(typeFilter !== 'ALL' && { type: typeFilter }),
      ...(statusFilter !== 'ALL' && { status: statusFilter }),
    }),
  })

  const { data: machines } = useQuery({
    queryKey: ['machines-list'],
    queryFn: () => masterApi.getMachines({ pageSize: 100 }),
  })

  const { data: employees } = useQuery({
    queryKey: ['employees-list'],
    queryFn: () => masterApi.getEmployees({ pageSize: 200 }),
  })

  const form = useForm<FormData>({ resolver: zodResolver(schema) })

  const createMutation = useMutation({
    mutationFn: (data: FormData) => safetyApi.createIncident(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['safety-incidents'] })
      toast({ title: 'Incident reported successfully' })
      setOpen(false)
      form.reset()
    },
    onError: () => toast({ title: 'Failed to report incident', variant: 'destructive' }),
  })

  const closeMutation = useMutation({
    mutationFn: (id: string) => safetyApi.closeIncident(id, {}),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['safety-incidents'] })
      toast({ title: 'Incident closed' })
    },
  })

  const incidents: SafetyIncident[] = data?.items || []
  const openCount = incidents.filter((i) => i.status === 'OPEN' || i.status === 'INVESTIGATING').length
  const nearMisses = incidents.filter((i) => i.incidentType === 'NEAR_MISS').length
  const critical = incidents.filter((i) => i.severity === 'CRITICAL').length

  const severityColor = (s: string) => {
    if (s === 'CRITICAL') return 'text-red-700 bg-red-100 border-red-300'
    if (s === 'HIGH') return 'text-orange-700 bg-orange-100 border-orange-300'
    if (s === 'MEDIUM') return 'text-yellow-700 bg-yellow-100 border-yellow-300'
    return 'text-green-700 bg-green-100 border-green-300'
  }

  const columns: ColumnDef<SafetyIncident>[] = [
    {
      accessorKey: 'incidentNo', header: 'Incident #',
      cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span>,
    },
    {
      accessorKey: 'incidentType',
      header: 'Type',
      cell: ({ row }) => (
        <span className={`inline-flex items-center rounded-md border px-2 py-1 text-xs font-medium ${severityColor(row.original.severity)}`}>
          {row.original.incidentType.replace('_', ' ')}
        </span>
      ),
    },
    {
      accessorKey: 'severity',
      header: 'Severity',
      cell: ({ row }) => (
        <span className={`inline-flex items-center rounded-md border px-2 py-1 text-xs font-bold ${severityColor(row.original.severity)}`}>
          {row.original.severity}
        </span>
      ),
    },
    {
      accessorKey: 'description', header: 'Description',
      cell: ({ getValue }) => <span className="line-clamp-2 max-w-xs text-sm">{getValue() as string}</span>,
    },
    {
      accessorKey: 'occurredAt', header: 'Date',
      cell: ({ getValue }) => formatDate(getValue() as string),
    },
    { accessorKey: 'status', header: 'Status', cell: ({ getValue }) => <StatusBadge status={getValue() as string} /> },
    {
      id: 'actions',
      header: '',
      cell: ({ row }) => (
        row.original.status !== 'CLOSED' ? (
          <Button size="sm" variant="outline" onClick={() => closeMutation.mutate(row.original.id)}>
            Close
          </Button>
        ) : null
      ),
    },
  ]

  return (
    <div className="space-y-6">
      <PageHeader
        title="Safety Incidents"
        description="Incident and near-miss reporting, tracking and corrective actions"
        breadcrumbs={[{ label: 'Safety' }, { label: 'Incidents' }]}
        actions={
          <Button onClick={() => setOpen(true)} className="bg-orange-600 hover:bg-orange-700">
            <Plus className="mr-2 h-4 w-4" /> Report Incident
          </Button>
        }
      />

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
        <KPICard title="Open Incidents" value={openCount} icon={AlertTriangle} color="red" />
        <KPICard title="Near Misses" value={nearMisses} icon={AlertTriangle} color="yellow" />
        <KPICard title="Critical" value={critical} icon={Shield} color="red" />
      </div>

      <div className="flex gap-3 flex-wrap">
        <Input
          placeholder="Search incidents..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="max-w-xs"
        />
        <Select value={typeFilter} onValueChange={setTypeFilter}>
          <SelectTrigger className="w-40"><SelectValue placeholder="Type" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">All Types</SelectItem>
            {INCIDENT_TYPES.map((t) => (
              <SelectItem key={t} value={t}>{t.replace('_', ' ')}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-40"><SelectValue placeholder="Status" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">All Status</SelectItem>
            <SelectItem value="OPEN">Open</SelectItem>
            <SelectItem value="INVESTIGATING">Investigating</SelectItem>
            <SelectItem value="CLOSED">Closed</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <DataTable
        columns={columns}
        data={incidents}
        isLoading={isLoading}
        pagination={{ page, limit: data?.pageSize ?? 20, total: data?.total ?? 0, totalPages: Math.ceil((data?.total ?? 0) / (data?.pageSize ?? 20)) }}
        onPageChange={setPage}
      />

      <Modal
        open={open}
        onOpenChange={setOpen}
        title="Report Safety Incident"
        description="Log an incident, near-miss, or unsafe condition"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button onClick={form.handleSubmit((d) => createMutation.mutate(d))} disabled={createMutation.isPending} className="bg-orange-600 hover:bg-orange-700">
              Submit Report
            </Button>
          </div>
        }
      >
        <form className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <FormField label="Incident Type" required error={form.formState.errors.incidentType?.message}>
              <Select onValueChange={(v) => form.setValue('incidentType', v)}>
                <SelectTrigger><SelectValue placeholder="Select type" /></SelectTrigger>
                <SelectContent>
                  {INCIDENT_TYPES.map((t) => (
                    <SelectItem key={t} value={t}>{t.replace('_', ' ')}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormField>
            <FormField label="Severity" required error={form.formState.errors.severity?.message}>
              <Select onValueChange={(v) => form.setValue('severity', v)}>
                <SelectTrigger><SelectValue placeholder="Select severity" /></SelectTrigger>
                <SelectContent>
                  {SEVERITY_LEVELS.map((s) => (
                    <SelectItem key={s} value={s}>{s}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormField>
          </div>
          <FormField label="Date & Time of Incident" required error={form.formState.errors.occurredAt?.message}>
            <Input type="datetime-local" {...form.register('occurredAt')} />
          </FormField>
          <div className="grid grid-cols-2 gap-4">
            <FormField label="Machine Involved">
              <Select onValueChange={(v) => form.setValue('machineId', v)}>
                <SelectTrigger><SelectValue placeholder="Select machine (optional)" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="">None</SelectItem>
                  {(machines?.items || []).map((m: any) => (
                    <SelectItem key={m.id} value={m.id}>{m.code} — {m.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormField>
            <FormField label="Employee Involved">
              <Select onValueChange={(v) => form.setValue('employeeId', v)}>
                <SelectTrigger><SelectValue placeholder="Select employee (optional)" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="">None</SelectItem>
                  {(employees?.items || []).map((e: any) => (
                    <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormField>
          </div>
          <FormField label="Description" required error={form.formState.errors.description?.message}>
            <Textarea {...form.register('description')} placeholder="Describe what happened in detail..." rows={4} />
          </FormField>
          <FormField label="Immediate Corrective Action Taken">
            <Textarea {...form.register('correctiveAction')} placeholder="What immediate action was taken?" rows={2} />
          </FormField>
        </form>
      </Modal>
    </div>
  )
}
