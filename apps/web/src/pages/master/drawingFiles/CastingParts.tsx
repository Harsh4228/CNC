// Casting drawing of a finish revision, other documents, and the casting check.
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { nextRevision } from '@/components/shared/UploadDrawingDialog'
import { AiProgress } from '@/components/shared/AiProgress'
import { findRawMaterial } from '@/lib/materialMatch'
import type { CastingReading } from '@/types'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/use-toast'
import { engineeringApi, masterApi, runAiJob } from '@/lib/api'
import { formatDate } from '@/lib/utils'
import { UploadForm } from '../DrawingExtractionPanel'
import { FormField } from '@/components/shared/FormField'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { type PackageDrawing, type Revision, errMsg } from './DrawingCard'

/**
 * Sets the casting / forging drawing of one finish revision: an existing casting revision, a new revision of the
 * casting drawing, or the item's first casting drawing. Uploaded ones are passed back to be read and compared.
 */
export function CastingForRevision({ itemId, finishRev, castingDrawing, castingRevs, onCancel, onDone }: {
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
export function AddDocumentForm({ itemId, onDone }: { itemId: string; onDone: () => void }) {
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
export function CastingCheckPanel({ itemId, revisionId, label, onClose }: { itemId: string; revisionId: string; label: string; onClose: () => void }) {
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
              <Button size="sm" variant="outline" className="h-6 px-2 text-2xs" disabled={update.isPending}
                onClick={() => update.mutate({ stockWeightKg: String(r.castingWeightKg), stockShape: r.kind === 'FORGING' ? 'FORGING' : 'CASTING' })}>
                Update input weight
              </Button>
            )}
          </div>
          <div className="flex items-center justify-between gap-2 py-2">
            <span><span className="text-muted-foreground">Material: </span>item {itemMaterial ? <b>{itemMaterial}</b> : <i>not set</i>} → drawing {r.material ? <b>{r.material}</b> : <i>not found</i>}</span>
            {r.material && <Button size="sm" variant="outline" className="h-6 px-2 text-2xs" disabled={update.isPending} onClick={applyMaterial}>Set from material master</Button>}
          </div>
          {requirements.length > 0 && (
            <div className="flex items-center justify-between gap-2 py-2">
              <span><span className="text-muted-foreground">Requirements: </span>{requirements.join(' · ')}</span>
              <Button size="sm" variant="outline" className="h-6 px-2 text-2xs" disabled={update.isPending}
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
