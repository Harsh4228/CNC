import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, FileText, Truck } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'
import { dispatchApi } from '@/lib/api'
import { formatDate } from '@/lib/utils'
import type { DispatchNote } from '@/types'

const schema = z.object({
  soId: z.string().min(1, 'Required'),
  vehicleNo: z.string().optional(),
  transporter: z.string().optional(),
  lrNo: z.string().optional(),
  dispatchDate: z.string().min(1, 'Required'),
  notes: z.string().optional(),
})

type FormData = z.infer<typeof schema>

export default function DispatchNotes() {
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [modalOpen, setModalOpen] = useState(false)
  const [dispatchId, setDispatchId] = useState<string | null>(null)

  const { data, isLoading } = useQuery({
    queryKey: ['dispatch-notes', page, search],
    queryFn: () => dispatchApi.getDispatchNotes({ page, limit: 20, search }),
  })

  const { register, handleSubmit, reset, formState: { errors } } = useForm<FormData>({ resolver: zodResolver(schema) })

  const createMutation = useMutation({
    mutationFn: dispatchApi.createDispatchNote,
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['dispatch-notes'] }); toast({ title: 'Dispatch note created' }); setModalOpen(false); reset() },
    onError: (error: any) => toast({ title: 'Error', description: error?.response?.data?.message, variant: 'destructive' }),
  })

  const dispatchMutation = useMutation({
    mutationFn: (id: string) => dispatchApi.markDispatched(id),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['dispatch-notes'] }); toast({ title: 'Marked as dispatched' }); setDispatchId(null) },
    onError: (error: any) => toast({ title: 'Error', description: error?.response?.data?.message, variant: 'destructive' }),
  })

  const columns: ColumnDef<DispatchNote>[] = [
    { accessorKey: 'dnNo', header: 'DN#', cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span> },
    { id: 'so', header: 'SO#', cell: ({ row }) => (row.original as any).salesOrder?.soNo || '-' },
    { id: 'customer', header: 'Customer', cell: ({ row }) => (row.original as any).customer?.name || '-' },
    { accessorKey: 'dispatchDate', header: 'Dispatch Date', cell: ({ getValue }) => formatDate(getValue() as string) },
    { accessorKey: 'vehicleNo', header: 'Vehicle', cell: ({ getValue }) => (getValue() as string) || '-' },
    { accessorKey: 'transporter', header: 'Transporter', cell: ({ getValue }) => (getValue() as string) || '-' },
    { accessorKey: 'lrNo', header: 'LR#', cell: ({ getValue }) => <span className="font-mono">{(getValue() as string) || '-'}</span> },
    { accessorKey: 'status', header: 'Status', cell: ({ getValue }) => <StatusBadge status={getValue() as string} /> },
    {
      id: 'actions', header: 'Actions',
      cell: ({ row }) => (
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => window.print()}>
            <FileText className="mr-1 h-3 w-3" />Print
          </Button>
          {(row.original.status as string) === 'DRAFT' && (
            <Button size="sm" onClick={() => setDispatchId(row.original.id)}>
              <Truck className="mr-1 h-3 w-3" />Dispatch
            </Button>
          )}
        </div>
      ),
    },
  ]

  return (
    <div className="space-y-6">
      <PageHeader
        title="Dispatch Notes"
        description="Manage goods dispatch and delivery notes"
        breadcrumbs={[{ label: 'Dispatch' }, { label: 'Dispatch Notes' }]}
        actions={<Button onClick={() => setModalOpen(true)}><Plus className="mr-2 h-4 w-4" />New DN</Button>}
      />

      <DataTable
        columns={columns}
        data={data?.items || []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        onPageChange={setPage}
        searchable
        onSearch={setSearch}
        searchPlaceholder="Search dispatch notes..."
      />

      <Modal open={modalOpen} onOpenChange={setModalOpen} title="New Dispatch Note" size="lg"
        footer={<>
          <Button variant="outline" onClick={() => setModalOpen(false)}>Cancel</Button>
          <Button onClick={handleSubmit((d) => createMutation.mutate(d))} disabled={createMutation.isPending}>{createMutation.isPending ? 'Creating...' : 'Create'}</Button>
        </>}
      >
        <form className="grid grid-cols-2 gap-4">
          <FormField label="Sales Order ID" required error={errors.soId?.message} className="col-span-2"><Input {...register('soId')} /></FormField>
          <FormField label="Dispatch Date" required error={errors.dispatchDate?.message}><Input {...register('dispatchDate')} type="date" /></FormField>
          <FormField label="Vehicle Number" error={errors.vehicleNo?.message}><Input {...register('vehicleNo')} placeholder="e.g. GJ-01-AA-1234" /></FormField>
          <FormField label="Transporter" error={errors.transporter?.message}><Input {...register('transporter')} placeholder="Transporter / courier name" /></FormField>
          <FormField label="LR Number" error={errors.lrNo?.message}><Input {...register('lrNo')} placeholder="Lorry receipt number" /></FormField>
          <FormField label="Notes" error={errors.notes?.message} className="col-span-2"><Input {...register('notes')} /></FormField>
        </form>
      </Modal>

      <ConfirmDialog
        open={!!dispatchId}
        onOpenChange={(o) => !o && setDispatchId(null)}
        title="Confirm Dispatch"
        description="Mark this delivery note as dispatched? This will update inventory and notify the customer."
        onConfirm={() => dispatchId && dispatchMutation.mutate(dispatchId)}
        isLoading={dispatchMutation.isPending}
        confirmLabel="Confirm Dispatch"
        variant="default"
      />
    </div>
  )
}
