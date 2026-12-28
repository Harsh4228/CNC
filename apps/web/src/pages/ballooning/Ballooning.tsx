/**
 * Ballooning: the drawings, and a new one to balloon. Its own module — a drawing needs no item; one that is linked
 * to an item (Engineering) shows here too, with the same balloons.
 */
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ColumnDef } from '@tanstack/react-table'
import { Upload } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { toast } from '@/components/ui/use-toast'
import { DataTable } from '@/components/shared/DataTable'
import { usePermanentDelete } from '@/components/shared/PermanentDelete'
import { FormField } from '@/components/shared/FormField'
import { Modal } from '@/components/shared/Modal'
import { PageHeader } from '@/components/shared/PageHeader'
import { useTableQuery } from '@/hooks/useTableQuery'
import { useAuth } from '@/hooks/useAuth'
import { usePermissions } from '@/hooks/usePermissions'
import { ballooningApi, type BalloonDrawingRow } from '@/lib/api'
import { apiMessage } from '@/lib/errors'
import { formatDate } from '@/lib/utils'

export default function Ballooning() {
  const navigate = useNavigate()
  const canEdit = usePermissions().can('ballooning.edit')
  const tableQuery = useTableQuery('pages-ballooning')
  const [uploading, setUploading] = useState(false)
  // Admin only, with their password: the drawing, its file, dimensions and balloons go for good
  const del = usePermanentDelete<BalloonDrawingRow>('ballooning', { name: r => `${r.drawingNo}${r.title ? ` – ${r.title}` : ''}` })
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['ballooning-list', ...tableQuery.queryKey],
    queryFn: () => ballooningApi.list(tableQuery.params),
  })

  const columns: ColumnDef<BalloonDrawingRow>[] = [
    { id: 'drawingNo', header: 'Drawing no', accessorKey: 'drawingNo', cell: ({ row: { original: r } }) => <span className="font-mono font-semibold">{r.drawingNo}</span> },
    { id: 'revision', header: 'Rev', accessorKey: 'revision' },
    { id: 'title', header: 'Title', accessorKey: 'title' },
    {
      id: 'balloons', header: 'Balloons', enableSorting: false, accessorFn: r => `${r.balloons}/${r.dimensions}`,
      cell: ({ row: { original: r } }) => r.dimensions === 0
        ? <Badge variant="warning">Not ballooned</Badge>
        : <span>{r.balloons}{r.balloons < r.dimensions ? ` of ${r.dimensions}` : ''}</span>,
    },
    { id: 'createdAt', header: 'Uploaded', accessorKey: 'createdAt', cell: ({ row: { original: r } }) => <span className="text-xs text-muted-foreground">{formatDate(r.createdAt)}</span> },
  ]

  return (
    <div>
      <PageHeader
        title="Ballooning"
        description="Upload a drawing, balloon every dimension, correct the numbers and values, and download it. Click a drawing to open it. An item's own drawings are ballooned from the item's Dimensions tab."
        actions={canEdit ? <Button onClick={() => setUploading(true)}><Upload className="mr-2 h-4 w-4" />Upload drawing</Button> : undefined}
      />
      <DataTable
        columns={columns} data={data?.items ?? []} isLoading={isLoading}
        error={error ? apiMessage(error) : undefined} onRetry={() => { void refetch() }}
        capabilities={data?.tableCapabilities}
        onExport={() => tableQuery.exportAll<BalloonDrawingRow>(params => ballooningApi.list(params))}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: Math.ceil(data.total / data.pageSize) } : undefined}
        {...tableQuery.tableProps}
        {...del.tableProps}
        toolbar={del.button}
        searchable searchPlaceholder="Search by drawing no or title..."
        onRowClick={r => navigate(`/ballooning/${r.revId}`)}
        emptyMessage="No drawings yet. Upload the first one with the button above."
      />
      {uploading && <UploadDialog onClose={() => setUploading(false)} />}
      {del.dialog}
    </div>
  )
}

function UploadDialog({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const hasAi = useAuth().user?.company?.modules.includes('ai') ?? false
  const [file, setFile] = useState<File | null>(null)
  const [drawingNo, setDrawingNo] = useState('')
  const [title, setTitle] = useState('')
  const [readNow, setReadNow] = useState(true)

  const upload = useMutation({
    mutationFn: () => {
      const fd = new FormData()
      fd.append('drawingNo', drawingNo.trim())
      if (title.trim()) fd.append('title', title.trim())
      fd.append('file', file!)
      return ballooningApi.upload(fd)
    },
    onSuccess: (drawing) => {
      qc.invalidateQueries({ queryKey: ['ballooning-list'] })
      qc.invalidateQueries({ queryKey: ['drawings'] })
      // A new drawing has one revision: the file just uploaded
      navigate(`/ballooning/${drawing.revisions[0].id}`, { state: { read: hasAi && readNow } })
    },
    onError: (e) => toast({ title: 'Upload failed', description: apiMessage(e), variant: 'destructive' }),
  })

  return (
    <Modal open onOpenChange={o => { if (!o && !upload.isPending) onClose() }} title="Upload a drawing" description="PDF or a picture (PNG, JPG, WEBP).">
      <form className="space-y-3" onSubmit={e => { e.preventDefault(); if (file && drawingNo.trim()) upload.mutate() }}>
        <FormField label="Drawing file" required>
          <Input type="file" accept=".pdf,.png,.jpg,.jpeg,.webp" onChange={e => {
            const f = e.target.files?.[0] ?? null
            setFile(f)
            if (f && !drawingNo) setDrawingNo(f.name.replace(/\.[^.]+$/, '').slice(0, 100))
          }} />
        </FormField>
        <FormField label="Drawing number" required><Input value={drawingNo} maxLength={100} onChange={e => setDrawingNo(e.target.value)} /></FormField>
        <FormField label="Title"><Input value={title} maxLength={300} onChange={e => setTitle(e.target.value)} /></FormField>
        {hasAi && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={readNow} onChange={e => setReadNow(e.target.checked)} />
            Read it with AI and place the balloons now
          </label>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={upload.isPending}>Cancel</Button>
          <Button type="submit" disabled={!file || !drawingNo.trim() || upload.isPending}>{upload.isPending ? 'Uploading…' : 'Upload'}</Button>
        </div>
      </form>
    </Modal>
  )
}
