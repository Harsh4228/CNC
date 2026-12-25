import { usePermanentDelete } from '@/components/shared/PermanentDelete'
import { useState } from 'react'
import { useTableQuery } from '@/hooks/useTableQuery'
import { useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { Upload, CheckCircle, Download, History, Star, Sparkles, MoreHorizontal } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { DataTable } from '@/components/shared/DataTable'
import { Modal } from '@/components/shared/Modal'
import { UploadDrawingDialog, DRAWING_TYPES } from '@/components/shared/UploadDrawingDialog'
import { DrawingExtractionPanel } from '@/pages/master/DrawingExtractionPanel'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Tabs, TabsTrigger } from '@/components/ui/tabs'
import { ScrollTabs } from '@/components/engineering/ScrollTabs'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { toast } from '@/components/ui/use-toast'
import { engineeringApi } from '@/lib/api'
import { formatDate, formatDateTime, getFileUrl } from '@/lib/utils'
import type { Drawing } from '@/types'
import { apiMessage } from '@/lib/errors'

const typeLabel = (t: string) => DRAWING_TYPES.find(x => x.value === t)?.label.split(' ')[0] ?? t

export default function Drawings() {
  const del = usePermanentDelete('drawings', { document: true })
  const tableQuery = useTableQuery('pages-engineering-drawings')


  const qc = useQueryClient()
  const navigate = useNavigate()
  const [tab, setTab] = useState<'all' | 'unassigned'>('all')
  const [revise, setRevise] = useState<Drawing | null>(null)
  const [historyDrawing, setHistoryDrawing] = useState<Drawing | null>(null)
  const [extracting, setExtracting] = useState<Drawing | null>(null)

  const { data, isLoading , error: tableError0, refetch: retryTable0 } = useQuery({
    queryKey: ['drawings', tab, ...tableQuery.queryKey],
    queryFn: () => engineeringApi.getDrawings({ unassigned: tab === 'unassigned' || undefined, ...tableQuery.params }),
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
    onError: (e: unknown) => toast({ title: 'Error', description: apiMessage(e), variant: 'destructive' }),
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
      ), accessorFn: (record) => [record?.drawingNo, record?.isPrimary, record?.drawingType, record?.title].filter(value => value !== null && value !== undefined).join(' ')},
    {
      id: 'item',
      header: 'Item',
      cell: ({ row: { original: r } }) => r.item ? (
        <button type="button" className="text-left hover:underline" onClick={() => navigate(`/master/items/${r.item!.id}`)}>
          <p className="font-mono text-sm">{r.item.code}</p>
          <p className="text-xs text-muted-foreground">{r.item.name}{r.item.customerName ? ` • ${r.item.customerName}` : ''}</p>
        </button>
      ) : <Badge variant="outline" className="border-amber-300 text-amber-700">Unassigned</Badge>, accessorFn: (record) => [record?.item, record?.item?.code, record?.item?.name, record?.item?.customerName].filter(value => value !== null && value !== undefined).join(' ')},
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
      ), accessorFn: (record) => [record?.currentRevision, record?.currentRevisionData?.approvedAt, record?.currentRevisionData].filter(value => value !== null && value !== undefined).join(' ')},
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
      }, accessorFn: (record) => record?.currentRevisionData?.filePath},
    {
      id: 'lastUpdated',
      header: 'Last Updated',
      cell: ({ row: { original: r } }) => (
        <span className="text-xs text-muted-foreground">{formatDate(r.currentRevisionData?.createdAt ?? r.createdAt)}</span>
      ), accessorFn: (record) => [record?.currentRevisionData?.createdAt, record?.createdAt].filter(value => value !== null && value !== undefined).join(' ')},
    {
      id: 'actions',
      header: '',
      // Width of the row buttons next to the pencil: Approve (when the revision is not approved yet) + ⋯
      meta: { actionsWidth: 140 },
      cell: ({ row: { original: r } }) => (
        <div className="flex items-center gap-1">
          {r.currentRevisionData && !r.currentRevisionData.approvedAt && (
            <Button variant="outline" size="sm" onClick={() => approveMutation.mutate(r.currentRevisionData!.id)} disabled={approveMutation.isPending}>
              <CheckCircle className="h-3.5 w-3.5 mr-1 text-green-600" />Approve
            </Button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={`More actions for ${r.drawingNo}`}><MoreHorizontal className="h-4 w-4" /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => setRevise(r)}><Upload className="mr-2 h-4 w-4" />Upload new revision</DropdownMenuItem>
              {r.currentRevisionData?.filePath && (
                <DropdownMenuItem onSelect={() => setExtracting(r)}><Sparkles className="mr-2 h-4 w-4" />Read dimensions with AI</DropdownMenuItem>
              )}
              <DropdownMenuItem onSelect={() => setHistoryDrawing(r)}><History className="mr-2 h-4 w-4" />Revision history</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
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
        actions={<Button onClick={() => navigate('/engineering/drawings/new')}><Upload className="mr-2 h-4 w-4" />Upload drawing</Button>}
      />

      <Tabs value={tab} onValueChange={(v) => { setTab(v as 'all' | 'unassigned'); tableQuery.resetPage() }} className="mb-4">
        <ScrollTabs className="mb-0">
          <TabsTrigger value="all">All drawings</TabsTrigger>
          <TabsTrigger value="unassigned">Not linked to an item</TabsTrigger>
        </ScrollTabs>
      </Tabs>

      <DataTable onEdit={(r) => navigate(`/engineering/drawings/${r.id}/edit`)} error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<Drawing>(params => engineeringApi.getDrawings({ unassigned: tab === 'unassigned' || undefined, ...params }))}
        columns={columns}
        data={data?.items ?? []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: Math.ceil(data.total / data.pageSize) } : undefined}
        {...tableQuery.tableProps}
        searchable

        searchPlaceholder="Search by drawing no, title or item..."
       {...del.tableProps} toolbar={del.button}/>
      {del.dialog}

      <UploadDrawingDialog open={!!revise} onOpenChange={(o) => { if (!o) setRevise(null) }} reviseDrawing={revise} />

      {/* AI extraction: title block + dimensions, process plan, routing */}
      <Modal
        open={!!extracting}
        onOpenChange={(o) => { if (!o) setExtracting(null) }}
        title={`Drawing Analysis — ${extracting?.drawingNo ?? ''} Rev ${extracting?.currentRevision ?? ''}`}
        description={extracting?.item ? `${extracting.item.code} — ${extracting.item.name}` : 'Unassigned drawing: assign it to an item before creating a routing from the plan'}
        size="xl"
      >
        {extracting && <div className="max-h-[75vh] overflow-y-auto md:max-h-none md:overflow-visible"><DrawingExtractionPanel drawing={extracting} /></div>}
      </Modal>

      {/* Revision History */}
      <Modal
        open={!!historyDrawing}
        onOpenChange={(o) => { if (!o) setHistoryDrawing(null) }}
        title={`Revision History — ${historyDrawing?.drawingNo ?? ''}`}
        description={historyDrawing?.item ? `${historyDrawing.item.code} — ${historyDrawing.item.name}` : 'Unassigned drawing'}
      >
        {historyLoading ? (
          <MachineLoader label="Loading drawings..." />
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
