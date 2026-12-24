import { usePermissions } from '@/hooks/usePermissions'
/**
 * Drawings tab: the item's drawing PACKAGE — one row per finish-drawing revision with its 3D model and the casting /
 * forging drawing revision it is made from; approval (Admin can revert it); other documents. Dimensions: Dimensions tab.
 */
import { ColumnDef } from '@tanstack/react-table'
import { DataTable } from '@/components/shared/DataTable'
import { useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Box, CheckCircle, Download, Eye, FileText, Plus, Trash2, Upload } from 'lucide-react'
import { MODEL_3D_ACCEPT, nextRevision } from '@/components/shared/UploadDrawingDialog'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { toast } from '@/components/ui/use-toast'
import { RevertButton, useEditMode } from '@/components/shared/EditMode'
import { engineeringApi, masterApi } from '@/lib/api'
import { formatDate, getFileUrl } from '@/lib/utils'
import { UploadForm } from './DrawingExtractionPanel'
import { Modal } from '@/components/shared/Modal'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { FileViewer, ViewFileLink, type ViewSource } from '@/components/shared/FileViewer'
import { type Dialog, DrawingCard, FINISH_TYPES, type ItemDocument, LEGACY_DOC_TYPES, type PackageDrawing, type Revision, errMsg } from './drawingFiles/DrawingCard'
import { AddDocumentForm, CastingCheckPanel, CastingForRevision } from './drawingFiles/CastingParts'
import { AddPhotosButton, isImageFile } from '@/components/master/ItemPhotos'
import { ImageLightbox, PhotoThumb, type LightboxImage } from '@/components/shared/ImageLightbox'
import { confirmAction } from '@/lib/confirmAction'

/**
 * Drawings tab = the item's drawing PACKAGE, one row per finish-drawing revision: the finish drawing, its 3D model and
 * the casting / forging drawing revision it is made from (a new finish revision keeps the previous casting until it
 * changes). Other documents of the item are listed below. Buttons appear only in Edit mode.
 */
export function ItemDrawingFiles({ itemId }: { itemId: string }) {
  const { editing, requestEdit } = useEditMode()
  const canUpload = usePermissions().can('engineering.edit')
  const qc = useQueryClient()
  const [dialog, setDialog] = useState<Dialog | null>(null)
  // A casting drawing / revision just uploaded: read it and compare weight / material with the item
  const [castingCheck, setCastingCheck] = useState<{ revisionId: string; label: string } | null>(null)
  const [viewing, setViewing] = useState<ViewSource | null>(null)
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
  // Photos of the part (image files among the documents), main first as the API orders them; shown in the viewer on this page
  const photoImages: LightboxImage[] = documents.flatMap(d => {
    const url = isImageFile(d.filePath) ? getFileUrl(d.filePath) : null
    return url ? [{ id: d.id, url, name: d.name, isMain: !!d.isMain }] : []
  })
  const [photoIndex, setPhotoIndex] = useState<number | null>(null)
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
  const [deletingRev, setDeletingRev] = useState<{ id: string; label: string } | null>(null)
  const deleteRev = useMutation({
    mutationFn: (revId: string) => engineeringApi.deleteDrawingRevision(revId),
    onSuccess: (res) => { refresh(); setDeletingRev(null); toast({ title: res?.drawingDeleted ? 'Revision deleted — the drawing had no other revision, so it is removed too' : `Revision deleted${res?.currentRevision ? ` — Rev ${res.currentRevision} is current again` : ''}` }) },
    onError: (e: unknown) => { setDeletingRev(null); onError(e) },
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

  // Drawings, casting drawings and 3D models open in the viewer on this page (FileViewer), not in a new tab
  const link = (path: string | null | undefined, label: ReactNode, icon: ReactNode) => {
    const url = getFileUrl(path)
    return path && url ? <ViewFileLink path={path} url={url} label={label} icon={icon} onView={setViewing} /> : null
  }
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
            {/* No finish drawing yet: its upload button is in the box below, so there is one button for it */}
            {finish && <Button size="sm" onClick={() => setDialog({ type: 'revision' })}><Upload className="mr-1 h-3.5 w-3.5" />New revision</Button>}
            <Button size="sm" variant="outline" onClick={() => setDialog({ type: 'document' })}><Plus className="mr-1 h-3.5 w-3.5" />Add document</Button>
            <AddPhotosButton itemId={itemId} />
          </div>
        )}
      </div>

      {/* ── One row per finish revision: finish drawing · 3D model · casting drawing ── */}
      {!finish && (
        <div className="rounded-md border px-4 py-3 text-sm">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="font-medium">No finish drawing yet</p>
              <p className="text-muted-foreground">
                The machining drawing (PDF or image) with its number and revision. It becomes the item's primary drawing and is read for
                dimensions. Other files (photos, reports) go under "Add document"; the 3D model goes with the drawing's revision.
              </p>
            </div>
            {canUpload && (
              <Button size="sm" className="shrink-0" onClick={() => { if (!editing) requestEdit(); setDialog({ type: 'finish' }) }}>
                <Plus className="mr-1 h-3.5 w-3.5" />Upload finish drawing
              </Button>
            )}
          </div>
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
                  id: 'revision', header: "Revision", accessorFn: (r) => [r?.revision, r?.createdAt]?.filter(value => value !== null && value !== undefined)?.join(' '), cell: ({ row: tableRow }) => {
                      const r = tableRow.original;
                      return <div className="px-3 py-2.5"><span className="font-mono font-semibold">Rev {r.revision}</span>{r.isCurrent && <Badge variant="outline" className="ml-2 text-2xs">current</Badge>}<p className="text-xs text-muted-foreground">{formatDate(r.createdAt)}</p></div>;
                  }
              },
              {
                  id: 'filePath', header: "Finish drawing", accessorFn: (r) => r?.changeNotes, cell: ({ row: tableRow }) => {
                      const r = tableRow.original;
                      return <div className="px-3 py-2.5">{link(r.filePath, 'View', <Eye className="h-3.5 w-3.5"/>) ?? dash}{r.changeNotes && <p className="mt-0.5 max-w-xs text-xs text-muted-foreground">{r.changeNotes}</p>}</div>;
                  }
              },
              {
                  id: 'modelFilePath', header: "3D model", accessorFn: (r) => r?.modelFilePath ? 'Replace' : 'Attach', cell: ({ row: tableRow }) => {
                      const r = tableRow.original;
                      return <div className="px-3 py-2.5"><div className="flex flex-col items-start gap-1">
                                  {link(r.modelFilePath, 'View', <Box className="h-3.5 w-3.5"/>) ?? dash}
                                  {editing && (<label className="cursor-pointer text-xs text-primary hover:underline">
                                      {r.modelFilePath ? 'Replace' : 'Attach'}
                                      <input type="file" className="hidden" accept={MODEL_3D_ACCEPT} onChange={e => { const f = e.target.files?.[0]; if (f)
                              attachModel.mutate({ revId: r.id, file: f }); e.target.value = ''; }}/>
                                    </label>)}
                                </div></div>;
                  }
              },
              {
                  id: 'revision3', header: "Casting / forging drawing", accessorFn: (r) => { const cast = r?.castingRevisionId ? castingRevById?.get(r?.castingRevisionId) : undefined; return [cast?.revision, cast ? 'Change' : 'Add']?.filter(value => value !== null && value !== undefined)?.join(' '); }, cell: ({ row: tableRow }) => {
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
                                      {cast && (<button type="button" className="text-muted-foreground hover:underline" disabled={unlinkCasting.isPending} onClick={() => void confirmAction(`Rev ${r.revision} has no casting (bar stock)?`).then((ok) => ok && unlinkCasting.mutate(r.id))}>
                                          None
                                        </button>)}
                                    </span>)}
                                </div></div>;
                  }
              },
              {
                  id: 'approvedAt', header: "Status", accessorFn: (r) => r?.approvedAt, cell: ({ row: tableRow }) => {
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
                                    {!r.isCurrent && (<Button size="sm" variant="outline" className="h-7" disabled={setCurrent.isPending} onClick={() => void confirmAction(`Make Rev ${r.revision} the current revision? The item is then made to Rev ${r.revision}, with the routing kept for it (steps, tools, NC programs).`).then((ok) => ok && setCurrent.mutate(r.id))}>
                                        Make current
                                      </Button>)}
                                    {!r.approvedAt && (<Button size="sm" variant="outline" className="h-7" disabled={approve.isPending} title="Needs every dimension verified (Dimensions tab)" onClick={() => approve.mutate(r.id)}>
                                        <CheckCircle className="mr-1 h-3.5 w-3.5 text-green-600"/>Approve
                                      </Button>)}
                                    {!r.approvedAt && (<Button size="sm" variant="outline" className="h-7 text-destructive" title="Uploaded by mistake? Delete this revision"
                                      onClick={() => setDeletingRev({ id: r.id, label: `${finish?.drawingNo ?? ''} Rev ${r.revision}` })}>
                                        <Trash2 className="mr-1 h-3.5 w-3.5"/>Delete
                                      </Button>)}
                                    {r.approvedAt && (<RevertButton what="drawing approval" permission="engineering.revert" isPending={revert.isPending} consequence={`Rev ${r.revision} goes back to "Pending approval". The item release and routing approval may need redoing.`} onRevert={(reason) => revert.mutate({ revId: r.id, reason })}/>)}
                                  </div></div>;
                      }
                  } satisfies ColumnDef<NonNullable<typeof revisions>[number], unknown>] : [])
          ]} />
        </div>
      )}

      <FileViewer source={viewing} onClose={() => setViewing(null)} />
      <ConfirmDialog open={!!deletingRev} onOpenChange={o => { if (!o) setDeletingRev(null) }} variant="destructive"
        title={`Delete ${deletingRev?.label ?? ''}?`} confirmLabel="Delete revision" isLoading={deleteRev.isPending}
        description="The drawing file, its 3D model and every dimension read from it are deleted. The previous revision becomes current again; if this is the only revision, the drawing is removed from the item. This cannot be undone."
        onConfirm={() => deletingRev && deleteRev.mutate(deletingRev.id)} />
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
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">Other documents</h3>
        </div>
        {/* Photos of the part, as pictures (they are also listed below) */}
        {photoImages.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {photoImages.map((p, i) => (
              <button key={p.id} type="button" onClick={() => setPhotoIndex(i)} title={`${p.name} — click to see it large`} aria-label={`View ${p.name} large`}
                className="h-28 w-28 cursor-zoom-in overflow-hidden rounded-md border bg-muted/40 hover:ring-2 hover:ring-primary/40">
                <PhotoThumb src={p.url} alt={p.name} />
              </button>
            ))}
          </div>
        )}
        <ImageLightbox images={photoImages} index={photoIndex} onIndexChange={setPhotoIndex} onClose={() => setPhotoIndex(null)} />
        {documents.length === 0 && legacyDocs.length === 0 && <p className="text-sm text-muted-foreground">No documents.</p>}
        {documents.length > 0 && (
          <div className="overflow-x-auto rounded-md border">
            <DataTable<NonNullable<typeof documents>[number], unknown> error={tableReadError2 ? String(tableReadError2) : undefined} onRetry={() => { void retryReadTable2() }} tableId="pages-master-item-drawing-files-detail-3" data={documents ?? []} columns={[
                {
                    id: 'name', header: "Document", accessorFn: (doc) => doc?.name, cell: ({ row }) => {
                        const doc = row.original;
                        return <div className="px-3 py-2 font-medium">{doc.name}</div>;
                    }
                },
                {
                    id: 'refNo', header: "Reference", accessorFn: (doc) => doc?.refNo, cell: ({ row }) => {
                        const doc = row.original;
                        return <div className="px-3 py-2 font-mono text-xs">{doc.refNo || '—'}</div>;
                    }
                },
                {
                    id: 'createdAt', header: "Added", accessorFn: (doc) => doc?.createdAt, cell: ({ row }) => {
                        const doc = row.original;
                        return <div className="px-3 py-2 text-muted-foreground">{formatDate(doc.createdAt)}</div>;
                    }
                },
                {
                    id: 'notes', header: "Notes", accessorFn: (doc) => doc?.notes, cell: ({ row }) => {
                        const doc = row.original;
                        return <div className="px-3 py-2 text-xs text-muted-foreground">{doc.notes || '—'}</div>;
                    }
                },
                {
                    id: 'filePath', header: "File", accessorFn: (doc) => doc?.filePath, cell: ({ row }) => {
                        const doc = row.original;
                        return <div className="px-3 py-2"><div className="flex justify-end gap-3 text-sm">
                                    {link(doc.filePath, 'Open', <Download className="h-3.5 w-3.5"/>)}
                                    {editing && (<button type="button" className="text-destructive hover:underline" disabled={removeDoc.isPending} onClick={() => void confirmAction(`Remove "${doc.name}"?`).then((ok) => ok && removeDoc.mutate(doc.id))}>Remove</button>)}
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
