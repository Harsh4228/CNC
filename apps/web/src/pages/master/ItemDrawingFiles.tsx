import { ColumnDef } from '@tanstack/react-table'
import { DataTable } from '@/components/shared/DataTable'
/**
 * Drawings tab: the item's drawing PACKAGE — one row per finish-drawing revision with its 3D model and the casting /
 * forging drawing revision it is made from; approval (Admin can revert it); other documents. Dimensions: Dimensions tab.
 */
import { useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Box, CheckCircle, ChevronDown, ChevronRight, Download, Eye, FileText, Plus, Star, Upload } from 'lucide-react'
import { MODEL_3D_ACCEPT, nextRevision } from '@/components/shared/UploadDrawingDialog'
import { AiProgress } from '@/components/shared/AiProgress'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { findRawMaterial } from '@/lib/materialMatch'
import type { CastingReading } from '@/types'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { toast } from '@/components/ui/use-toast'
import { RevertButton, useEditMode } from '@/components/shared/EditMode'
import { engineeringApi, masterApi, runAiJob } from '@/lib/api'
import { formatDate, getFileUrl } from '@/lib/utils'
import { UploadForm, type DrawingRow, type PackageKind } from './DrawingExtractionPanel'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'

const errMsg = (e: any) => e?.response?.data?.message

/** One drawing of the package with its revision history (new revisions start from the tab's toolbar). */
function DrawingCard({ drawing, itemId, kind, unused }: {
  drawing: DrawingRow & { drawingType?: string | null }; itemId: string; kind: PackageKind
  /** A part drawing that is not the item's finish drawing: history only — no new revisions, can be removed */
  unused?: boolean
}) {
  const qc = useQueryClient()
  const { editing } = useEditMode()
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
    onSuccess: () => { refresh(); toast({ title: '3D model attached to the revision' }) },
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
              : <span className="text-[11px] text-muted-foreground">no 3D</span>)}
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
            {editing && !drawing.isPrimary && kind === 'FINISH' && (
              <Button size="sm" variant="outline" disabled={primary.isPending}
                onClick={() => window.confirm(`Make ${drawing.drawingNo} the primary drawing? The routing and item are built for the primary drawing.`) && primary.mutate()}>
                <Star className="mr-1 h-3.5 w-3.5" />Make primary
              </Button>
            )}
            {editing && unused && (
              <Button size="sm" variant="outline" className="text-destructive" disabled={unlink.isPending}
                onClick={() => window.confirm(`Remove ${drawing.drawingNo} from this item? It moves to "Unassigned" drawings (nothing is deleted).`) && unlink.mutate()}>
                Remove from item
              </Button>
            )}
          </div>
        </div>


        {open && (
          <div className="overflow-x-auto rounded-md border">
            <DataTable<NonNullable<typeof revisions>[number], unknown> error={tableReadError0 ? String(tableReadError0) : undefined} onRetry={() => { void retryReadTable0() }} tableId={`item-drawing-revisions-${kind}`} data={revisions ?? []} columns={[
                {
                    id: 'revision', header: "Revision", accessorFn: (r, index) => [r?.revision, r?.isCurrent && <Badge variant="outline" className="ml-2 text-[10px]">current</Badge>]?.filter(value => value !== null && value !== undefined)?.join(' '), cell: ({ row: tableRow }) => {
                        const r = tableRow.original;
                        return <div className="px-3 py-2"><span className="font-mono font-semibold">Rev {r.revision}</span>{r.isCurrent && <Badge variant="outline" className="ml-2 text-[10px]">current</Badge>}</div>;
                    }
                },
                {
                    id: 'createdAt', header: "Uploaded", accessorFn: (r, index) => r?.createdAt, cell: ({ row: tableRow }) => {
                        const r = tableRow.original;
                        return <div className="px-3 py-2 text-muted-foreground">{formatDate(r.createdAt)}</div>;
                    }, meta: { filterType: 'number' }
                },
                {
                    id: 'changeNotes', header: "Change notes", accessorFn: (r, index) => r?.changeNotes, cell: ({ row: tableRow }) => {
                        const r = tableRow.original;
                        return <div className="px-3 py-2 text-muted-foreground">{r.changeNotes || '—'}</div>;
                    }
                },
                {
                    id: 'approvedAt', header: "Approval", accessorFn: (r, index) => r?.approvedAt, cell: ({ row: tableRow }) => {
                        const r = tableRow.original;
                        return <div className="px-3 py-2">{r.approvedAt
                                ? <span className="inline-flex items-center gap-1 text-green-700"><CheckCircle className="h-3.5 w-3.5"/>{formatDate(r.approvedAt)}</span>
                                : <span className="text-amber-700">Pending</span>}</div>;
                    }
                },
                {
                    id: 'modelFilePath', header: "File / actions", accessorFn: (r, index) => [r?.modelFilePath && (<a href={getFileUrl(r?.modelFilePath) ?? undefined} target="_blank" rel="noreferrer">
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
                                      {editing && (<label className="inline-flex h-7 cursor-pointer items-center rounded-md border px-2 text-xs hover:bg-muted">
                                          <Box className="mr-1 h-3.5 w-3.5"/>{r.modelFilePath ? 'Replace 3D' : 'Attach 3D'}
                                          <input type="file" className="hidden" accept={MODEL_3D_ACCEPT} onChange={e => { const f = e.target.files?.[0]; if (f)
                                attachModel.mutate({ revId: r.id, file: f }); e.target.value = ''; }}/>
                                        </label>)}
                                      {editing && !r.isCurrent && (<Button size="sm" variant="outline" className="h-7" disabled={setCurrent.isPending} onClick={() => window.confirm(`Make Rev ${r.revision} the current revision?`) && setCurrent.mutate(r.id)}>
                                          Make current
                                        </Button>)}
                                      {editing && !r.approvedAt && (<Button size="sm" variant="outline" className="h-7" disabled={approve.isPending} title="Needs every dimension verified (Dimensions tab)" onClick={() => approve.mutate(r.id)}>
                                          <CheckCircle className="mr-1 h-3.5 w-3.5 text-green-600"/>Approve
                                        </Button>)}
                                      {r.approvedAt && (<RevertButton what="drawing approval" permission="engineering.revert" isPending={revert.isPending} consequence={`Rev ${r.revision} goes back to "Pending approval". The item release and routing approval may need redoing.`} onRevert={(reason) => revert.mutate({ revId: r.id, reason })}/>)}
                                    </div></div>;
                    }
                }
            ]} />
          </div>
        )}
      </CardContent>
    </Card>
  )
}

/** Drawing types of each part of the item's drawing package */
const FINISH_TYPES = ['PART', 'ASSEMBLY']
const LEGACY_DOC_TYPES = ['PROCESS', 'INSPECTION', 'MODEL_3D']
type PackageDrawing = DrawingRow & { drawingType?: string | null }
type ItemDocument = { id: string; name: string; refNo: string | null; filePath: string; fileName: string | null; notes: string | null; createdAt: string }
type Revision = {
  id: string; revision: string; filePath: string | null; modelFilePath: string | null; castingRevisionId: string | null
  changeNotes: string | null; approvedAt: string | null; isCurrent: boolean; createdAt: string
}

/** What the toolbar / a row opened */
type Dialog =
  | { type: 'revision' } | { type: 'finish' } | { type: 'document' }
  | { type: 'casting'; finishRev: Revision }

/**
 * Drawings tab = the item's drawing PACKAGE, one row per finish-drawing revision: the finish drawing, its 3D model and
 * the casting / forging drawing revision it is made from (a new finish revision keeps the previous casting until it
 * changes). Other documents of the item are listed below. Buttons appear only in Edit mode.
 */
export function ItemDrawingFiles({ itemId }: { itemId: string }) {
  const { editing } = useEditMode()
  const qc = useQueryClient()
  const [dialog, setDialog] = useState<Dialog | null>(null)
  // A casting drawing / revision just uploaded: read it and compare weight / material with the item
  const [castingCheck, setCastingCheck] = useState<{ revisionId: string; label: string } | null>(null)
  const close = () => setDialog(null)

  const { data: drawings = [], isLoading } = useQuery({
    queryKey: ['item-drawings', itemId],
    queryFn: () => engineeringApi.getDrawings({ itemId }),
    select: (d: any) => ((Array.isArray(d) ? d : d?.items ?? []) as PackageDrawing[])
      .slice().sort((a, b) => Number(!!b.isPrimary) - Number(!!a.isPrimary)),
  })
  const finishAll = drawings.filter(d => FINISH_TYPES.includes(d.drawingType ?? 'PART'))
  const finish = finishAll.find(d => d.isPrimary) ?? null
  const unusedFinish = finishAll.filter(d => d !== finish)
  const castingAll = drawings.filter(d => d.drawingType === 'CASTING')
  const castingDrawing = castingAll[0] ?? null
  // Extra casting drawings (old data): listed with the unused drawings
  const extraCastings = castingAll.slice(1)
  const legacyDocs = drawings.filter(d => LEGACY_DOC_TYPES.includes(d.drawingType ?? ''))

  const { data: finishDetail , error: tableReadError1, refetch: retryReadTable1 } = useQuery({
    queryKey: ['drawing-detail', finish?.id],
    queryFn: () => engineeringApi.getDrawing(finish!.id),
    enabled: !!finish,
  })
  const { data: castingDetail } = useQuery({
    queryKey: ['drawing-detail', castingDrawing?.id],
    queryFn: () => engineeringApi.getDrawing(castingDrawing!.id),
    enabled: !!castingDrawing,
  })
  const { data: documents = [] , error: tableReadError2, refetch: retryReadTable2 } = useQuery<ItemDocument[]>({
    queryKey: ['item-documents', itemId],
    queryFn: () => masterApi.getItemDocuments(itemId),
  })
  const revisions: Revision[] = finishDetail?.revisions ?? []
  const castingRevs: Revision[] = castingDetail?.revisions ?? []
  const castingRevById = new Map(castingRevs.map(r => [r.id, r]))
  const currentCasting = castingRevs.find(r => r.isCurrent) ?? null

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['item-drawings', itemId] })
    qc.invalidateQueries({ queryKey: ['drawing-detail'] })
    qc.invalidateQueries({ queryKey: ['item', itemId] })
    qc.invalidateQueries({ queryKey: ['drawing-conflicts', itemId] })
    qc.invalidateQueries({ queryKey: ['item-dimensions'] })
  }
  const onError = (e: any) => toast({ title: 'Error', description: errMsg(e), variant: 'destructive' })
  const attachModel = useMutation({
    mutationFn: ({ revId, file }: { revId: string; file: File }) => engineeringApi.uploadRevisionModel(revId, file),
    onSuccess: () => { refresh(); toast({ title: '3D model attached to the revision' }) },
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
  const unlinkCasting = useMutation({
    mutationFn: (revId: string) => engineeringApi.setRevisionCasting(revId, null),
    onSuccess: () => { refresh(); toast({ title: 'Casting removed from this revision' }) },
    onError,
  })
  const removeDoc = useMutation({
    mutationFn: (docId: string) => masterApi.deleteItemDocument(itemId, docId),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['item-documents', itemId] }); toast({ title: 'Document removed' }) },
    onError,
  })

  const link = (path: string | null | undefined, label: ReactNode, icon: ReactNode) => path
    ? <a href={getFileUrl(path) ?? undefined} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">{icon}{label}</a>
    : null
  const dash = <span className="text-muted-foreground">—</span>

  if (isLoading) return <MachineLoader label="Loading drawings..." size="sm" />

  return (
    <div className="space-y-6">
      {/* ── Header + toolbar (buttons only in Edit mode) ── */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold">Drawing package</h3>
          <p className="text-sm text-muted-foreground">
            {finish
              ? <>Finish drawing <span className="font-mono font-medium text-foreground">{finish.drawingNo}</span>{finish.title ? ` — ${finish.title}` : ''}</>
              : 'No finish drawing yet'}
          </p>
        </div>
        {editing && (
          <div className="flex flex-wrap gap-2">
            {finish
              ? <Button size="sm" onClick={() => setDialog({ type: 'revision' })}><Upload className="mr-1 h-3.5 w-3.5" />New revision</Button>
              : <Button size="sm" onClick={() => setDialog({ type: 'finish' })}><Plus className="mr-1 h-3.5 w-3.5" />Upload finish drawing</Button>}
            <Button size="sm" variant="outline" onClick={() => setDialog({ type: 'document' })}><Plus className="mr-1 h-3.5 w-3.5" />Add document</Button>
          </div>
        )}
      </div>

      {/* ── One row per finish revision: finish drawing · 3D model · casting drawing ── */}
      {!finish && (
        <div className="rounded-md border px-4 py-3 text-sm">
          <p className="font-medium">No finish drawing yet</p>
          <p className="text-muted-foreground">
            {editing ? 'Use "Upload finish drawing" — it becomes the item\'s primary drawing and is read for dimensions.' : 'Click "Edit" at the top to upload it.'}
          </p>
          {castingDrawing && (
            <p className="mt-2 flex flex-wrap items-center gap-2">
              <span className="text-muted-foreground">Casting / forging drawing:</span>
              {link(castingDrawing.currentRevisionData?.filePath, <><span className="font-mono">{castingDrawing.drawingNo}</span> Rev {castingDrawing.currentRevision ?? '—'}</>, <FileText className="h-3.5 w-3.5" />)
                ?? <span><span className="font-mono">{castingDrawing.drawingNo}</span> Rev {castingDrawing.currentRevision ?? '—'}</span>}
              <span className="text-xs text-muted-foreground">— linked to the finish drawing when you upload it</span>
            </p>
          )}
        </div>
      )}

      {finish && (
        <div className="overflow-x-auto rounded-md border">
          <DataTable<NonNullable<typeof revisions>[number], unknown> error={tableReadError1 ? String(tableReadError1) : undefined} onRetry={() => { void retryReadTable1() }} tableId="pages-master-item-drawing-files-detail-revisions" data={revisions ?? []} columns={[
              {
                  id: 'revision', header: "Revision", accessorFn: (r, index) => [r?.revision, r?.createdAt]?.filter(value => value !== null && value !== undefined)?.join(' '), cell: ({ row: tableRow }) => {
                      const r = tableRow.original;
                      return <div className="px-3 py-2.5"><span className="font-mono font-semibold">Rev {r.revision}</span>{r.isCurrent && <Badge variant="outline" className="ml-2 text-[10px]">current</Badge>}<p className="text-xs text-muted-foreground">{formatDate(r.createdAt)}</p></div>;
                  }
              },
              {
                  id: 'filePath', header: "Finish drawing", accessorFn: (r, index) => r?.changeNotes, cell: ({ row: tableRow }) => {
                      const r = tableRow.original;
                      return <div className="px-3 py-2.5">{link(r.filePath, 'View', <Eye className="h-3.5 w-3.5"/>) ?? dash}{r.changeNotes && <p className="mt-0.5 max-w-xs text-xs text-muted-foreground">{r.changeNotes}</p>}</div>;
                  }
              },
              {
                  id: 'modelFilePath', header: "3D model", accessorFn: (r, index) => r?.modelFilePath ? 'Replace' : 'Attach', cell: ({ row: tableRow }) => {
                      const r = tableRow.original;
                      return <div className="px-3 py-2.5"><div className="flex flex-col items-start gap-1">
                                  {link(r.modelFilePath, 'Download', <Box className="h-3.5 w-3.5"/>) ?? dash}
                                  {editing && (<label className="cursor-pointer text-xs text-primary hover:underline">
                                      {r.modelFilePath ? 'Replace' : 'Attach'}
                                      <input type="file" className="hidden" accept={MODEL_3D_ACCEPT} onChange={e => { const f = e.target.files?.[0]; if (f)
                              attachModel.mutate({ revId: r.id, file: f }); e.target.value = ''; }}/>
                                    </label>)}
                                </div></div>;
                  }
              },
              {
                  id: 'revision3', header: "Casting / forging drawing", accessorFn: (r, index) => { const cast = r?.castingRevisionId ? castingRevById?.get(r?.castingRevisionId) : undefined; return [cast?.revision, cast ? 'Change' : 'Add']?.filter(value => value !== null && value !== undefined)?.join(' '); }, cell: ({ row: tableRow }) => {
                      const r = tableRow.original;
                      const cast = r.castingRevisionId ? castingRevById.get(r.castingRevisionId) : undefined;
                      return <div className="px-3 py-2.5"><div className="flex flex-col items-start gap-1">
                                  {cast && castingDrawing
                              ? link(cast.filePath, <><span className="font-mono">{castingDrawing.drawingNo}</span> Rev {cast.revision}</>, <FileText className="h-3.5 w-3.5"/>)
                                  ?? <span><span className="font-mono">{castingDrawing.drawingNo}</span> Rev {cast.revision}</span>
                              : dash}
                                  {editing && (<span className="flex gap-2 text-xs">
                                      <button type="button" className="text-primary hover:underline" onClick={() => setDialog({ type: 'casting', finishRev: r })}>
                                        {cast ? 'Change' : 'Add'}
                                      </button>
                                      {cast && (<button type="button" className="text-muted-foreground hover:underline" disabled={unlinkCasting.isPending} onClick={() => window.confirm(`Rev ${r.revision} has no casting (bar stock)?`) && unlinkCasting.mutate(r.id)}>
                                          None
                                        </button>)}
                                    </span>)}
                                </div></div>;
                  }
              },
              {
                  id: 'approvedAt', header: "Status", accessorFn: (r, index) => r?.approvedAt, cell: ({ row: tableRow }) => {
                      const r = tableRow.original;
                      return <div className="px-3 py-2.5">{r.approvedAt
                              ? <span className="inline-flex items-center gap-1 text-green-700"><CheckCircle className="h-3.5 w-3.5"/>Approved {formatDate(r.approvedAt)}</span>
                              : r.isCurrent ? <span className="text-amber-700">Pending approval</span> : <span className="text-muted-foreground">Not approved</span>}{!r.isCurrent && <p className="text-xs text-muted-foreground">Superseded</p>}</div>;
                  }
              },
              ...(editing ? [{
                      id: 'actions55', header: "Actions", enableSorting: false, enableColumnFilter: false, cell: ({ row: tableRow }) => {
                          const r = tableRow.original;
                          return <div className="px-3 py-2.5"><div className="flex flex-wrap justify-end gap-1.5">
                                    {!r.isCurrent && (<Button size="sm" variant="outline" className="h-7" disabled={setCurrent.isPending} onClick={() => window.confirm(`Make Rev ${r.revision} the current revision?`) && setCurrent.mutate(r.id)}>
                                        Make current
                                      </Button>)}
                                    {!r.approvedAt && (<Button size="sm" variant="outline" className="h-7" disabled={approve.isPending} title="Needs every dimension verified (Dimensions tab)" onClick={() => approve.mutate(r.id)}>
                                        <CheckCircle className="mr-1 h-3.5 w-3.5 text-green-600"/>Approve
                                      </Button>)}
                                    {r.approvedAt && (<RevertButton what="drawing approval" permission="engineering.revert" isPending={revert.isPending} consequence={`Rev ${r.revision} goes back to "Pending approval". The item release and routing approval may need redoing.`} onRevert={(reason) => revert.mutate({ revId: r.id, reason })}/>)}
                                  </div></div>;
                      }
                  } satisfies ColumnDef<NonNullable<typeof revisions>[number], unknown>] : [])
          ]} />
        </div>
      )}

      {castingCheck && (
        <CastingCheckPanel itemId={itemId} revisionId={castingCheck.revisionId} label={castingCheck.label} onClose={() => setCastingCheck(null)} />
      )}

      {(unusedFinish.length > 0 || extraCastings.length > 0) && (
        <details className="rounded-md border bg-muted/20 px-3 py-2">
          <summary className="cursor-pointer text-sm text-muted-foreground">Other drawings on this item — not used ({unusedFinish.length + extraCastings.length})</summary>
          <p className="mt-2 text-xs text-muted-foreground">
            Separate drawings (another number), not revisions of the package's drawings. Make a part drawing primary to use it
            instead, or remove a drawing from the item if it was attached by mistake.
          </p>
          <div className="mt-2 space-y-2">
            {unusedFinish.map(d => <DrawingCard key={d.id} drawing={d} itemId={itemId} kind="FINISH" unused />)}
            {extraCastings.map(d => <DrawingCard key={d.id} drawing={d} itemId={itemId} kind="CASTING" unused />)}
          </div>
        </details>
      )}

      {/* ── Other documents of the item (not drawings) ── */}
      <div className="space-y-2">
        <h3 className="text-sm font-semibold">Other documents</h3>
        {documents.length === 0 && legacyDocs.length === 0 && <p className="text-sm text-muted-foreground">No documents.</p>}
        {documents.length > 0 && (
          <div className="overflow-x-auto rounded-md border">
            <DataTable<NonNullable<typeof documents>[number], unknown> error={tableReadError2 ? String(tableReadError2) : undefined} onRetry={() => { void retryReadTable2() }} tableId="pages-master-item-drawing-files-detail-3" data={documents ?? []} columns={[
                {
                    id: 'name', header: "Document", accessorFn: (doc, index) => doc?.name, cell: ({ row }) => {
                        const doc = row.original;
                        return <div className="px-3 py-2 font-medium">{doc.name}</div>;
                    }
                },
                {
                    id: 'refNo', header: "Reference", accessorFn: (doc, index) => doc?.refNo, cell: ({ row }) => {
                        const doc = row.original;
                        return <div className="px-3 py-2 font-mono text-xs">{doc.refNo || '—'}</div>;
                    }
                },
                {
                    id: 'createdAt', header: "Added", accessorFn: (doc, index) => doc?.createdAt, cell: ({ row }) => {
                        const doc = row.original;
                        return <div className="px-3 py-2 text-muted-foreground">{formatDate(doc.createdAt)}</div>;
                    }
                },
                {
                    id: 'notes', header: "Notes", accessorFn: (doc, index) => doc?.notes, cell: ({ row }) => {
                        const doc = row.original;
                        return <div className="px-3 py-2 text-xs text-muted-foreground">{doc.notes || '—'}</div>;
                    }
                },
                {
                    id: 'filePath', header: "File", accessorFn: (doc) => doc?.filePath, cell: ({ row }) => {
                        const doc = row.original;
                        return <div className="px-3 py-2"><div className="flex justify-end gap-3 text-sm">
                                    {link(doc.filePath, 'Open', <Download className="h-3.5 w-3.5"/>)}
                                    {editing && (<button type="button" className="text-destructive hover:underline" disabled={removeDoc.isPending} onClick={() => window.confirm(`Remove "${doc.name}"?`) && removeDoc.mutate(doc.id)}>Remove</button>)}
                                  </div></div>;
                    }
                }
            ]} />
          </div>
        )}
        {legacyDocs.map(d => <DrawingCard key={d.id} drawing={d} itemId={itemId} kind="SPEC" />)}
      </div>

      {/* ── Dialogs ── */}
      <Modal open={dialog?.type === 'revision'} onOpenChange={(o) => { if (!o) close() }} size="lg"
        title={`New revision — ${finish?.drawingNo ?? ''}`}
        description="The drawing number stays; the new revision is read for dimensions and the routing is flagged for review.">
        {dialog?.type === 'revision' && finish && (
          <UploadForm inDialog itemId={itemId} drawingId={finish.id} kind="FINISH" title="New revision"
            revisionOf={{ drawingNo: finish.drawingNo, currentRevision: finish.currentRevision }}
            defaultRevision={nextRevision(finish.currentRevision)}
            casting={castingDrawing ? { id: castingDrawing.id, drawingNo: castingDrawing.drawingNo, currentRevision: castingDrawing.currentRevision, currentRevisionId: currentCasting?.id ?? castingDrawing.currentRevisionData?.id ?? null } : null}
            onCancel={close}
            onDone={(res) => {
              close()
              refresh()
              if (res?.castingRevisionId) setCastingCheck({ revisionId: res.castingRevisionId, label: res.castingLabel ?? 'Casting drawing' })
            }} />
        )}
      </Modal>
      <Modal open={dialog?.type === 'finish'} onOpenChange={(o) => { if (!o) close() }} size="lg" title="Upload finish (machining) drawing"
        description="It becomes the item's primary drawing and is read for dimensions.">
        {dialog?.type === 'finish' && (
          <UploadForm inDialog itemId={itemId} newDrawing kind="FINISH" title="Finish drawing" defaultRevision="A" onCancel={close}
            casting={castingDrawing ? { id: castingDrawing.id, drawingNo: castingDrawing.drawingNo, currentRevision: castingDrawing.currentRevision, currentRevisionId: currentCasting?.id ?? castingDrawing.currentRevisionData?.id ?? null } : null}
            onDone={(res) => {
              close()
              refresh()
              if (res?.castingRevisionId) setCastingCheck({ revisionId: res.castingRevisionId, label: res.castingLabel ?? 'Casting drawing' })
            }} />
        )}
      </Modal>
      <Modal open={dialog?.type === 'casting'} onOpenChange={(o) => { if (!o) close() }} size="lg"
        title={dialog?.type === 'casting' ? `Casting / forging drawing of Rev ${dialog.finishRev.revision}` : ''}
        description="The blank this revision is machined from. A new or revised casting drawing is read and compared with the item.">
        {dialog?.type === 'casting' && (
          <CastingForRevision itemId={itemId} finishRev={dialog.finishRev} castingDrawing={castingDrawing} castingRevs={castingRevs}
            onCancel={close}
            onDone={(uploaded) => { close(); refresh(); if (uploaded) setCastingCheck(uploaded) }} />
        )}
      </Modal>
      <Modal open={dialog?.type === 'document'} onOpenChange={(o) => { if (!o) close() }} size="md" title="Add document"
        description="Any file that belongs to this part — it does not need a drawing number.">
        {dialog?.type === 'document' && <AddDocumentForm itemId={itemId} onDone={close} />}
      </Modal>
    </div>
  )
}

/**
 * Sets the casting / forging drawing of one finish revision: an existing casting revision, a new revision of the
 * casting drawing, or the item's first casting drawing. Uploaded ones are passed back to be read and compared.
 */
function CastingForRevision({ itemId, finishRev, castingDrawing, castingRevs, onCancel, onDone }: {
  itemId: string; finishRev: Revision; castingDrawing: PackageDrawing | null; castingRevs: Revision[]
  onCancel: () => void; onDone: (uploaded: { revisionId: string; label: string } | null) => void
}) {
  const [mode, setMode] = useState<'EXISTING' | 'NEW_REV'>(castingRevs.length ? 'EXISTING' : 'NEW_REV')
  const [pick, setPick] = useState(finishRev.castingRevisionId ?? castingRevs.find(r => r.isCurrent)?.id ?? '')
  const linkTo = useMutation({
    mutationFn: (castingRevId: string) => engineeringApi.setRevisionCasting(finishRev.id, castingRevId),
    onError: (e: any) => toast({ title: 'Casting not linked', description: errMsg(e), variant: 'destructive' }),
  })
  const afterUpload = async (res: any) => {
    const castingRevId = res?.revision?.id
    if (!castingRevId) { onDone(null); return }
    await linkTo.mutateAsync(castingRevId).catch(() => undefined)
    toast({ title: `Rev ${finishRev.revision} is made from ${res?.drawingNo ?? 'the casting'} Rev ${res?.currentRevision ?? ''}` })
    onDone({ revisionId: castingRevId, label: `${res?.drawingNo ?? 'Casting'} Rev ${res?.currentRevision ?? ''}` })
  }

  if (!castingDrawing) {
    return (
      <UploadForm inDialog itemId={itemId} newDrawing kind="CASTING" drawingType="CASTING" defaultTitle="Casting drawing"
        title="Casting drawing" defaultRevision="A" onCancel={onCancel} onDone={afterUpload} />
    )
  }
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-x-5 gap-y-1.5 text-sm">
        <label className="flex items-center gap-1.5"><input type="radio" checked={mode === 'EXISTING'} onChange={() => setMode('EXISTING')} disabled={!castingRevs.length} />
          An existing revision of <span className="font-mono">{castingDrawing.drawingNo}</span></label>
        <label className="flex items-center gap-1.5"><input type="radio" checked={mode === 'NEW_REV'} onChange={() => setMode('NEW_REV')} />
          A new revision of <span className="font-mono">{castingDrawing.drawingNo}</span></label>
      </div>
      {mode === 'EXISTING' ? (
        <>
          <FormField label="Casting revision">
            <select className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={pick} onChange={e => setPick(e.target.value)}>
              {castingRevs.map(r => <option key={r.id} value={r.id}>Rev {r.revision}{r.isCurrent ? ' (current)' : ''} — {formatDate(r.createdAt)}</option>)}
            </select>
          </FormField>
          <div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={onCancel}>Cancel</Button>
            <Button size="sm" disabled={!pick || linkTo.isPending}
              onClick={async () => { await linkTo.mutateAsync(pick); toast({ title: `Casting linked to Rev ${finishRev.revision}` }); onDone(null) }}>
              Link to Rev {finishRev.revision}
            </Button>
          </div>
        </>
      ) : (
        <UploadForm inDialog itemId={itemId} drawingId={castingDrawing.id} kind="CASTING" title="New casting revision"
          revisionOf={{ drawingNo: castingDrawing.drawingNo, currentRevision: castingDrawing.currentRevision }}
          defaultRevision={nextRevision(castingDrawing.currentRevision)} onCancel={onCancel} onDone={afterUpload} />
      )}
    </div>
  )
}

/** Other document of the item: a name, an optional reference, the file and notes. */
function AddDocumentForm({ itemId, onDone }: { itemId: string; onDone: () => void }) {
  const qc = useQueryClient()
  const [name, setName] = useState('')
  const [refNo, setRefNo] = useState('')
  const [notes, setNotes] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const save = useMutation({
    mutationFn: () => {
      const fd = new FormData()
      fd.append('name', name.trim())
      if (refNo.trim()) fd.append('refNo', refNo.trim())
      if (notes.trim()) fd.append('notes', notes.trim())
      fd.append('file', file!)
      return masterApi.addItemDocument(itemId, fd)
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['item-documents', itemId] }); toast({ title: `"${name.trim()}" added` }); onDone() },
    onError: (e: any) => toast({ title: 'Could not add the document', description: errMsg(e), variant: 'destructive' }),
  })
  return (
    <div className="space-y-3">
      <FormField label="Document name" required hint="e.g. Material test certificate, Packing standard, Customer specification">
        <Input value={name} onChange={e => setName(e.target.value)} autoFocus />
      </FormField>
      <div className="grid grid-cols-2 gap-3">
        <FormField label="Reference no" hint="Spec / certificate no, revision… (optional)"><Input value={refNo} onChange={e => setRefNo(e.target.value)} /></FormField>
        <FormField label="File" required><Input type="file" onChange={e => setFile(e.target.files?.[0] ?? null)} /></FormField>
      </div>
      <FormField label="Notes"><Textarea rows={2} value={notes} onChange={e => setNotes(e.target.value)} /></FormField>
      <div className="flex justify-end gap-2">
        <Button variant="outline" size="sm" onClick={onDone}>Cancel</Button>
        <Button size="sm" disabled={!name.trim() || !file || save.isPending} onClick={() => save.mutate()}>
          {save.isPending ? 'Uploading…' : 'Add document'}
        </Button>
      </div>
    </div>
  )
}

/**
 * A casting revision was uploaded: the AI reads it and the item's input weight / raw material / description are
 * compared — each change is applied only when the user clicks it.
 */
function CastingCheckPanel({ itemId, revisionId, label, onClose }: { itemId: string; revisionId: string; label: string; onClose: () => void }) {
  const qc = useQueryClient()
  const [elapsed, setElapsed] = useState(0)
  const read = useQuery({
    queryKey: ['casting-reading', revisionId],
    queryFn: () => runAiJob<{ reading: CastingReading }>(() => engineeringApi.readCastingRevision(revisionId), setElapsed),
    retry: false,
    staleTime: Infinity,
  })
  const { data: item } = useQuery({ queryKey: ['item', itemId], queryFn: () => masterApi.getItem(itemId) })
  const r = read.data?.reading
  const update = useMutation({
    mutationFn: (data: Record<string, unknown>) => masterApi.updateItem(itemId, data),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['item', itemId] }); toast({ title: 'Item updated from the casting drawing' }) },
    onError: (e: any) => toast({ title: 'Could not update the item', description: errMsg(e), variant: 'destructive' }),
  })
  const applyMaterial = async () => {
    if (!r?.material) return
    const hit = await findRawMaterial(r.material, (item as any)?.itemType === 'JOB_WORK' ? 'CUSTOMER' : 'OWN').catch(() => null)
    if (!hit) { toast({ title: `No raw material for "${r.material}" in the material master`, description: 'Add it in Master → Materials.', variant: 'destructive' }); return }
    update.mutate({ rawMaterialId: hit.id, ...((item as any)?.materialSpec ? {} : { materialSpec: r.material }) })
  }
  const itemWeight = (item as any)?.stockWeightKg != null ? Number((item as any).stockWeightKg) : null
  const itemMaterial = (item as any)?.rawMaterial?.name ?? (item as any)?.materialSpec ?? null
  const requirements = r ? [r.heatTreatment && `Heat treatment: ${r.heatTreatment}`, ...r.tests.map(t => t.detail || t.test), ...r.notes].filter(Boolean) as string[] : []

  return (
    <div className="space-y-2 rounded-md border bg-muted/20 p-3 text-sm">
      <div className="flex items-center justify-between">
        <p className="font-medium">Casting drawing {label} — check the item</p>
        <Button size="sm" variant="ghost" className="h-7" onClick={onClose}>Close</Button>
      </div>
      {read.isLoading && <AiProgress label="Reading the casting drawing…" elapsedSec={elapsed} />}
      {read.isError && <p className="text-xs text-muted-foreground">Not read automatically ({errMsg(read.error) ?? 'AI unavailable'}). Check the input weight and raw material on the Details tab.</p>}
      {r && (
        <div className="divide-y rounded-md border bg-background px-3 text-xs">
          <div className="flex items-center justify-between gap-2 py-2">
            <span>
              <span className="text-muted-foreground">Weight: </span>
              item {itemWeight != null ? <b>{itemWeight} kg</b> : <i>not set</i>} → drawing {r.castingWeightKg != null ? <b>{r.castingWeightKg} kg</b> : <i>not found</i>}
              {r.castingWeightKg != null && !r.weightPrinted && <span className="text-amber-700"> (estimate)</span>}
            </span>
            {r.castingWeightKg != null && r.castingWeightKg !== itemWeight && (
              <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" disabled={update.isPending}
                onClick={() => update.mutate({ stockWeightKg: String(r.castingWeightKg), stockShape: r.kind === 'FORGING' ? 'FORGING' : 'CASTING' })}>
                Update input weight
              </Button>
            )}
          </div>
          <div className="flex items-center justify-between gap-2 py-2">
            <span><span className="text-muted-foreground">Material: </span>item {itemMaterial ? <b>{itemMaterial}</b> : <i>not set</i>} → drawing {r.material ? <b>{r.material}</b> : <i>not found</i>}</span>
            {r.material && <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" disabled={update.isPending} onClick={applyMaterial}>Set from material master</Button>}
          </div>
          {requirements.length > 0 && (
            <div className="flex items-center justify-between gap-2 py-2">
              <span><span className="text-muted-foreground">Requirements: </span>{requirements.join(' · ')}</span>
              <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" disabled={update.isPending}
                onClick={() => update.mutate({ description: [(item as any)?.description, `Casting: ${requirements.join(' · ')}`].filter(Boolean).join('\n').slice(0, 5000) })}>
                Add to description
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
