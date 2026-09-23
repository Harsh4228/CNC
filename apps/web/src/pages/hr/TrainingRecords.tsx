import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, GraduationCap, AlertTriangle } from 'lucide-react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { hrApi, masterApi } from '@/lib/api'
import { useToast } from '@/components/ui/use-toast'
import { formatDate } from '@/lib/utils'

const schema = z.object({
  employeeId: z.string().min(1, 'Employee required'),
  trainingType: z.string().min(1, 'Training type required'),
  topic: z.string().min(1, 'Topic required'),
  conductedBy: z.string().min(1, 'Conducted by required'),
  conductedAt: z.string().min(1, 'Date required'),
  validUntil: z.string().optional(),
})
type FormData = z.infer<typeof schema>

interface TrainingRecord {
  id: string
  employeeId: string
  trainingType: string
  topic: string
  conductedBy: string
  conductedAt: string
  validUntil?: string
  certificatePath?: string
  employee?: { name: string; code: string; department: string }
  // Computed by the API
  expiryStatus?: 'NO_EXPIRY' | 'EXPIRED' | 'EXPIRING' | 'VALID'
  daysToExpiry?: number | null
}

const TRAINING_TYPES = ['Safety', 'Machine Operation', 'Quality Standards', 'ISO Awareness', 'First Aid', 'SPC/Measurement', 'Soft Skills', 'Other']

// Expiry status and days-to-expiry are computed by the API; this only maps them to a badge.
function getExpiryStatus(r: TrainingRecord): { label: string; variant: string } {
  switch (r.expiryStatus) {
    case 'EXPIRED': return { label: 'Expired', variant: 'destructive' }
    case 'EXPIRING': return { label: `Expires in ${r.daysToExpiry ?? 0}d`, variant: 'warning' }
    case 'VALID': return { label: 'Valid', variant: 'success' }
    default: return { label: 'No Expiry', variant: 'secondary' }
  }
}

export default function TrainingRecords() {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [expiryFilter, setExpiryFilter] = useState('ALL')
  const [page, setPage] = useState(1)
  const queryClient = useQueryClient()
  const { toast } = useToast()

  const { data, isLoading } = useQuery({
    queryKey: ['training-records', search, expiryFilter, page],
    queryFn: () => hrApi.getTrainingRecords({ search, expiryFilter, page, pageSize: 20 }),
  })

  const { data: employees } = useQuery({
    queryKey: ['employees-list'],
    queryFn: () => masterApi.getEmployees({ pageSize: 200 }),
  })

  const { data: expiring } = useQuery({
    queryKey: ['training-expiring'],
    queryFn: () => hrApi.getExpiringTraining(),
  })

  const form = useForm<FormData>({ resolver: zodResolver(schema) })

  const createMutation = useMutation({
    mutationFn: (data: FormData) => hrApi.createTrainingRecord(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['training-records'] })
      toast({ title: 'Training record added' })
      setOpen(false)
      form.reset()
    },
    onError: () => toast({ title: 'Failed to save', variant: 'destructive' }),
  })

  const records: TrainingRecord[] = data?.items || []

  const columns: ColumnDef<TrainingRecord>[] = [
    {
      id: 'employee',
      header: 'Employee',
      cell: ({ row }) => (
        <div>
          <div className="font-medium">{row.original.employee?.name || '-'}</div>
          <div className="text-xs text-muted-foreground">{row.original.employee?.department}</div>
        </div>
      ),
    },
    { accessorKey: 'trainingType', header: 'Type' },
    { accessorKey: 'topic', header: 'Topic' },
    { accessorKey: 'conductedBy', header: 'Conducted By' },
    {
      accessorKey: 'conductedAt',
      header: 'Date',
      cell: ({ row }) => formatDate(row.original.conductedAt),
    },
    {
      accessorKey: 'validUntil',
      header: 'Valid Until',
      cell: ({ row }) => {
        const { label, variant } = getExpiryStatus(row.original)
        return (
          <div className="space-y-1">
            <div className="text-sm">{row.original.validUntil ? formatDate(row.original.validUntil) : '—'}</div>
            <Badge variant={variant as any} className="text-xs">{label}</Badge>
          </div>
        )
      },
    },
  ]

  return (
    <div className="space-y-6">
      <PageHeader
        title="Training Records"
        description="Employee training history and certification tracking"
        actions={
          <Button onClick={() => setOpen(true)}>
            <Plus className="mr-2 h-4 w-4" /> Add Training Record
          </Button>
        }
      />

      {expiring && expiring.length > 0 && (
        <Card className="border-yellow-300 bg-yellow-50">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-yellow-800 text-sm">
              <AlertTriangle className="h-4 w-4" />
              {expiring.length} training record(s) expiring within 30 days
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex flex-wrap gap-2">
              {expiring.slice(0, 5).map((r: any) => (
                <Badge key={r.id} variant="outline" className="border-yellow-500 text-yellow-800">
                  {r.topic}{r.employee?.name ? ` — ${r.employee.name}` : ''}{r.daysToExpiry != null ? ` (${r.daysToExpiry}d)` : ''}
                </Badge>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      <div className="flex gap-3">
        <Input
          placeholder="Search by employee or topic..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="max-w-xs"
        />
        <Select value={expiryFilter} onValueChange={setExpiryFilter}>
          <SelectTrigger className="w-40">
            <SelectValue placeholder="Filter" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">All Records</SelectItem>
            <SelectItem value="EXPIRING">Expiring Soon</SelectItem>
            <SelectItem value="EXPIRED">Expired</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <DataTable
        columns={columns}
        data={records}
        isLoading={isLoading}
        pagination={{ page, limit: data?.pageSize ?? 20, total: data?.total ?? 0, totalPages: Math.ceil((data?.total ?? 0) / (data?.pageSize ?? 20)) }}
        onPageChange={setPage}
      />

      <Modal
        open={open}
        onOpenChange={setOpen}
        title="Add Training Record"
        description="Log a completed training or certification"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button onClick={form.handleSubmit((d) => createMutation.mutate(d))} disabled={createMutation.isPending}>
              Save Record
            </Button>
          </div>
        }
      >
        <form className="space-y-4">
          <FormField label="Employee" required error={form.formState.errors.employeeId?.message}>
            <Select onValueChange={(v) => form.setValue('employeeId', v)}>
              <SelectTrigger><SelectValue placeholder="Select employee" /></SelectTrigger>
              <SelectContent>
                {(employees?.items || []).map((e: any) => (
                  <SelectItem key={e.id} value={e.id}>{e.name} ({e.code})</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
          <FormField label="Training Type" required error={form.formState.errors.trainingType?.message}>
            <Select onValueChange={(v) => form.setValue('trainingType', v)}>
              <SelectTrigger><SelectValue placeholder="Select type" /></SelectTrigger>
              <SelectContent>
                {TRAINING_TYPES.map((t) => (
                  <SelectItem key={t} value={t}>{t}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
          <FormField label="Topic / Subject" required error={form.formState.errors.topic?.message}>
            <Input {...form.register('topic')} placeholder="e.g., CNC Machine Safety Procedures" />
          </FormField>
          <FormField label="Conducted By" required error={form.formState.errors.conductedBy?.message}>
            <Input {...form.register('conductedBy')} placeholder="Trainer name or organization" />
          </FormField>
          <div className="grid grid-cols-2 gap-4">
            <FormField label="Training Date" required error={form.formState.errors.conductedAt?.message}>
              <Input type="date" {...form.register('conductedAt')} />
            </FormField>
            <FormField label="Valid Until" error={form.formState.errors.validUntil?.message}>
              <Input type="date" {...form.register('validUntil')} />
            </FormField>
          </div>
        </form>
      </Modal>
    </div>
  )
}
