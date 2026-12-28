// Drawing row types and the upload + extract form.
import { useEffect, useState } from 'react'
import { MODEL_3D_ACCEPT, nextRevision } from '@/components/shared/UploadDrawingDialog'
import { modelUploadToast } from '@/lib/modelFiles'
import { useForm } from 'react-hook-form'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { masterApi } from '@/lib/api'
import { CircleDot, FileUp, Upload } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { FormField } from '@/components/shared/FormField'
import { AiProgress } from '@/components/shared/AiProgress'
import { toast } from '@/components/ui/use-toast'
import { engineeringApi, runAiJob } from '@/lib/api'
import { errMsg } from './helpers'
import { FileViewer, ViewChosenFile } from '@/components/shared/FileViewer'
import { BalloonedChip, BalloonedDrawingPicker, useCanUseBallooned, type BalloonedPick } from '@/components/shared/BalloonedDrawingPicker'

// ── Types ─────────────────────────────────────────────────────────────────────

export type UploadForm = {
  revision: string; changeNotes: string; file: FileList | null; drawingNo: string; title: string; model: FileList | null
  /** Optional with a finish drawing: the casting / forging drawing changed too (new revision, or a first one) */
  castingFile: FileList | null; castingNo: string; castingRevision: string
  /** Finish revision's casting: SAME as before, CHANGED (new casting revision), NONE (bar stock), ADD (first casting drawing) */
  castingMode: 'SAME' | 'CHANGED' | 'NONE' | 'ADD'
  /** A ballooned drawing used instead of a file (its revision id) */
  balloonedRevId?: string | null
}

/** The item's casting / forging drawing, if it has one (a finish revision can bring its new revision too) */
export type CastingRef = { id: string; drawingNo?: string | null; currentRevision?: string | null; currentRevisionId?: string | null } | null

/**
 * What the uploaded file is in the item's drawing package: the FINISH drawing is read for dimensions, a CASTING
 * drawing for weight / material (by the caller), a SPEC is only stored.
 */
export type PackageKind = 'FINISH' | 'CASTING' | 'SPEC'

export type DrawingRow = {
  id: string
  itemId: string | null
  currentRevision?: string | null
  drawingNo?: string | null
  title?: string | null
  isPrimary?: boolean
  item?: { name: string | null; code: string | null; drawingNo?: string | null } | null
  currentRevisionData?: {
    id: string
    filePath: string | null
    /** 3D model of this revision */
    modelFilePath?: string | null
    changeNotes: string | null
    approvedAt: string | null
    createdAt: string
  } | null
}

// ── Upload + extract (shared by first upload and new revisions) ──────────────

/**
 * Upload through the single drawing endpoint, then read the new revision.
 * `drawingId` → a new revision of that drawing; otherwise a new drawing for this item (drawing no required).
 */
function useUploadAndExtract(itemId: string | null, target: { drawingId?: string; newDrawing?: boolean; drawingType?: string; kind: PackageKind; casting?: CastingRef }, onDone?: (res: any) => void) {
  const qc = useQueryClient()
  const [elapsed, setElapsed] = useState(0)
  const [phase, setPhase] = useState<'idle' | 'uploading' | 'extracting'>('idle')

  const mutation = useMutation({
    mutationFn: async (form: UploadForm) => {
      const ballooned = !!form.balloonedRevId
      const file = form.file?.[0]
      if (!file && !ballooned) throw new Error('Choose the drawing file')
      setPhase('uploading')
      let uploaded: any
      let revisionId: string | undefined
      if (ballooned && itemId) {
        // From the Ballooning module: the file, dimensions and balloons move over as they are
        const taken = await engineeringApi.adoptBallooned({
          revisionId: form.balloonedRevId!, itemId, ...(target.drawingId ? { drawingId: target.drawingId } : {}),
          revision: form.revision.trim(), ...(form.changeNotes ? { changeNotes: form.changeNotes } : {}),
        })
        uploaded = { id: taken.drawingId, revisions: [] }
        revisionId = taken.revisionId
        qc.invalidateQueries({ queryKey: ['ballooning-list'] })
        qc.invalidateQueries({ queryKey: ['ballooned-picker'] })
      } else {
        const fd = new FormData()
        if (itemId) fd.append('itemId', itemId)
        fd.append('revision', form.revision)
        if (form.changeNotes) fd.append('changeNotes', form.changeNotes)
        if (target.drawingId) {
          fd.append('isRevision', 'true')
          fd.append('drawingId', target.drawingId)
        } else {
          if (!form.drawingNo?.trim()) throw new Error('Enter the drawing no')
          fd.append('drawingNo', form.drawingNo.trim())
          if (form.title) fd.append('title', form.title)
          if (target.drawingType) fd.append('drawingType', target.drawingType)
        }
        fd.append('file', file!)
        // Returns the drawing with its revisions (newest first); the uploaded one is current
        uploaded = await engineeringApi.uploadDrawing(fd)
        revisionId = (uploaded.revisions ?? []).find((r: any) => r.isCurrent)?.id
      }
      qc.invalidateQueries({ queryKey: ['item-drawings', itemId] })
      // The 3D model of this same revision (same number and revision letter)
      const model = form.model?.[0]
      if (model && revisionId) {
        try {
          const said = modelUploadToast(await engineeringApi.uploadRevisionModel(revisionId, model))
          if (said.variant) toast(said)
        } catch (e: any) {
          toast({ title: '3D model not attached', description: `${errMsg(e) ?? ''} — attach it on the revision row`, variant: 'destructive' })
        }
      }
      // The casting / forging drawing changed with it: its new revision (number fixed), or a first casting drawing
      let castingRevisionId: string | undefined
      let castingLabel: string | undefined
      const castingFile = form.castingFile?.[0]
      const mode = target.kind === 'FINISH' && target.casting !== undefined ? form.castingMode : undefined
      if (castingFile && (mode === 'CHANGED' || mode === 'ADD')) {
        const cfd = new FormData()
        if (itemId) cfd.append('itemId', itemId)
        cfd.append('file', castingFile)
        cfd.append('revision', form.castingRevision?.trim() || nextRevision(target.casting?.currentRevision) || 'A')
        if (form.changeNotes) cfd.append('changeNotes', form.changeNotes)
        if (target.casting) {
          cfd.append('isRevision', 'true')
          cfd.append('drawingId', target.casting.id)
        } else {
          cfd.append('drawingNo', form.castingNo.trim())
          cfd.append('title', 'Casting drawing')
          cfd.append('drawingType', 'CASTING')
          cfd.append('isPrimary', 'false')
        }
        try {
          const c = await engineeringApi.uploadDrawing(cfd)
          castingRevisionId = (c.revisions ?? []).find((r: any) => r.isCurrent)?.id
          castingLabel = `${c.drawingNo} Rev ${c.currentRevision ?? ''}`
        } catch (e: any) {
          toast({ title: 'Casting drawing not uploaded', description: `${errMsg(e) ?? ''} — add it on the revision row`, variant: 'destructive' })
        }
      }
      // Package link of the new finish revision: the casting it is made from (the server kept the previous one)
      if (revisionId && mode) {
        const link = mode === 'NONE' ? null
          : mode === 'SAME' ? target.casting?.currentRevisionId ?? undefined
          : castingRevisionId
        if (link !== undefined) {
          try { await engineeringApi.setRevisionCasting(revisionId, link) } catch (e: any) {
            toast({ title: 'Casting not linked to the revision', description: errMsg(e), variant: 'destructive' })
          }
        }
      }
      if (revisionId && !ballooned && target.kind === 'FINISH' && file && /\.(pdf|png|jpe?g|gif|webp)$/i.test(file.name)) {
        setPhase('extracting')
        setElapsed(0)
        await runAiJob(() => engineeringApi.extractDrawingDimensions(revisionId), setElapsed)
      }
      return { ...uploaded, drawing: { id: uploaded.id }, revision: { id: revisionId }, castingRevisionId, castingLabel, ballooned }
    },
    onSuccess: (res) => {
      toast(res.ballooned
        ? { title: 'Ballooned drawing used', description: 'Its dimensions and balloons are on the item. Check them, then plan the process.' }
        : target.kind === 'FINISH'
        ? { title: 'Drawing uploaded and read', description: 'Review the dimensions below, then plan the process.' }
        : { title: 'Drawing uploaded' })
      onDone?.(res)
    },
    onError: (e: any) => toast({ title: 'Drawing upload / extraction failed', description: errMsg(e), variant: 'destructive' }),
    onSettled: () => {
      setPhase('idle')
      qc.invalidateQueries({ queryKey: ['item-drawings', itemId] })
      qc.invalidateQueries({ queryKey: ['drawing-extraction'] })
      qc.invalidateQueries({ queryKey: ['item-flow-status', itemId] })
      qc.invalidateQueries({ queryKey: ['item', itemId] })
    },
  })
  return { mutation, phase, elapsed }
}

export function UploadForm({ itemId, drawingId, newDrawing, title, defaultRevision, onCancel, onDone, kind = 'FINISH', drawingType, revisionOf, defaultTitle, casting, inDialog }: {
  itemId: string | null; drawingId?: string; newDrawing?: boolean; title: string; defaultRevision: string; onCancel?: () => void; onDone?: (res: any) => void
  kind?: PackageKind
  /** Type of a new drawing (CASTING, PROCESS, INSPECTION…); default PART */
  drawingType?: string
  /** New revision: the drawing it revises — number fixed, current revision shown */
  revisionOf?: { drawingNo?: string | null; currentRevision?: string | null }
  defaultTitle?: string
  /** Finish drawing: the item's casting drawing (null = none yet) — its casting for this revision is asked (undefined = don't ask) */
  casting?: CastingRef
  /** Shown in a dialog: no own box / title */
  inDialog?: boolean
}) {
  const { register, handleSubmit, reset, watch, setValue, getValues, formState: { errors } } = useForm<UploadForm>({
    defaultValues: {
      revision: defaultRevision, changeNotes: '', file: null, drawingNo: '', title: defaultTitle ?? '', model: null,
      castingFile: null, castingNo: '', castingRevision: casting ? nextRevision(casting.currentRevision) : 'A',
      castingMode: casting ? 'SAME' : 'NONE',
    },
  })
  const castingMode = watch('castingMode')
  // A drawing from the Ballooning module, used instead of a file (finish drawings of an item only)
  const canBallooned = useCanUseBallooned() && kind === 'FINISH' && !!itemId
  const [ballooned, setBallooned] = useState<BalloonedPick | null>(null)
  const [picking, setPicking] = useState(false)
  // A new drawing of an item takes the drawing no. the item already has (typed once, on the item)
  const { data: owner } = useQuery({ queryKey: ['item', itemId], queryFn: () => masterApi.getItem(itemId!), enabled: !!itemId && !!newDrawing && !drawingId })
  const ownerNo = (owner as { drawingNo?: string | null } | undefined)?.drawingNo
  useEffect(() => { if (ownerNo && !getValues('drawingNo')) setValue('drawingNo', ownerNo) }, [ownerNo, getValues, setValue])
  const showCastingFile = castingMode === 'CHANGED' || castingMode === 'ADD'
  // A new casting revision needs its file; a first casting drawing is optional — its drawing no is asked only
  // when its file is chosen
  const castingChosen = !!watch('castingFile')?.[0]
  const [viewing, setViewing] = useState<File | null>(null)
  const { mutation, phase, elapsed } = useUploadAndExtract(itemId, { drawingId, newDrawing, drawingType, kind, casting }, (res) => { reset(); onDone?.(res) })
  const accept = kind === 'FINISH' ? '.pdf,.png,.jpg,.jpeg,.webp' : '.pdf,.png,.jpg,.jpeg,.webp,.dxf,.dwg'

  if (phase === 'extracting') return <AiProgress label="Reading the drawing — title block, dimensions, tolerances, notes…" elapsedSec={elapsed} />

  return (
    <div className={inDialog ? 'space-y-3' : 'rounded-md border bg-muted/20 p-4 space-y-3'}>
      {!inDialog && <p className="text-sm font-medium">{title}</p>}
      {drawingId && revisionOf?.drawingNo && (
        <p className="text-xs text-muted-foreground">
          Drawing no <span className="font-mono font-semibold text-foreground">{revisionOf.drawingNo}</span> stays the same
          {revisionOf.currentRevision ? <> — current Rev <span className="font-mono">{revisionOf.currentRevision}</span></> : null}. Only the revision changes.
        </p>
      )}
      {/* Every new drawing (first or additional) needs its drawing no; a revision keeps the drawing's */}
      {canBallooned && (
        <div className="space-y-2">
          {ballooned
            ? <BalloonedChip drawing={ballooned} onRemove={() => setBallooned(null)} />
            : <Button type="button" variant="outline" size="sm" onClick={() => setPicking(true)}><CircleDot className="mr-1.5 h-3.5 w-3.5" />Use a ballooned drawing instead of a file</Button>}
          <BalloonedDrawingPicker open={picking} onOpenChange={setPicking} onPick={d => { setBallooned(d); setValue('revision', drawingId ? getValues('revision') : d.revision) }} />
        </div>
      )}
      {!drawingId && !ballooned && (
        <div className="grid grid-cols-2 gap-3">
          <FormField label="Drawing No." required hint="Unique; shown on quotes and job cards" error={errors.drawingNo?.message}>
            <Input {...register('drawingNo', { validate: v => !!drawingId || !!ballooned || !!v.trim() || 'Enter the drawing no' })} placeholder="e.g. MC-198" className="h-8 text-sm" />
          </FormField>
          <FormField label="Drawing title" hint="e.g. Casting drawing, Machining drawing">
            <Input {...register('title')} className="h-8 text-sm" />
          </FormField>
        </div>
      )}
      <div className="grid grid-cols-2 gap-3">
        <FormField label="Revision" required error={errors.revision?.message}>
          <Input {...register('revision', { required: 'Required' })} placeholder="e.g. A, B, 02" className="h-8 text-sm" />
        </FormField>
        {!ballooned && (
          <FormField label={kind === 'FINISH' ? 'Drawing File (PDF / PNG / JPG)' : 'Drawing File (PDF / image / DXF / DWG)'} required error={errors.file?.message as string | undefined}>
            <Input type="file" accept={accept} {...register('file', { required: ballooned ? false : 'Choose the drawing file' })} className="h-8 text-sm" />
            <ViewChosenFile file={watch('file')?.[0]} onView={setViewing} />
          </FormField>
        )}
      </div>
      <FormField label="3D model of this revision (optional)" hint="STEP, IGES, STL, Parasolid, SolidWorks… — kept with this revision">
        <Input type="file" accept={MODEL_3D_ACCEPT} {...register('model')} className="h-8 text-sm" />
        <ViewChosenFile file={watch('model')?.[0]} onView={setViewing} />
      </FormField>
      {kind === 'FINISH' && casting !== undefined && (
        <fieldset className="space-y-2 rounded-md border p-3">
          <legend className="px-1 text-sm font-medium">Casting / forging drawing of this revision</legend>
          <div className="flex flex-wrap gap-x-5 gap-y-1.5 text-sm">
            {(casting
              ? [['SAME', `${drawingId ? 'Same as before' : 'Made from'} — ${casting.drawingNo} Rev ${casting.currentRevision ?? '—'}`], ['CHANGED', drawingId ? 'Casting changed — new revision' : `A new revision of ${casting.drawingNo}`], ['NONE', 'No casting (bar stock)']]
              : [['NONE', 'No casting (bar stock)'], ['ADD', 'Add the casting / forging drawing']]
            ).map(([value, label]) => (
              <label key={value} className="flex items-center gap-1.5">
                <input type="radio" value={value} {...register('castingMode')} />{label}
              </label>
            ))}
          </div>
          {showCastingFile && (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {castingMode === 'ADD' && (
                <FormField label="Casting drawing no" required={castingChosen} hint={castingChosen ? undefined : 'Needed once a casting file is chosen'} error={errors.castingNo?.message}>
                  <Input {...register('castingNo', { validate: v => castingMode !== 'ADD' || !castingChosen || !!v.trim() || 'Enter the casting drawing no' })} placeholder="As printed" className="h-8 text-sm" />
                </FormField>
              )}
              <FormField label={castingMode === 'CHANGED' ? `New revision of ${casting?.drawingNo ?? ''}` : 'Revision'}>
                <Input {...register('castingRevision')} className="h-8 text-sm" />
              </FormField>
              <FormField label="Casting drawing file" required={castingMode === 'CHANGED'} className={castingMode === 'CHANGED' ? 'col-span-2' : ''} error={errors.castingFile?.message as string | undefined}>
                <Input type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.dxf,.dwg" {...register('castingFile', { validate: v => castingMode !== 'CHANGED' || !!v?.[0] || 'Choose the casting drawing file' })} className="h-8 text-sm" />
                <ViewChosenFile file={watch('castingFile')?.[0]} onView={setViewing} />
              </FormField>
            </div>
          )}
          {showCastingFile && <p className="text-xs text-muted-foreground">It is read too — weight and material are compared with the item.</p>}
        </fieldset>
      )}
      <FormField label="Change Notes">
        <Textarea {...register('changeNotes')} rows={2} placeholder="What changed in this revision?" className="text-sm" />
      </FormField>
      <FileViewer source={viewing ? { name: viewing.name, file: viewing } : null} onClose={() => setViewing(null)} />
      <div className="flex gap-2 justify-end">
        {onCancel && <Button variant="outline" size="sm" onClick={() => { onCancel(); reset() }}>Cancel</Button>}
        <Button size="sm" onClick={handleSubmit(d => mutation.mutate({ ...d, balloonedRevId: ballooned?.revId ?? null }))} disabled={mutation.isPending}>
          <Upload className="h-3.5 w-3.5 mr-1" />
          {phase === 'uploading' ? (ballooned ? 'Moving…' : 'Uploading…') : ballooned ? 'Use this drawing' : kind === 'FINISH' ? 'Upload & Read Drawing' : kind === 'CASTING' ? 'Upload & Read Casting' : 'Upload'}
        </Button>
      </div>
    </div>
  )
}

/** Shown on an item without any drawing yet. */
export function DrawingUploadCard({ itemId }: { itemId: string }) {
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3 rounded-md border border-dashed p-4 text-sm text-muted-foreground">
        <FileUp className="h-8 w-8 opacity-40 shrink-0" />
        <div>
          <p className="font-medium text-foreground">No drawing yet</p>
          <p>Upload the customer drawing. Every dimension is read from it and becomes the base for the routing, the operations and the NC programs.</p>
        </div>
      </div>
      <UploadForm itemId={itemId} title="Upload Drawing" defaultRevision="A" />
    </div>
  )
}
