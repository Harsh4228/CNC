/**
 * Drawings tab: the item's drawing FILES only — every drawing and every revision, with view / download,
 * primary / current, approval (Admin can revert it). Dimensions live in the Dimensions tab.
 */
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle, ChevronDown, ChevronRight, Download, Eye, FileText, Plus, Star, Upload } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { toast } from '@/components/ui/use-toast'
import { RevertButton, useEditMode } from '@/components/shared/EditMode'
import { engineeringApi } from '@/lib/api'
import { formatDate, getFileUrl } from '@/lib/utils'
import { UploadForm, type DrawingRow } from './DrawingExtractionPanel'

const errMsg = (e: any) => e?.response?.data?.message

function DrawingCard({ drawing, itemId }: { drawing: DrawingRow & { drawingType?: string | null }; itemId: string }) {
  const qc = useQueryClient()
  const { editing } = useEditMode()
  const [open, setOpen] = useState(!!drawing.isPrimary)
  const [newRevOpen, setNewRevOpen] = useState(false)

  const { data: detail } = useQuery({
    queryKey: ['drawing-detail', drawing.id],
    queryFn: () => engineeringApi.getDrawing(drawing.id),
    enabled: open,
  })
  const revisions: any[] = detail?.revisions ?? []

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['item-drawings', itemId] })
    qc.invalidateQueries({ queryKey: ['drawing-detail', drawing.id] })
    qc.invalidateQueries({ queryKey: ['item', itemId] })
    qc.invalidateQueries({ queryKey: ['drawing-conflicts', itemId] })
    qc.invalidateQueries({ queryKey: ['item-dimensions'] })
  }
  const onError = (e: any) => toast({ title: 'Error', description: errMsg(e), variant: 'destructive' })

  const primary = useMutation({
    mutationFn: () => engineeringApi.updateDrawing(drawing.id, { isPrimary: true }),
    onSuccess: () => { refresh(); toast({ title: 'Primary drawing changed', description: 'The routing is checked against this drawing from now on.' }) },
    onError,
  })
  const setCurrent = useMutation({
    mutationFn: (revId: string) => engineeringApi.setCurrentDrawingRevision(revId),
    onSuccess: () => { refresh(); toast({ title: 'Revision is now current' }) },
    onError,
  })
  const approve = useMutation({
    mutationFn: (revId: string) => engineeringApi.approveDrawingRevision(revId),
    onSuccess: () => { refresh(); toast({ title: 'Revision approved' }) },
    onError: (e: any) => toast({ title: 'Cannot approve', description: errMsg(e), variant: 'destructive' }),
  })
  const revert = useMutation({
    mutationFn: ({ revId, reason }: { revId: string; reason: string }) => engineeringApi.revertDrawingApproval(revId, reason),
    onSuccess: () => { refresh(); toast({ title: 'Approval reverted' }) },
    onError,
  })

  const current = drawing.currentRevisionData
  const currentUrl = getFileUrl(current?.filePath)
  return (
    <Card className={drawing.isPrimary ? 'border-amber-300' : ''}>
      <CardContent className="space-y-3 pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button type="button" className="flex items-center gap-2 text-left" onClick={() => setOpen(v => !v)}>
            {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
            <FileText className="h-5 w-5 text-muted-foreground" />
            <span>
              <span className="font-mono font-semibold">{drawing.drawingNo ?? 'Drawing'}</span>
              {drawing.title && <span className="ml-2 text-sm text-muted-foreground">{drawing.title}</span>}
            </span>
            {drawing.isPrimary && <Badge className="border-amber-200 bg-amber-100 text-amber-800"><Star className="mr-1 h-3 w-3" fill="currentColor" />Primary</Badge>}
            {drawing.drawingType && drawing.drawingType !== 'PART' && <Badge variant="outline" className="text-xs">{drawing.drawingType}</Badge>}
            {drawing.currentRevision && <Badge variant="outline" className="font-mono text-xs">Rev {drawing.currentRevision}</Badge>}
            {current && (current.approvedAt
              ? <Badge variant="success" className="text-xs">Approved</Badge>
              : <Badge variant="warning" className="text-xs">Pending approval</Badge>)}
          </button>
          <div className="flex flex-wrap gap-1.5">
            {currentUrl && (
              <a href={currentUrl} target="_blank" rel="noreferrer">
                <Button size="sm" variant="outline"><Eye className="mr-1 h-3.5 w-3.5" />View</Button>
              </a>
            )}
            {editing && !drawing.isPrimary && (
              <Button size="sm" variant="outline" disabled={primary.isPending}
                onClick={() => window.confirm(`Make ${drawing.drawingNo} the primary drawing? The routing and item are built for the primary drawing.`) && primary.mutate()}>
                <Star className="mr-1 h-3.5 w-3.5" />Make primary
              </Button>
            )}
            {editing && (
              <Button size="sm" variant="outline" onClick={() => setNewRevOpen(v => !v)}>
                <Upload className="mr-1 h-3.5 w-3.5" />New revision
              </Button>
            )}
          </div>
        </div>

        {newRevOpen && (
          <UploadForm itemId={itemId} drawingId={drawing.id} title={`New revision of ${drawing.drawingNo ?? 'this drawing'}`}
            defaultRevision="" onCancel={() => setNewRevOpen(false)} onDone={() => { setNewRevOpen(false); refresh() }} />
        )}

        {open && (
          <div className="overflow-x-auto rounded-md border">
            <table className="w-full text-sm">
              <thead><tr className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
                <th className="px-3 py-1.5 font-medium">Revision</th>
                <th className="px-3 py-1.5 font-medium">Uploaded</th>
                <th className="px-3 py-1.5 font-medium">Change notes</th>
                <th className="px-3 py-1.5 font-medium">Approval</th>
                <th className="px-3 py-1.5 font-medium text-right">File / actions</th>
              </tr></thead>
              <tbody className="divide-y">
                {revisions.length === 0 && (
                  <tr><td colSpan={5} className="px-3 py-3 text-center text-xs text-muted-foreground">Loading revisions…</td></tr>
                )}
                {revisions.map(r => {
                  const url = getFileUrl(r.filePath)
                  return (
                    <tr key={r.id} className={r.isCurrent ? 'bg-primary/5' : ''}>
                      <td className="px-3 py-2">
                        <span className="font-mono font-semibold">Rev {r.revision}</span>
                        {r.isCurrent && <Badge variant="outline" className="ml-2 text-[10px]">current</Badge>}
                      </td>
                      <td className="px-3 py-2 text-muted-foreground">{formatDate(r.createdAt)}</td>
                      <td className="px-3 py-2 text-muted-foreground">{r.changeNotes || '—'}</td>
                      <td className="px-3 py-2">
                        {r.approvedAt
                          ? <span className="inline-flex items-center gap-1 text-green-700"><CheckCircle className="h-3.5 w-3.5" />{formatDate(r.approvedAt)}</span>
                          : <span className="text-amber-700">Pending</span>}
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex flex-wrap justify-end gap-1.5">
                          {url && (
                            <a href={url} target="_blank" rel="noreferrer">
                              <Button size="sm" variant="ghost" className="h-7"><Download className="mr-1 h-3.5 w-3.5" />File</Button>
                            </a>
                          )}
                          {editing && !r.isCurrent && (
                            <Button size="sm" variant="outline" className="h-7" disabled={setCurrent.isPending}
                              onClick={() => window.confirm(`Make Rev ${r.revision} the current revision?`) && setCurrent.mutate(r.id)}>
                              Make current
                            </Button>
                          )}
                          {editing && !r.approvedAt && (
                            <Button size="sm" variant="outline" className="h-7" disabled={approve.isPending}
                              title="Needs every dimension verified (Dimensions tab)"
                              onClick={() => approve.mutate(r.id)}>
                              <CheckCircle className="mr-1 h-3.5 w-3.5 text-green-600" />Approve
                            </Button>
                          )}
                          {r.approvedAt && (
                            <RevertButton what="drawing approval" permission="engineering.revert" isPending={revert.isPending}
                              consequence={`Rev ${r.revision} goes back to "Pending approval". The item release and routing approval may need redoing.`}
                              onRevert={(reason) => revert.mutate({ revId: r.id, reason })} />
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

export function ItemDrawingFiles({ itemId }: { itemId: string }) {
  const { editing } = useEditMode()
  const [newOpen, setNewOpen] = useState(false)
  const { data: drawings = [], isLoading } = useQuery({
    queryKey: ['item-drawings', itemId],
    queryFn: () => engineeringApi.getDrawings({ itemId }),
    select: (d: any) => ((Array.isArray(d) ? d : d?.items ?? []) as (DrawingRow & { drawingType?: string | null })[])
      .slice().sort((a, b) => Number(!!b.isPrimary) - Number(!!a.isPrimary)),
  })

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-sm text-muted-foreground">
          {drawings.length ? `${drawings.length} drawing${drawings.length > 1 ? 's' : ''} — the primary one (★) drives the dimensions and routing.` : ''}
        </p>
        {editing && (
          <Button size="sm" onClick={() => setNewOpen(v => !v)}><Plus className="mr-1 h-3.5 w-3.5" />Upload drawing</Button>
        )}
      </div>

      {newOpen && (
        <UploadForm itemId={itemId} newDrawing title="New drawing for this item" defaultRevision="A"
          onCancel={() => setNewOpen(false)} onDone={() => setNewOpen(false)} />
      )}

      {isLoading && <p className="py-6 text-center text-sm text-muted-foreground">Loading drawings…</p>}
      {!isLoading && drawings.length === 0 && !newOpen && (
        <div className="flex flex-col items-center justify-center rounded-md border border-dashed py-10 text-muted-foreground">
          <FileText className="mb-2 h-8 w-8 opacity-40" />
          <p className="text-sm">No drawing uploaded yet.</p>
          <p className="text-xs">{editing ? 'Click "Upload drawing" — it is read automatically and the dimensions appear in the Dimensions tab.' : 'Click "Edit" at the top to upload one.'}</p>
        </div>
      )}
      {drawings.map(d => <DrawingCard key={d.id} drawing={d} itemId={itemId} />)}
    </div>
  )
}
