import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import { ColumnDef } from '@tanstack/react-table'
import { Upload, Download, History, Star } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { ItemCombobox } from '@/components/shared/ItemCombobox'
import { MachineCombobox } from '@/components/shared/MachineCombobox'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import { toast } from '@/components/ui/use-toast'
import { engineeringApi } from '@/lib/api'
import { formatDate, formatDateTime, getFileUrl } from '@/lib/utils'

type UploadForm = {
  itemId: string
  machineId: string
  programNo: string
  description: string
  notes: string
  file: FileList | null
}

type ProgramRow = {
  id: string
  programNo: string
  description: string | null
  isActive: boolean
  createdAt: string
  item: { name: string | null; code: string | null }
  machine: { name: string | null; code: string | null }
  currentVersion: {
    id: string
    version: number
    filePath: string | null
    notes: string | null
    createdAt: string
  } | null
}

export default function NCPrograms() {
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [uploadOpen, setUploadOpen] = useState(false)
  const [historyProgram, setHistoryProgram] = useState<ProgramRow | null>(null)

  const { register, handleSubmit, control, reset, watch, formState: { errors } } = useForm<UploadForm>({
    defaultValues: { itemId: '', machineId: '', programNo: '', description: '', notes: '', file: null },
  })
  const itemId = watch('itemId')
  const machineId = watch('machineId')

  const { data, isLoading } = useQuery({
    queryKey: ['nc-programs', page, search],
    queryFn: () => engineeringApi.getNCPrograms({ page, pageSize: 20, search: search || undefined }),
    select: (d: any) => d,
  })

  const { data: historyData, isLoading: historyLoading } = useQuery({
    queryKey: ['nc-program-detail', historyProgram?.id],
    queryFn: () => engineeringApi.getNCProgram(historyProgram!.id),
    enabled: !!historyProgram,
  })

  const uploadMutation = useMutation({
    mutationFn: (form: UploadForm) => {
      const fd = new FormData()
      fd.append('itemId', form.itemId)
      fd.append('machineId', form.machineId)
      fd.append('programNo', form.programNo)
      if (form.description) fd.append('description', form.description)
      if (form.notes) fd.append('notes', form.notes)
      if (form.file?.[0]) fd.append('file', form.file[0])
      return engineeringApi.uploadNCProgram(fd)
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['nc-programs'] })
      toast({ title: 'NC program uploaded successfully' })
      setUploadOpen(false)
      reset()
    },
    onError: (e: any) => toast({ title: 'Upload failed', description: e?.response?.data?.message, variant: 'destructive' }),
  })

  const setCurrentMutation = useMutation({
    mutationFn: ({ programId, versionId }: { programId: string; versionId: string }) =>
      engineeringApi.setCurrentNcVersion(programId, versionId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['nc-programs'] })
      qc.invalidateQueries({ queryKey: ['nc-program-detail'] })
      toast({ title: 'Active version updated' })
    },
    onError: (e: any) => toast({ title: 'Error', description: e?.response?.data?.message, variant: 'destructive' }),
  })

  const columns: ColumnDef<ProgramRow>[] = [
    {
      id: 'program',
      header: 'Program No.',
      cell: ({ row: { original: r } }) => (
        <div>
          <p className="font-mono font-medium text-sm">{r.programNo}</p>
          {r.description && <p className="text-xs text-muted-foreground truncate max-w-48">{r.description}</p>}
        </div>
      ),
    },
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
      id: 'machine',
      header: 'Machine',
      cell: ({ row: { original: r } }) => (
        <div>
          <p className="text-sm">{r.machine?.name || '-'}</p>
          <p className="text-xs text-muted-foreground font-mono">{r.machine?.code}</p>
        </div>
      ),
    },
    {
      id: 'version',
      header: 'Current Version',
      cell: ({ row: { original: r } }) => (
        r.currentVersion
          ? <Badge variant="outline" className="font-mono">v{r.currentVersion.version}</Badge>
          : <span className="text-xs text-muted-foreground">No version</span>
      ),
    },
    {
      id: 'file',
      header: 'Download',
      cell: ({ row: { original: r } }) => {
        const url = getFileUrl(r.currentVersion?.filePath)
        return url ? (
          <a href={url} target="_blank" rel="noreferrer">
            <Button variant="ghost" size="sm"><Download className="h-3.5 w-3.5 mr-1" />NC File</Button>
          </a>
        ) : (
          <span className="text-xs text-muted-foreground">No file</span>
        )
      },
    },
    {
      id: 'date',
      header: 'Created',
      cell: ({ row: { original: r } }) => (
        <span className="text-xs text-muted-foreground">{formatDate(r.createdAt)}</span>
      ),
    },
    {
      id: 'actions',
      header: '',
      cell: ({ row: { original: r } }) => (
        <Button variant="ghost" size="sm" onClick={() => setHistoryProgram(r)}>
          <History className="h-3.5 w-3.5 mr-1" />Versions
        </Button>
      ),
    },
  ]

  return (
    <div>
      <PageHeader
        title="NC Programs"
        description="CNC machining programs linked to parts and machines"
        breadcrumbs={[{ label: 'Engineering' }, { label: 'NC Programs' }]}
        actions={
          <Button onClick={() => setUploadOpen(true)}>
            <Upload className="mr-2 h-4 w-4" />Upload Program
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
        searchPlaceholder="Search by program no. or part..."
      />

      {/* Upload Modal */}
      <Modal
        open={uploadOpen}
        onOpenChange={(o) => { setUploadOpen(o); if (!o) reset() }}
        title="Upload NC Program"
        description="Upload an NC file for a part. If the program number already exists, a new version is added automatically."
        footer={
          <>
            <Button variant="outline" onClick={() => { setUploadOpen(false); reset() }}>Cancel</Button>
            <Button
              onClick={handleSubmit((d) => uploadMutation.mutate(d))}
              disabled={uploadMutation.isPending || !itemId || !machineId}
            >
              {uploadMutation.isPending ? 'Uploading...' : 'Upload'}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <FormField label="Part / Item" required error={errors.itemId?.message}>
            <Controller
              control={control}
              name="itemId"
              rules={{ required: 'Select an item' }}
              render={({ field }) => <ItemCombobox value={field.value} onChange={field.onChange} />}
            />
          </FormField>
          <FormField label="Machine" required error={errors.machineId?.message}>
            <Controller
              control={control}
              name="machineId"
              rules={{ required: 'Select a machine' }}
              render={({ field }) => <MachineCombobox value={field.value} onChange={field.onChange} />}
            />
          </FormField>
          <FormField label="Program No." required error={errors.programNo?.message}>
            <Input
              {...register('programNo', { required: 'Program number is required' })}
              placeholder="e.g. O1234, P-SHAFT-001"
              className="font-mono"
            />
          </FormField>
          <FormField label="Description">
            <Input {...register('description')} placeholder="Brief description of the program" />
          </FormField>
          <FormField label="NC File (.nc / .txt / .mpf)">
            <Input type="file" accept=".nc,.txt,.mpf,.cnc,.gcode" {...register('file')} />
          </FormField>
          <FormField label="Version Notes">
            <Textarea {...register('notes')} rows={2} placeholder="What was changed or set up in this version?" />
          </FormField>
        </div>
      </Modal>

      {/* Version History Modal */}
      <Modal
        open={!!historyProgram}
        onOpenChange={(o) => { if (!o) setHistoryProgram(null) }}
        title={`Version History — ${historyProgram?.programNo ?? ''}`}
        description={`${historyProgram?.item?.name ?? ''} on ${historyProgram?.machine?.name ?? ''}`}
      >
        {historyLoading ? (
          <p className="text-sm text-muted-foreground py-4 text-center">Loading...</p>
        ) : (
          <div className="space-y-2 max-h-96 overflow-y-auto">
            {((historyData as any)?.versions ?? []).length === 0 ? (
              <p className="text-sm text-muted-foreground py-4 text-center">No versions yet.</p>
            ) : (
              (historyData as any).versions.map((ver: any) => {
                const url = getFileUrl(ver.filePath)
                return (
                  <div
                    key={ver.id}
                    className={`rounded-md border p-3 ${ver.isCurrent ? 'border-primary bg-primary/5' : ''}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Badge variant={ver.isCurrent ? 'default' : 'outline'} className="font-mono">v{ver.version}</Badge>
                        {ver.isCurrent && <span className="text-xs text-muted-foreground">Current</span>}
                      </div>
                      <div className="flex gap-1">
                        {url && (
                          <a href={url} target="_blank" rel="noreferrer">
                            <Button variant="ghost" size="sm"><Download className="h-3.5 w-3.5" /></Button>
                          </a>
                        )}
                        {!ver.isCurrent && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setCurrentMutation.mutate({ programId: historyProgram!.id, versionId: ver.id })}
                            disabled={setCurrentMutation.isPending}
                          >
                            <Star className="h-3.5 w-3.5 mr-1" />Set Current
                          </Button>
                        )}
                      </div>
                    </div>
                    {ver.notes && <p className="text-xs text-muted-foreground mt-1">{ver.notes}</p>}
                    <p className="text-xs text-muted-foreground mt-1">{formatDateTime(ver.createdAt)}</p>
                  </div>
                )
              })
            )}
          </div>
        )}
      </Modal>
    </div>
  )
}
