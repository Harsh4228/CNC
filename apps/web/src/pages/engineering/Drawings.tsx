import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import { ColumnDef } from '@tanstack/react-table'
import { Upload, CheckCircle, Download, History, Eye } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { ItemCombobox } from '@/components/shared/ItemCombobox'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import { toast } from '@/components/ui/use-toast'
import { engineeringApi } from '@/lib/api'
import { formatDate, formatDateTime, getFileUrl } from '@/lib/utils'

type UploadForm = {
  itemId: string
  revision: string
  changeNotes: string
  file: FileList | null
}

type DrawingRow = {
  id: string
  itemId: string
  currentRevision: string | null
  item: { name: string | null; code: string | null; drawingNo: string | null }
  currentRevisionData: {
    id: string
    filePath: string | null
    changeNotes: string | null
    approvedBy: string | null
    approvedAt: string | null
    createdAt: string
  } | null
}

export default function Drawings() {
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [uploadOpen, setUploadOpen] = useState(false)
  const [historyDrawing, setHistoryDrawing] = useState<DrawingRow | null>(null)

  const { register, handleSubmit, control, reset, watch, formState: { errors } } = useForm<UploadForm>({
    defaultValues: { itemId: '', revision: '', changeNotes: '', file: null },
  })
  const itemId = watch('itemId')

  const { data, isLoading } = useQuery({
    queryKey: ['drawings', page, search],
    queryFn: () => engineeringApi.getDrawings({ page, pageSize: 20, search: search || undefined }),
    select: (d: any) => d,
  })

  const { data: historyData, isLoading: historyLoading } = useQuery({
    queryKey: ['drawing-detail', historyDrawing?.id],
    queryFn: () => engineeringApi.getDrawing(historyDrawing!.id),
    enabled: !!historyDrawing,
  })

  const uploadMutation = useMutation({
    mutationFn: (form: UploadForm) => {
      const fd = new FormData()
      fd.append('itemId', form.itemId)
      fd.append('revision', form.revision)
      if (form.changeNotes) fd.append('changeNotes', form.changeNotes)
      if (form.file?.[0]) fd.append('file', form.file[0])
      return engineeringApi.uploadDrawingRevision(fd)
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['drawings'] })
      toast({ title: 'Drawing revision uploaded successfully' })
      setUploadOpen(false)
      reset()
    },
    onError: (e: any) => toast({ title: 'Upload failed', description: e?.response?.data?.message, variant: 'destructive' }),
  })

  const approveMutation = useMutation({
    mutationFn: (revId: string) => engineeringApi.approveDrawingRevision(revId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['drawings'] })
      qc.invalidateQueries({ queryKey: ['drawing-detail'] })
      toast({ title: 'Drawing revision approved' })
    },
    onError: (e: any) => toast({ title: 'Error', description: e?.response?.data?.message, variant: 'destructive' }),
  })

  const columns: ColumnDef<DrawingRow>[] = [
    {
      id: 'item',
      header: 'Part / Item',
      cell: ({ row: { original: r } }) => (
        <div>
          <p className="font-medium">{r.item?.name || '-'}</p>
          <p className="text-xs text-muted-foreground font-mono">{r.item?.code}{r.item?.drawingNo ? ` • Dwg: ${r.item.drawingNo}` : ''}</p>
        </div>
      ),
    },
    {
      id: 'currentRev',
      header: 'Current Rev',
      cell: ({ row: { original: r } }) => (
        <div className="flex items-center gap-2">
          {r.currentRevision ? (
            <Badge variant="outline" className="font-mono">{r.currentRevision}</Badge>
          ) : (
            <span className="text-muted-foreground text-xs">No revision</span>
          )}
          {r.currentRevisionData?.approvedAt && (
            <Badge variant="secondary" className="text-xs">Approved</Badge>
          )}
        </div>
      ),
    },
    {
      id: 'file',
      header: 'File',
      cell: ({ row: { original: r } }) => {
        const url = getFileUrl(r.currentRevisionData?.filePath)
        return url ? (
          <a href={url} target="_blank" rel="noreferrer">
            <Button variant="ghost" size="sm"><Download className="h-3.5 w-3.5 mr-1" />Download</Button>
          </a>
        ) : (
          <span className="text-xs text-muted-foreground">No file</span>
        )
      },
    },
    {
      id: 'lastUpdated',
      header: 'Last Updated',
      cell: ({ row: { original: r } }) => (
        <span className="text-xs text-muted-foreground">{formatDate(r.currentRevisionData?.createdAt)}</span>
      ),
    },
    {
      id: 'approvedStatus',
      header: 'Approved',
      cell: ({ row: { original: r } }) => (
        r.currentRevisionData?.approvedAt
          ? <span className="text-xs text-green-600">{formatDate(r.currentRevisionData.approvedAt)}</span>
          : <span className="text-xs text-muted-foreground">Pending</span>
      ),
    },
    {
      id: 'actions',
      header: '',
      cell: ({ row: { original: r } }) => (
        <div className="flex gap-1 justify-end">
          {r.currentRevisionData && !r.currentRevisionData.approvedAt && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => approveMutation.mutate(r.currentRevisionData!.id)}
              disabled={approveMutation.isPending}
            >
              <CheckCircle className="h-3.5 w-3.5 mr-1 text-green-600" />Approve
            </Button>
          )}
          <Button variant="ghost" size="sm" onClick={() => setHistoryDrawing(r)}>
            <History className="h-3.5 w-3.5 mr-1" />Revisions
          </Button>
        </div>
      ),
    },
  ]

  return (
    <div>
      <PageHeader
        title="Drawings"
        description="Manage part drawings and revision history"
        breadcrumbs={[{ label: 'Engineering' }, { label: 'Drawings' }]}
        actions={
          <Button onClick={() => setUploadOpen(true)}>
            <Upload className="mr-2 h-4 w-4" />Upload Revision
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
        searchPlaceholder="Search by item name or code..."
      />

      {/* Upload Revision Modal */}
      <Modal
        open={uploadOpen}
        onOpenChange={(o) => { setUploadOpen(o); if (!o) reset() }}
        title="Upload Drawing Revision"
        description="Select a part and upload a new drawing revision. The uploaded file becomes the current revision."
        footer={
          <>
            <Button variant="outline" onClick={() => { setUploadOpen(false); reset() }}>Cancel</Button>
            <Button
              onClick={handleSubmit((d) => uploadMutation.mutate(d))}
              disabled={uploadMutation.isPending || !itemId}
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
          <FormField label="Revision" required error={errors.revision?.message}>
            <Input
              {...register('revision', { required: 'Revision is required' })}
              placeholder="e.g. A, B, Rev-01"
            />
          </FormField>
          <FormField label="Drawing File (PDF / DXF / DWG)">
            <Input type="file" accept=".pdf,.dxf,.dwg,.png,.jpg" {...register('file')} />
          </FormField>
          <FormField label="Change Notes">
            <Textarea {...register('changeNotes')} rows={3} placeholder="What changed in this revision?" />
          </FormField>
        </div>
      </Modal>

      {/* Revision History Modal */}
      <Modal
        open={!!historyDrawing}
        onOpenChange={(o) => { if (!o) setHistoryDrawing(null) }}
        title={`Revision History — ${historyDrawing?.item?.name ?? ''}`}
        description={`Part: ${historyDrawing?.item?.code ?? ''}`}
      >
        {historyLoading ? (
          <p className="text-sm text-muted-foreground py-4 text-center">Loading...</p>
        ) : (
          <div className="space-y-2 max-h-96 overflow-y-auto">
            {((historyData as any)?.revisions ?? []).length === 0 ? (
              <p className="text-sm text-muted-foreground py-4 text-center">No revisions yet.</p>
            ) : (
              (historyData as any).revisions.map((rev: any) => {
                const url = getFileUrl(rev.filePath)
                return (
                  <div
                    key={rev.id}
                    className={`rounded-md border p-3 ${rev.isCurrent ? 'border-primary bg-primary/5' : ''}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Badge variant={rev.isCurrent ? 'default' : 'outline'} className="font-mono">
                          {rev.revision}
                        </Badge>
                        {rev.approvedAt && <Badge variant="secondary" className="text-xs">Approved</Badge>}
                        {rev.isCurrent && <Badge variant="default" className="text-xs">Current</Badge>}
                      </div>
                      <div className="flex gap-1">
                        {url && (
                          <a href={url} target="_blank" rel="noreferrer">
                            <Button variant="ghost" size="sm"><Download className="h-3.5 w-3.5" /></Button>
                          </a>
                        )}
                        {!rev.approvedAt && rev.isCurrent && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => approveMutation.mutate(rev.id)}
                            disabled={approveMutation.isPending}
                          >
                            <CheckCircle className="h-3.5 w-3.5 mr-1 text-green-600" />Approve
                          </Button>
                        )}
                      </div>
                    </div>
                    {rev.changeNotes && (
                      <p className="text-xs text-muted-foreground mt-1">{rev.changeNotes}</p>
                    )}
                    <p className="text-xs text-muted-foreground mt-1">{formatDateTime(rev.createdAt)}</p>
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
