// One drawing of an item with its revisions.
import { DataTable } from '@/components/shared/DataTable'
import { DrawingQueriesPanel } from '@/components/engineering/DrawingQueriesPanel'
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Box, CheckCircle, ChevronDown, ChevronRight, Download, Eye, FileText, Star } from 'lucide-react'
import { MODEL_3D_ACCEPT } from '@/components/shared/UploadDrawingDialog'
import { modelUploadToast } from '@/lib/modelFiles'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { toast } from '@/components/ui/use-toast'
import { RevertButton } from '@/components/shared/EditMode'
import { useEditAction } from '@/components/shared/editModeContext'
import { usePermissions } from '@/hooks/usePermissions'
import { engineeringApi } from '@/lib/api'
import { formatDate, getFileUrl } from '@/lib/utils'
import { type DrawingRow, type PackageKind } from '../DrawingExtractionPanel'
import { apiMessage } from '@/lib/errors'
import { confirmAction } from '@/lib/confirmAction'

export const errMsg = (e: unknown) => apiMessage(e)

/** One drawing of the package with its revision history (new revisions start from the tab's toolbar). */
export function DrawingCard({ drawing, itemId, kind, unused }: {
  drawing: DrawingRow & { drawingType?: string | null }; itemId: string; kind: PackageKind
  /** A part drawing that is not the item's finish drawing: history only — no new revisions, can be removed */
  unused?: boolean
}) {
  const qc = useQueryClient()
  // Buttons show to everyone who may change drawings; in View mode a click switches to Edit mode first
  const canEdit = usePermissions().can('engineering.edit')
  const withEdit = useEditAction()
  const [open, setOpen] = useState(kind !== 'SPEC' && !unused)

  const { data: detail , error: tableReadError0, refetch: retryReadTable0 } = useQuery({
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
  const unlink = useMutation({
    mutationFn: () => engineeringApi.updateDrawing(drawing.id, { itemId: null }),
    onSuccess: () => { refresh(); toast({ title: `${drawing.drawingNo} removed from the item`, description: 'It is under Engineering → Drawings → Unassigned.' }) },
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
  const attachModel = useMutation({
    mutationFn: ({ revId, file }: { revId: string; file: File }) => engineeringApi.uploadRevisionModel(revId, file),
    onSuccess: (result) => { refresh(); toast(modelUploadToast(result)) },
    onError,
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
            {drawing.drawingType !== 'MODEL_3D' && (current?.modelFilePath
              ? <Badge variant="outline" className="text-xs"><Box className="mr-1 h-3 w-3" />3D</Badge>
              : <span className="text-2xs text-muted-foreground">no 3D</span>)}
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
            {canEdit && !drawing.isPrimary && kind === 'FINISH' && (
              <Button size="sm" variant="outline" disabled={primary.isPending}
                onClick={() => void confirmAction(`Make ${drawing.drawingNo} the primary drawing? The routing and item are built for the primary drawing.`).then((ok) => ok && withEdit(() => primary.mutate())())}>
                <Star className="mr-1 h-3.5 w-3.5" />Make primary
              </Button>
            )}
            {canEdit && unused && (
              <Button size="sm" variant="outline" className="text-destructive" disabled={unlink.isPending}
                onClick={() => void confirmAction(`Remove ${drawing.drawingNo} from this item? It moves to "Unassigned" drawings (nothing is deleted).`).then((ok) => ok && withEdit(() => unlink.mutate())())}>
                Remove from item
              </Button>
            )}
          </div>
        </div>


        {open && (
          <div className="overflow-x-auto rounded-md border">
            <DataTable<NonNullable<typeof revisions>[number], unknown> error={tableReadError0 ? String(tableReadError0) : undefined} onRetry={() => { void retryReadTable0() }} tableId={`item-drawing-revisions-${kind}`} data={revisions ?? []} columns={[
                {
                    id: 'revision', header: "Revision", accessorFn: (r) => [r?.revision, r?.isCurrent && <Badge variant="outline" className="ml-2 text-2xs">current</Badge>]?.filter(value => value !== null && value !== undefined)?.join(' '), cell: ({ row: tableRow }) => {
                        const r = tableRow.original;
                        return <div className="px-3 py-2"><span className="font-mono font-semibold">Rev {r.revision}</span>{r.isCurrent && <Badge variant="outline" className="ml-2 text-2xs">current</Badge>}</div>;
                    }
                },
                {
                    id: 'createdAt', header: "Uploaded", accessorFn: (r) => r?.createdAt, cell: ({ row: tableRow }) => {
                        const r = tableRow.original;
                        return <div className="px-3 py-2 text-muted-foreground">{formatDate(r.createdAt)}</div>;
                    }, meta: { filterType: 'number' }
                },
                {
                    id: 'changeNotes', header: "Change notes", accessorFn: (r) => r?.changeNotes, cell: ({ row: tableRow }) => {
                        const r = tableRow.original;
                        return <div className="px-3 py-2 text-muted-foreground">{r.changeNotes || '—'}</div>;
                    }
                },
                {
                    id: 'approvedAt', header: "Approval", accessorFn: (r) => r?.approvedAt, cell: ({ row: tableRow }) => {
                        const r = tableRow.original;
                        return <div className="px-3 py-2">{r.approvedAt
                                ? <span className="inline-flex items-center gap-1 text-green-700"><CheckCircle className="h-3.5 w-3.5"/>{formatDate(r.approvedAt)}</span>
                                : <span className="text-amber-700">Pending</span>}</div>;
                    }
                },
                {
                    id: 'modelFilePath', header: "File / actions", accessorFn: (r) => [r?.modelFilePath && (<a href={getFileUrl(r?.modelFilePath) ?? undefined} target="_blank" rel="noreferrer">
                                          <Button size="sm" variant="ghost" className="h-7"><Box className="mr-1 h-3.5 w-3.5"/>3D model</Button>
                                        </a>), r?.modelFilePath ? 'Replace 3D' : 'Attach 3D', r?.approvedAt && (<RevertButton what="drawing approval" permission="engineering?.revert" isPending={revert?.isPending} consequence={`Rev ${r?.revision} goes back to "Pending approval". The item release and routing approval may need redoing.`} onRevert={(reason) => revert?.mutate({ revId: r?.id, reason })}/>)]?.filter(value => value !== null && value !== undefined)?.join(' '), cell: ({ row: tableRow }) => {
                        const r = tableRow.original;
                        const url = getFileUrl(r.filePath);
                        return <div className="px-3 py-2"><div className="flex flex-wrap justify-end gap-1.5">
                                      {url && (<a href={url} target="_blank" rel="noreferrer">
                                          <Button size="sm" variant="ghost" className="h-7"><Download className="mr-1 h-3.5 w-3.5"/>File</Button>
                                        </a>)}
                                      {r.modelFilePath && (<a href={getFileUrl(r.modelFilePath) ?? undefined} target="_blank" rel="noreferrer">
                                          <Button size="sm" variant="ghost" className="h-7"><Box className="mr-1 h-3.5 w-3.5"/>3D model</Button>
                                        </a>)}
                                      {canEdit && (<label className="inline-flex h-7 cursor-pointer items-center rounded-md border px-2 text-xs hover:bg-muted">
                                          <Box className="mr-1 h-3.5 w-3.5"/>{r.modelFilePath ? 'Replace 3D' : 'Attach 3D'}
                                          <input type="file" className="hidden" accept={MODEL_3D_ACCEPT} onChange={e => { const f = e.target.files?.[0]; if (f)
                                withEdit(() => attachModel.mutate({ revId: r.id, file: f }))(); e.target.value = ''; }}/>
                                        </label>)}
                                      {canEdit && !r.isCurrent && (<Button size="sm" variant="outline" className="h-7" disabled={setCurrent.isPending} onClick={() => void confirmAction(`Make Rev ${r.revision} the current revision? The item is then made to Rev ${r.revision}, with the routing kept for it (steps, tools, NC programs).`).then((ok) => ok && withEdit(() => setCurrent.mutate(r.id))())}>
                                          Make current
                                        </Button>)}
                                      {canEdit && !r.approvedAt && (<Button size="sm" variant="outline" className="h-7" disabled={approve.isPending} title="Needs every dimension verified (Dimensions tab)" onClick={withEdit(() => approve.mutate(r.id))}>
                                          <CheckCircle className="mr-1 h-3.5 w-3.5 text-green-600"/>Approve
                                        </Button>)}
                                      {r.approvedAt && (<RevertButton what="drawing approval" permission="engineering.revert" isPending={revert.isPending} consequence={`Rev ${r.revision} goes back to "Pending approval". The item release and routing approval may need redoing.`} onRevert={(reason) => revert.mutate({ revId: r.id, reason })}/>)}
                                    </div></div>;
                    }
                }
            ]} />
          </div>
        )}
        {/* Questions to the customer on the current revision of the part drawing (open ones hold the routing approval) */}
        {open && kind === 'FINISH' && current?.id && <DrawingQueriesPanel revisionId={current.id} revision={drawing.currentRevision ?? ""} />}
      </CardContent>
    </Card>
  )
}

/** Drawing types of each part of the item's drawing package */
export const FINISH_TYPES = ['PART', 'ASSEMBLY']
export const LEGACY_DOC_TYPES = ['PROCESS', 'INSPECTION', 'MODEL_3D']
export type PackageDrawing = DrawingRow & { drawingType?: string | null }
export type ItemDocument = { id: string; name: string; refNo: string | null; filePath: string; fileName: string | null; notes: string | null; createdAt: string; isMain?: boolean }
export type Revision = {
  id: string; revision: string; filePath: string | null; modelFilePath: string | null; castingRevisionId: string | null
  changeNotes: string | null; approvedAt: string | null; isCurrent: boolean; createdAt: string
}

/** What the toolbar / a row opened */
export type Dialog =
  | { type: 'revision' } | { type: 'finish' } | { type: 'document' }
  | { type: 'casting'; finishRev: Revision }
