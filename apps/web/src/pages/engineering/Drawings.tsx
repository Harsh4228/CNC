import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Upload, CheckCircle, Download, History, Pencil, Star, Sparkles } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { Modal } from '@/components/shared/Modal'
import { UploadDrawingDialog, DRAWING_TYPES } from '@/components/shared/UploadDrawingDialog'
import { EditDrawingDialog } from '@/components/shared/EditDrawingDialog'
import { DrawingExtractionPanel } from '@/pages/master/DrawingExtractionPanel'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { toast } from '@/components/ui/use-toast'
import { engineeringApi } from '@/lib/api'
import { formatDate, formatDateTime, getFileUrl } from '@/lib/utils'
import type { Drawing } from '@/types'

const typeLabel = (t: string) => DRAWING_TYPES.find(x => x.value === t)?.label.split(' ')[0] ?? t

export default function Drawings() {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [tab, setTab] = useState<'all' | 'unassigned'>('all')
  const [uploadOpen, setUploadOpen] = useState(false)
  const [revise, setRevise] = useState<Drawing | null>(null)
  const [editing, setEditing] = useState<Drawing | null>(null)
  const [historyDrawing, setHistoryDrawing] = useState<Drawing | null>(null)
  const [extracting, setExtracting] = useState<Drawing | null>(null)

  const { data, isLoading } = useQuery({
    queryKey: ['drawings', page, search, tab],
    queryFn: () => engineeringApi.getDrawings({ page, pageSize: 20, search: search || undefined, unassigned: tab === 'unassigned' || undefined }),
  })

  const { data: historyData, isLoading: historyLoading } = useQuery({
    queryKey: ['drawing-detail', historyDrawing?.id],
    queryFn: () => engineeringApi.getDrawing(historyDrawing!.id),
    enabled: !!historyDrawing,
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

  const columns: ColumnDef<Drawing>[] = [
    {
      id: 'drawing',
      header: 'Drawing',
      cell: ({ row: { original: r } }) => (
        <div>
          <p className="flex items-center gap-1.5 font-mono font-medium">
            {r.drawingNo}
            {r.isPrimary && <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" aria-label="Primary drawing" />}
          </p>
          <p className="text-xs text-muted-foreground">{typeLabel(r.drawingType)}{r.title ? ` • ${r.title}` : ''}</p>
        </div>
      ),
    },
    {
      id: 'item',
      header: 'Item',
      cell: ({ row: { original: r } }) => r.item ? (
        <button type="button" className="text-left hover:underline" onClick={() => navigate(`/master/items/${r.item!.id}`)}>
          <p className="font-mono text-sm">{r.item.code}</p>
          <p className="text-xs text-muted-foreground">{r.item.name}{r.item.customerName ? ` • ${r.item.customerName}` : ''}</p>
        </button>
      ) : <Badge variant="outline" className="border-amber-300 text-amber-700">Unassigned</Badge>,
    },
    {
      id: 'currentRev',
      header: 'Current Rev',
      cell: ({ row: { original: r } }) => (
        <div className="flex items-center gap-2">
          {r.currentRevision
            ? <Badge variant="outline" className="font-mono">{r.currentRevision}</Badge>
            : <span className="text-muted-foreground text-xs">No revision</span>}
          {r.currentRevisionData?.approvedAt
            ? <Badge variant="secondary" className="text-xs">Approved</Badge>
            : r.currentRevisionData && <span className="text-xs text-muted-foreground">Pending</span>}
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
        ) : <span className="text-xs text-muted-foreground">No file</span>
      },
    },
    {
      id: 'lastUpdated',
      header: 'Last Updated',
      cell: ({ row: { original: r } }) => (
        <span className="text-xs text-muted-foreground">{formatDate(r.currentRevisionData?.createdAt ?? r.createdAt)}</span>
      ),
    },
    {
      id: 'actions',
      header: '',
      cell: ({ row: { original: r } }) => (
        <div className="flex gap-1 justify-end">
          {r.currentRevisionData && !r.currentRevisionData.approvedAt && (
            <Button variant="outline" size="sm" onClick={() => approveMutation.mutate(r.currentRevisionData!.id)} disabled={approveMutation.isPending}>
              <CheckCircle className="h-3.5 w-3.5 mr-1 text-green-600" />Approve
            </Button>
          )}
          <Button variant="ghost" size="sm" onClick={() => setRevise(r)}><Upload className="h-3.5 w-3.5 mr-1" />New Rev</Button>
          {r.currentRevisionData?.filePath && (
            <Button variant="ghost" size="sm" onClick={() => setExtracting(r)}><Sparkles className="h-3.5 w-3.5 mr-1" />AI / Dimensions</Button>
          )}
          <Button variant="ghost" size="sm" onClick={() => setEditing(r)}><Pencil className="h-3.5 w-3.5 mr-1" />Edit</Button>
          <Button variant="ghost" size="sm" onClick={() => setHistoryDrawing(r)}><History className="h-3.5 w-3.5 mr-1" />Revisions</Button>
        </div>
      ),
    },
  ]

  return (
    <div>
      <PageHeader
        title="Drawings"
        description="Every drawing belongs to an item. Upload a drawing before creating its item, or add revisions when the customer sends a new one."
        breadcrumbs={[{ label: 'Engineering' }, { label: 'Drawings' }]}
        actions={<Button onClick={() => setUploadOpen(true)}><Upload className="mr-2 h-4 w-4" />Upload Drawing</Button>}
      />

      <Tabs value={tab} onValueChange={(v) => { setTab(v as 'all' | 'unassigned'); setPage(1) }} className="mb-4">
        <TabsList>
          <TabsTrigger value="all">All Drawings</TabsTrigger>
          <TabsTrigger value="unassigned">Unassigned</TabsTrigger>
        </TabsList>
      </Tabs>

      <DataTable
        columns={columns}
        data={data?.items ?? []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: Math.ceil(data.total / data.pageSize) } : undefined}
        onPageChange={setPage}
        searchable
        onSearch={setSearch}
        searchPlaceholder="Search by drawing no, title or item..."
      />

      <UploadDrawingDialog open={uploadOpen} onOpenChange={setUploadOpen} />
      <UploadDrawingDialog open={!!revise} onOpenChange={(o) => { if (!o) setRevise(null) }} reviseDrawing={revise} />
      <EditDrawingDialog drawing={editing} onOpenChange={(o) => { if (!o) setEditing(null) }} />

      {/* AI extraction: title block + dimensions, process plan, routing */}
      <Modal
        open={!!extracting}
        onOpenChange={(o) => { if (!o) setExtracting(null) }}
        title={`Drawing Analysis — ${extracting?.drawingNo ?? ''} Rev ${extracting?.currentRevision ?? ''}`}
        description={extracting?.item ? `${extracting.item.code} — ${extracting.item.name}` : 'Unassigned drawing: assign it to an item before creating a routing from the plan'}
        size="xl"
      >
        {extracting && <div className="max-h-[75vh] overflow-y-auto"><DrawingExtractionPanel drawing={extracting} /></div>}
      </Modal>

      {/* Revision History */}
      <Modal
        open={!!historyDrawing}
        onOpenChange={(o) => { if (!o) setHistoryDrawing(null) }}
        title={`Revision History — ${historyDrawing?.drawingNo ?? ''}`}
        description={historyDrawing?.item ? `${historyDrawing.item.code} — ${historyDrawing.item.name}` : 'Unassigned drawing'}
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
                  <div key={rev.id} className={`rounded-md border p-3 ${rev.isCurrent ? 'border-primary bg-primary/5' : ''}`}>
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Badge variant={rev.isCurrent ? 'default' : 'outline'} className="font-mono">{rev.revision}</Badge>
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
                          <Button variant="outline" size="sm" onClick={() => approveMutation.mutate(rev.id)} disabled={approveMutation.isPending}>
                            <CheckCircle className="h-3.5 w-3.5 mr-1 text-green-600" />Approve
                          </Button>
                        )}
                      </div>
                    </div>
                    {(rev.receivedDate || rev.customerRef) && (
                      <p className="text-xs text-muted-foreground mt-1">
                        {rev.receivedDate && `Received ${formatDate(rev.receivedDate)}`}
                        {rev.receivedDate && rev.customerRef && ' • '}
                        {rev.customerRef && `Ref ${rev.customerRef}`}
                      </p>
                    )}
                    {rev.changeNotes && <p className="text-xs text-muted-foreground mt-1">{rev.changeNotes}</p>}
                    <p className="text-xs text-muted-foreground mt-1">Uploaded {formatDateTime(rev.createdAt)}</p>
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
