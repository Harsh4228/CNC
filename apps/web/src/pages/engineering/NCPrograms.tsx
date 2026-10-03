import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import { ColumnDef } from '@tanstack/react-table'
import { Upload, Download, History } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { ItemCombobox } from '@/components/shared/ItemCombobox'
import { NcVersionList } from '@/components/engineering/NcVersionList'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import { toast } from '@/components/ui/use-toast'
import { engineeringApi, masterApi } from '@/lib/api'
import { formatDate, getFileUrl } from '@/lib/utils'

const CONTROLLERS = ['FANUC', 'SIEMENS', 'HAAS', 'MAZAK', 'MITSUBISHI', 'HEIDENHAIN', 'OKUMA', 'OTHER']
const NC_ACCEPT = '.nc,.mpf,.spf,.h,.tap,.ngc,.cnc,.eia,.iso,.min,.ptp,.txt'

// A program belongs to a routing step (its machine type); new uploads are DRAFT versions
type UploadForm = {
  itemId: string
  routingOperationId: string
  controller: string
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
  machineType: string | null
  controller: string | null
  machine: { name: string | null; code: string | null } | null
  /** The RELEASED version (what operators get) */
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
    defaultValues: { itemId: '', routingOperationId: '', controller: 'FANUC', programNo: '', description: '', notes: '', file: null },
  })
  const itemId = watch('itemId')
  const routingOperationId = watch('routingOperationId')

  // Machining steps of the chosen item's routing (outsourced steps have no NC program)
  const { data: steps = [] } = useQuery({
    queryKey: ['item-routing-ops', itemId],
    queryFn: () => masterApi.getItemRouting(itemId),
    enabled: !!itemId && uploadOpen,
    select: (d: any) => ((d?.operations ?? []) as any[]).filter(o => !o.isExternal).sort((a, b) => a.sequence - b.sequence),
  })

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
      fd.append('routingOperationId', form.routingOperationId)
      fd.append('controller', form.controller)
      fd.append('programNo', form.programNo)
      if (form.description) fd.append('description', form.description)
      if (form.notes) fd.append('notes', form.notes)
      if (form.file?.[0]) fd.append('file', form.file[0])
      return engineeringApi.uploadNCProgram(fd)
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['nc-programs'] })
      toast({ title: 'Uploaded as a draft version', description: 'Prove it out on the machine, then release it (Versions).' })
      setUploadOpen(false)
      reset()
    },
    onError: (e: any) => toast({ title: 'Upload failed', description: e?.response?.data?.message, variant: 'destructive' }),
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
      header: 'Machine type',
      cell: ({ row: { original: r } }) => (
        <div>
          <p className="text-sm">{r.machineType || '-'}{r.controller ? <span className="text-xs text-muted-foreground"> · {r.controller}</span> : null}</p>
          {r.machine?.code && <p className="text-xs text-muted-foreground font-mono">proven on {r.machine.code}</p>}
        </div>
      ),
    },
    {
      id: 'version',
      header: 'Released',
      cell: ({ row: { original: r } }) => (
        r.currentVersion
          ? <Badge variant="success" className="font-mono">v{r.currentVersion.version}</Badge>
          : <span className="text-xs text-amber-700">None released</span>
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
        description="Programs per routing step — new versions are drafts until proven out and released"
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
        description="Upload the CAM file for a routing step. An existing program number gets a new draft version."
        footer={
          <>
            <Button variant="outline" onClick={() => { setUploadOpen(false); reset() }}>Cancel</Button>
            <Button
              onClick={handleSubmit((d) => uploadMutation.mutate(d))}
              disabled={uploadMutation.isPending || !itemId || !routingOperationId}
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
          <FormField label="Routing step" required error={errors.routingOperationId?.message}
            hint={itemId && !steps.length ? 'This item has no machining steps in its routing yet' : undefined}>
            <select {...register('routingOperationId', { required: 'Select the step' })} disabled={!itemId}
              className="h-9 w-full rounded-md border bg-background px-2 text-sm">
              <option value="">— choose step —</option>
              {steps.map((s: any) => (
                <option key={s.id} value={s.id}>Op {s.sequence} — {s.operation?.name ?? '?'}{s.machineType ? ` (${s.machineType})` : ''}</option>
              ))}
            </select>
          </FormField>
          <FormField label="Controller">
            <select {...register('controller')} className="h-9 w-full rounded-md border bg-background px-2 text-sm">
              {CONTROLLERS.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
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
          <FormField label="NC File from CAM" required error={errors.file?.message as string | undefined}>
            <Input type="file" accept={NC_ACCEPT} {...register('file', { required: 'Choose the file' })} />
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
        description={`${historyProgram?.item?.name ?? ''} · ${historyProgram?.machineType ?? ''} — Draft → Mark Proven (first piece OK) → Release`}
      >
        {historyLoading ? (
          <p className="text-sm text-muted-foreground py-4 text-center">Loading...</p>
        ) : (
          <div className="max-h-96 overflow-y-auto">
            <NcVersionList programId={historyProgram!.id} versions={(historyData as any)?.versions ?? []} />
          </div>
        )}
      </Modal>
    </div>
  )
}
