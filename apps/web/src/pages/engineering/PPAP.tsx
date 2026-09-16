import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Download, CheckCircle, XCircle, Upload } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { ItemCombobox } from '@/components/shared/ItemCombobox'
import { CustomerCombobox } from '@/components/shared/CustomerCombobox'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { engineeringApi } from '@/lib/api'
import { formatDate, getFileUrl } from '@/lib/utils'

const PPAP_DOC_TYPES = [
  'Design Records',
  'Engineering Change Documents',
  'Customer Engineering Approval',
  'DFMEA',
  'PFMEA',
  'Control Plan',
  'MSA Study',
  'Dimensional Results',
  'Material / Performance Test Results',
  'Initial Process Studies (Cpk)',
  'Qualified Lab Documentation',
  'Appearance Approval Report',
  'Sample Parts',
  'Master Sample',
  'Checking Aids',
  'PSW (Part Submission Warrant)',
]

type CreateForm = {
  itemId: string
  customerId: string
  docType: string
  notes: string
  status: 'PENDING' | 'SUBMITTED'
  file: FileList | null
}

type PpapRow = {
  id: string
  itemId: string
  customerId: string
  docType: string
  filePath: string | null
  status: 'PENDING' | 'SUBMITTED' | 'APPROVED' | 'REJECTED'
  submittedAt: string | null
  approvedAt: string | null
  notes: string | null
  item: { name: string | null; code: string | null }
  customer: { name: string | null; code: string | null }
}

export default function PPAP() {
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [createOpen, setCreateOpen] = useState(false)
  const [reuploadDoc, setReuploadDoc] = useState<PpapRow | null>(null)

  const { register, handleSubmit, control, reset, watch, setValue, formState: { errors } } = useForm<CreateForm>({
    defaultValues: { itemId: '', customerId: '', docType: '', notes: '', status: 'PENDING', file: null },
  })
  const itemId = watch('itemId')
  const customerId = watch('customerId')

  const { data, isLoading } = useQuery({
    queryKey: ['ppap-docs', page, search],
    queryFn: () => engineeringApi.getPPAPDocuments({ page, pageSize: 20 }),
    select: (d: any) => d,
  })

  const createMutation = useMutation({
    mutationFn: (form: CreateForm) => {
      const fd = new FormData()
      fd.append('itemId', form.itemId)
      fd.append('customerId', form.customerId)
      fd.append('docType', form.docType)
      fd.append('status', form.status)
      if (form.notes) fd.append('notes', form.notes)
      if (form.file?.[0]) fd.append('file', form.file[0])
      return engineeringApi.createPPAPDocument(fd)
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['ppap-docs'] })
      toast({ title: 'PPAP document created' })
      setCreateOpen(false)
      reset()
    },
    onError: (e: any) => toast({ title: 'Error', description: e?.response?.data?.message, variant: 'destructive' }),
  })

  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: FormData | Record<string, unknown> }) =>
      engineeringApi.updatePPAPDocument(id, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['ppap-docs'] })
      toast({ title: 'PPAP document updated' })
      setReuploadDoc(null)
    },
    onError: (e: any) => toast({ title: 'Error', description: e?.response?.data?.message, variant: 'destructive' }),
  })

  const handleStatusChange = (doc: PpapRow, status: 'SUBMITTED' | 'APPROVED' | 'REJECTED') => {
    updateMutation.mutate({ id: doc.id, data: { status } })
  }

  const columns: ColumnDef<PpapRow>[] = [
    {
      id: 'item',
      header: 'Part / Item',
      cell: ({ row: { original: r } }) => (
        <div>
          <p className="font-medium text-sm">{r.item?.name || '-'}</p>
          <p className="text-xs text-muted-foreground font-mono">{r.item?.code}</p>
        </div>
      ),
    },
    {
      id: 'customer',
      header: 'Customer',
      cell: ({ row: { original: r } }) => (
        <div>
          <p className="text-sm">{r.customer?.name || '-'}</p>
          <p className="text-xs text-muted-foreground font-mono">{r.customer?.code}</p>
        </div>
      ),
    },
    {
      accessorKey: 'docType',
      header: 'Document Type',
      cell: ({ getValue }) => <span className="text-sm">{getValue() as string}</span>,
    },
    {
      accessorKey: 'status',
      header: 'Status',
      cell: ({ getValue }) => <StatusBadge status={getValue() as string} />,
    },
    {
      id: 'submitted',
      header: 'Submitted',
      cell: ({ row: { original: r } }) => (
        <span className="text-xs text-muted-foreground">{formatDate(r.submittedAt) || '—'}</span>
      ),
    },
    {
      id: 'approved',
      header: 'Approved',
      cell: ({ row: { original: r } }) => (
        <span className={`text-xs ${r.approvedAt ? 'text-green-600' : 'text-muted-foreground'}`}>
          {formatDate(r.approvedAt) || '—'}
        </span>
      ),
    },
    {
      id: 'file',
      header: 'File',
      cell: ({ row: { original: r } }) => {
        const url = getFileUrl(r.filePath)
        return url ? (
          <a href={url} target="_blank" rel="noreferrer">
            <Button variant="ghost" size="sm"><Download className="h-3.5 w-3.5 mr-1" />View</Button>
          </a>
        ) : (
          <Button variant="ghost" size="sm" onClick={() => setReuploadDoc(r)}>
            <Upload className="h-3.5 w-3.5 mr-1" />Upload
          </Button>
        )
      },
    },
    {
      id: 'actions',
      header: '',
      cell: ({ row: { original: r } }) => (
        <div className="flex gap-1">
          {r.status === 'PENDING' && (
            <Button variant="outline" size="sm" onClick={() => handleStatusChange(r, 'SUBMITTED')} disabled={updateMutation.isPending}>
              Submit
            </Button>
          )}
          {r.status === 'SUBMITTED' && (
            <>
              <Button variant="outline" size="sm" onClick={() => handleStatusChange(r, 'APPROVED')} disabled={updateMutation.isPending}>
                <CheckCircle className="h-3.5 w-3.5 mr-1 text-green-600" />Approve
              </Button>
              <Button variant="outline" size="sm" onClick={() => handleStatusChange(r, 'REJECTED')} disabled={updateMutation.isPending}>
                <XCircle className="h-3.5 w-3.5 mr-1 text-destructive" />Reject
              </Button>
            </>
          )}
          {r.status === 'REJECTED' && (
            <Button variant="outline" size="sm" onClick={() => handleStatusChange(r, 'SUBMITTED')} disabled={updateMutation.isPending}>
              Resubmit
            </Button>
          )}
        </div>
      ),
    },
  ]

  return (
    <div>
      <PageHeader
        title="PPAP"
        description="Production Part Approval Process — document submission and approval tracking"
        breadcrumbs={[{ label: 'Engineering' }, { label: 'PPAP' }]}
        actions={
          <Button onClick={() => setCreateOpen(true)}>
            <Plus className="mr-2 h-4 w-4" />Add Document
          </Button>
        }
      />

      <DataTable
        columns={columns}
        data={data?.items ?? []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: Math.ceil(data.total / data.pageSize) } : undefined}
        onPageChange={setPage}
        searchable
        onSearch={setSearch}
        searchPlaceholder="Search PPAP documents..."
      />

      {/* Create Modal */}
      <Modal
        open={createOpen}
        onOpenChange={(o) => { setCreateOpen(o); if (!o) reset() }}
        title="Add PPAP Document"
        description="Record a PPAP document for a part and customer. Upload the file if available."
        footer={
          <>
            <Button variant="outline" onClick={() => { setCreateOpen(false); reset() }}>Cancel</Button>
            <Button
              onClick={handleSubmit((d) => createMutation.mutate(d))}
              disabled={createMutation.isPending || !itemId || !customerId}
            >
              {createMutation.isPending ? 'Saving...' : 'Save'}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <FormField label="Part / Item" required error={errors.itemId?.message}>
            <Controller
              control={control}
              name="itemId"
              rules={{ required: 'Select a part' }}
              render={({ field }) => <ItemCombobox value={field.value} onChange={field.onChange} />}
            />
          </FormField>
          <FormField label="Customer" required error={errors.customerId?.message}>
            <Controller
              control={control}
              name="customerId"
              rules={{ required: 'Select a customer' }}
              render={({ field }) => <CustomerCombobox value={field.value} onChange={field.onChange} />}
            />
          </FormField>
          <FormField label="Document Type" required error={errors.docType?.message}>
            <Controller
              control={control}
              name="docType"
              rules={{ required: 'Select document type' }}
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select PPAP document type..." />
                  </SelectTrigger>
                  <SelectContent>
                    {PPAP_DOC_TYPES.map(t => (
                      <SelectItem key={t} value={t}>{t}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          </FormField>
          <FormField label="Initial Status">
            <Controller
              control={control}
              name="status"
              render={({ field }) => (
                <Select value={field.value} onValueChange={(v) => field.onChange(v as 'PENDING' | 'SUBMITTED')}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="PENDING">Pending</SelectItem>
                    <SelectItem value="SUBMITTED">Submitted</SelectItem>
                  </SelectContent>
                </Select>
              )}
            />
          </FormField>
          <FormField label="Document File (optional)">
            <Input type="file" accept=".pdf,.xlsx,.xls,.doc,.docx,.png,.jpg" {...register('file')} />
          </FormField>
          <FormField label="Notes">
            <Textarea {...register('notes')} rows={2} placeholder="Any additional notes..." />
          </FormField>
        </div>
      </Modal>

      {/* File Re-upload Modal */}
      <Modal
        open={!!reuploadDoc}
        onOpenChange={(o) => { if (!o) setReuploadDoc(null) }}
        title="Upload Document File"
        description={reuploadDoc ? `${reuploadDoc.docType} — ${reuploadDoc.item?.name}` : ''}
        footer={
          <>
            <Button variant="outline" onClick={() => setReuploadDoc(null)}>Cancel</Button>
            <Button
              onClick={() => {
                const input = document.getElementById('ppap-reupload-file') as HTMLInputElement
                const file = input?.files?.[0]
                if (!file || !reuploadDoc) return
                const fd = new FormData()
                fd.append('file', file)
                updateMutation.mutate({ id: reuploadDoc.id, data: fd })
              }}
              disabled={updateMutation.isPending}
            >
              {updateMutation.isPending ? 'Uploading...' : 'Upload'}
            </Button>
          </>
        }
      >
        <FormField label="Document File">
          <Input id="ppap-reupload-file" type="file" accept=".pdf,.xlsx,.xls,.doc,.docx,.png,.jpg" />
        </FormField>
      </Modal>
    </div>
  )
}
