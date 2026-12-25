/** CAM: the 3D models, and a new one. Its own module — making code changes nothing in the current process. */
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ColumnDef } from '@tanstack/react-table'
import { Box, Upload } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'
import { DataTable } from '@/components/shared/DataTable'
import { FormField } from '@/components/shared/FormField'
import { ItemCombobox } from '@/components/shared/ItemCombobox'
import { Modal } from '@/components/shared/Modal'
import { PageHeader } from '@/components/shared/PageHeader'
import { useTableQuery } from '@/hooks/useTableQuery'
import { usePermissions } from '@/hooks/usePermissions'
import { camApi, type CamModelRow } from '@/lib/api'
import { apiMessage } from '@/lib/errors'
import { CAM_MODEL_ACCEPT, CAM_MODEL_WORDS } from '@/lib/modelFiles'
import { formatDate } from '@/lib/utils'

export default function CamModels() {
  const navigate = useNavigate()
  const canUpload = usePermissions().can('cam.use')
  const tableQuery = useTableQuery('pages-cam')
  const [uploading, setUploading] = useState(false)
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['cam-models', ...tableQuery.queryKey],
    queryFn: () => camApi.list(tableQuery.params),
  })

  const columns: ColumnDef<CamModelRow>[] = [
    { id: 'drawingNo', header: 'Model no', accessorKey: 'drawingNo', cell: ({ row: { original: r } }) => <span className="font-mono font-semibold">{r.drawingNo}</span> },
    { id: 'revision', header: 'Rev', accessorKey: 'revision' },
    { id: 'title', header: 'Title', accessorKey: 'title' },
    { id: 'item.code', header: 'Item', accessorFn: r => r.itemCode ? `${r.itemCode} ${r.itemName ?? ''}` : '' },
    { id: 'createdAt', header: 'Uploaded', accessorKey: 'createdAt', cell: ({ row: { original: r } }) => <span className="text-xs text-muted-foreground">{formatDate(r.createdAt)}</span> },
  ]

  return (
    <div>
      <PageHeader
        title="CAM"
        description="Make turning and drilling code from a STEP, IGES or Parasolid 3D model. Click a model to open it."
        actions={canUpload ? (
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => navigate('/cam/cad')}><Box className="mr-2 h-4 w-4" />CAD modeller</Button>
            <Button onClick={() => setUploading(true)}><Upload className="mr-2 h-4 w-4" />Upload 3D model</Button>
          </div>
        ) : undefined}
      />
      <DataTable
        columns={columns} data={data?.items ?? []} isLoading={isLoading}
        error={error ? apiMessage(error) : undefined} onRetry={() => { void refetch() }}
        capabilities={data?.tableCapabilities}
        onExport={() => tableQuery.exportAll<CamModelRow>(params => camApi.list(params))}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: Math.ceil(data.total / data.pageSize) } : undefined}
        {...tableQuery.tableProps}
        searchable searchPlaceholder="Search by model no, title or item..."
        onRowClick={r => navigate(`/cam/${r.revId}`)}
        emptyMessage={`No 3D models yet. Upload a ${CAM_MODEL_WORDS} file with the button above.`}
      />
      {uploading && <UploadDialog onClose={() => setUploading(false)} />}
    </div>
  )
}

function UploadDialog({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const canPickItem = usePermissions().can('items.view')
  const [file, setFile] = useState<File | null>(null)
  const [drawingNo, setDrawingNo] = useState('')
  const [title, setTitle] = useState('')
  const [itemId, setItemId] = useState('')

  const upload = useMutation({
    mutationFn: () => {
      const fd = new FormData()
      fd.append('drawingNo', drawingNo.trim())
      if (title.trim()) fd.append('title', title.trim())
      if (itemId) fd.append('itemId', itemId)
      fd.append('file', file!)
      return camApi.upload(fd)
    },
    onSuccess: (drawing) => {
      qc.invalidateQueries({ queryKey: ['cam-models'] })
      qc.invalidateQueries({ queryKey: ['drawings'] })
      // A new drawing has one revision: the file just uploaded
      navigate(`/cam/${drawing.revisions[0].id}`)
    },
    onError: (e) => toast({ title: 'Upload failed', description: apiMessage(e), variant: 'destructive' }),
  })

  return (
    <Modal open onOpenChange={o => { if (!o && !upload.isPending) onClose() }} title="Upload a 3D model" description={`One part (or a STEP assembly, where you then choose the part): ${CAM_MODEL_WORDS}.`}>
      <form className="space-y-3" onSubmit={e => { e.preventDefault(); if (file && drawingNo.trim()) upload.mutate() }}>
        <FormField label="Model file" required>
          <Input type="file" accept={CAM_MODEL_ACCEPT} onChange={e => {
            const f = e.target.files?.[0] ?? null
            setFile(f)
            if (f && !drawingNo) setDrawingNo(`${f.name.replace(/\.[^.]+$/, '').slice(0, 90)}-3D`)
          }} />
        </FormField>
        <FormField label="Model number" required><Input value={drawingNo} maxLength={100} onChange={e => setDrawingNo(e.target.value)} /></FormField>
        <FormField label="Title"><Input value={title} maxLength={300} onChange={e => setTitle(e.target.value)} /></FormField>
        {canPickItem && (
          <FormField label="Item" hint="Needed to add the setups to the item's route and to use its drawing tolerances.">
            <ItemCombobox value={itemId} onChange={setItemId} />
          </FormField>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={upload.isPending}>Cancel</Button>
          <Button type="submit" disabled={!file || !drawingNo.trim() || upload.isPending}>{upload.isPending ? 'Uploading…' : 'Upload'}</Button>
        </div>
      </form>
    </Modal>
  )
}
