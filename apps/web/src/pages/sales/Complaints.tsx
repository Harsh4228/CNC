import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, CheckCircle } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { salesApi } from '@/lib/api'
import { formatDate } from '@/lib/utils'

const schema = z.object({
  customerId: z.string().min(1, 'Customer ID is required'),
  soId: z.string().optional(),
  severity: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']),
  description: z.string().min(5, 'Description required'),
})

type FormData = z.infer<typeof schema>

export default function Complaints() {
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [modalOpen, setModalOpen] = useState(false)

  const { data, isLoading } = useQuery({
    queryKey: ['complaints', page, search],
    queryFn: () => salesApi.getComplaints({ page, limit: 20, search }),
  })

  const { register, handleSubmit, reset, control, setValue, formState: { errors } } = useForm<FormData>({ resolver: zodResolver(schema) })

  const mutation = useMutation({
    mutationFn: salesApi.createComplaint,
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['complaints'] }); toast({ title: 'Complaint logged' }); setModalOpen(false); reset() },
    onError: (error: any) => toast({ title: 'Error', description: error?.response?.data?.message, variant: 'destructive' }),
  })

  const columns: ColumnDef<any>[] = [
    { accessorKey: 'complaintNo', header: 'Complaint#', cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span> },
    { id: 'customer', header: 'Customer', cell: ({ row }) => row.original.customer?.name ? <span>{row.original.customer.name}</span> : row.original.customerId ? <span className="font-mono text-xs text-muted-foreground">{row.original.customerId.slice(0, 8)}…</span> : '-' },
    { accessorKey: 'complaintDate', header: 'Date', cell: ({ getValue }) => formatDate(getValue() as string) },
    { accessorKey: 'severity', header: 'Severity', cell: ({ getValue }) => <StatusBadge status={getValue() as string} /> },
    { accessorKey: 'status', header: 'Status', cell: ({ getValue }) => <StatusBadge status={getValue() as string} /> },
    { accessorKey: 'description', header: 'Description', cell: ({ getValue }) => <span className="truncate max-w-[200px] block text-sm">{getValue() as string}</span> },
    {
      id: 'actions', header: 'Actions',
      cell: ({ row }) => (
        row.original.status !== 'CLOSED' && (
          <Button variant="outline" size="sm" onClick={() => {
            salesApi.closeComplaint(row.original.id).then(() => { qc.invalidateQueries({ queryKey: ['complaints'] }); toast({ title: 'Complaint closed' }) })
          }}>
            <CheckCircle className="mr-1 h-3 w-3" /> Close
          </Button>
        )
      ),
    },
  ]

  return (
    <div>
      <PageHeader
        title="Customer Complaints"
        description="Track and manage customer complaints"
        breadcrumbs={[{ label: 'Sales' }, { label: 'Complaints' }]}
        actions={<Button onClick={() => setModalOpen(true)}><Plus className="mr-2 h-4 w-4" />Report Complaint</Button>}
      />
      <DataTable
        columns={columns}
        data={data?.items || []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        onPageChange={setPage}
        searchable
        onSearch={setSearch}
      />
      <Modal open={modalOpen} onOpenChange={setModalOpen} title="Report Customer Complaint"
        footer={<>
          <Button variant="outline" onClick={() => setModalOpen(false)}>Cancel</Button>
          <Button onClick={handleSubmit((d) => mutation.mutate(d))} disabled={mutation.isPending}>{mutation.isPending ? 'Saving...' : 'Submit'}</Button>
        </>}
      >
        <form className="space-y-4">
          <FormField label="Customer ID" required error={errors.customerId?.message}><Input {...register('customerId')} placeholder="Customer UUID..." /></FormField>
          <FormField label="Sales Order ID (optional)" error={errors.soId?.message}><Input {...register('soId')} placeholder="Sales order UUID..." /></FormField>
          <FormField label="Severity" required error={errors.severity?.message}>
            <Select onValueChange={(v) => setValue('severity', v as any)}>
              <SelectTrigger><SelectValue placeholder="Select severity" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="LOW">Low</SelectItem>
                <SelectItem value="MEDIUM">Medium</SelectItem>
                <SelectItem value="HIGH">High</SelectItem>
                <SelectItem value="CRITICAL">Critical</SelectItem>
              </SelectContent>
            </Select>
          </FormField>
          <FormField label="Description" required error={errors.description?.message}><Textarea {...register('description')} rows={3} placeholder="Describe the complaint in detail..." /></FormField>
        </form>
      </Modal>
    </div>
  )
}
