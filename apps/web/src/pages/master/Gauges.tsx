import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Edit, MoreHorizontal } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { toast } from '@/components/ui/use-toast'
import { masterApi } from '@/lib/api'
import { formatDate } from '@/lib/utils'
import type { Gauge } from '@/types'

const schema = z.object({
  code: z.string().min(1, 'Required'),
  name: z.string().min(1, 'Required'),
  gaugeType: z.string().min(1, 'Required'),
  storageLocation: z.string().optional(),
  calibrationFrequencyDays: z.coerce.number().optional(),
  nextCalibrationDue: z.string().optional(),
})

type FormData = z.infer<typeof schema>

export default function Gauges() {
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<Gauge | null>(null)

  const { data, isLoading } = useQuery({
    queryKey: ['gauges', page, search],
    queryFn: () => masterApi.getGauges({ page, limit: 20, search }),
  })

  const { register, handleSubmit, reset, formState: { errors } } = useForm<FormData>({ resolver: zodResolver(schema) })

  const mutation = useMutation({
    mutationFn: (d: FormData) => editing ? masterApi.updateGauge(editing.id, d) : masterApi.createGauge(d),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['gauges'] }); toast({ title: 'Gauge saved' }); setModalOpen(false); reset() },
    onError: (error: any) => toast({ title: 'Error', description: error?.response?.data?.message, variant: 'destructive' }),
  })

  const columns: ColumnDef<Gauge>[] = [
    { accessorKey: 'code', header: 'Code', cell: ({ getValue }) => <span className="font-mono">{getValue() as string}</span> },
    { accessorKey: 'name', header: 'Name' },
    { accessorKey: 'gaugeType', header: 'Type' },
    { accessorKey: 'storageLocation', header: 'Location', cell: ({ getValue }) => (getValue() as string) || '—' },
    { accessorKey: 'nextCalibrationDue', header: 'Calibration Due', cell: ({ getValue }) => formatDate(getValue() as string) },
    { accessorKey: 'calibrationStatus', header: 'Status', cell: ({ getValue }) => <StatusBadge status={getValue() as string} /> },
    {
      id: 'actions', header: 'Actions',
      cell: ({ row }) => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="ghost" size="icon"><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => {
              setEditing(row.original)
              reset({
                code: row.original.code,
                name: row.original.name,
                gaugeType: row.original.gaugeType || '',
                storageLocation: row.original.storageLocation || '',
                calibrationFrequencyDays: row.original.calibrationFrequencyDays,
                nextCalibrationDue: row.original.nextCalibrationDue
                  ? new Date(row.original.nextCalibrationDue).toISOString().split('T')[0]
                  : '',
              })
              setModalOpen(true)
            }}><Edit className="mr-2 h-4 w-4" />Edit</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
  ]

  return (
    <div>
      <PageHeader
        title="Gauges"
        description="Manage measuring instruments and calibration schedule"
        breadcrumbs={[{ label: 'Master Data' }, { label: 'Gauges' }]}
        actions={<Button onClick={() => { setEditing(null); reset({}); setModalOpen(true) }}><Plus className="mr-2 h-4 w-4" />New Gauge</Button>}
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
      <Modal open={modalOpen} onOpenChange={setModalOpen} title={editing ? 'Edit Gauge' : 'New Gauge'}
        footer={<>
          <Button variant="outline" onClick={() => setModalOpen(false)}>Cancel</Button>
          <Button onClick={handleSubmit((d) => mutation.mutate(d))} disabled={mutation.isPending}>{mutation.isPending ? 'Saving...' : 'Save'}</Button>
        </>}
      >
        <form className="grid grid-cols-2 gap-4">
          <FormField label="Code" required error={errors.code?.message}><Input {...register('code')} placeholder="GAUGE-001" /></FormField>
          <FormField label="Name" required error={errors.name?.message}><Input {...register('name')} /></FormField>
          <FormField label="Type" required error={errors.gaugeType?.message}><Input {...register('gaugeType')} placeholder="VERNIER / MICROMETER / CMM" /></FormField>
          <FormField label="Storage Location" error={errors.storageLocation?.message}><Input {...register('storageLocation')} placeholder="e.g. Cabinet A" /></FormField>
          <FormField label="Calibration Frequency (days)" error={errors.calibrationFrequencyDays?.message}>
            <Input {...register('calibrationFrequencyDays')} type="number" min="1" />
          </FormField>
          <FormField label="Next Calibration Due" error={errors.nextCalibrationDue?.message}>
            <Input {...register('nextCalibrationDue')} type="date" />
          </FormField>
        </form>
      </Modal>
    </div>
  )
}
