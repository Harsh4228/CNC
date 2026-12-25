import { useEffect, useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, useWatch } from 'react-hook-form'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { ItemCombobox } from '@/components/shared/ItemCombobox'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Checkbox } from '@/components/ui/checkbox'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { engineeringApi } from '@/lib/api'
import type { Drawing, DrawingType } from '@/types'
import { apiMessage } from '@/lib/errors'
import { todayISO } from '@/lib/dates'
import { DateInput } from '@/components/ui/date-input'

export const DRAWING_TYPES: { value: DrawingType; label: string }[] = [
  { value: 'PART', label: 'Part drawing' },
  { value: 'ASSEMBLY', label: 'Assembly' },
  { value: 'PROCESS', label: 'Process / plating / heat-treat spec' },
  { value: 'INSPECTION', label: 'Inspection / QC' },
  { value: 'CASTING', label: 'Casting / forging drawing' },
  { value: 'MODEL_3D', label: '3D model (STEP / IGES / STL…)' },
]

/** File types for a 3D model upload (the API stores them as downloads) */
export const MODEL_3D_ACCEPT = '.step,.stp,.igs,.iges,.stl,.obj,.x_t,.x_b,.prt,.sldprt,.sldasm,.par,.psm,.ipt,.iam,.catpart,.catproduct,.zip'
export const DRAWING_ACCEPT = '.pdf,.dxf,.dwg,.png,.jpg,.jpeg'

/** Suggests the next revision label: A → B, Z → AA, 3 → 4, Rev-02 → Rev-03. Blank when unsure. */
export function nextRevision(current?: string | null): string {
  if (!current) return 'A'
  const numeric = current.match(/^(.*?)(\d+)$/)
  if (numeric) return numeric[1] + String(Number(numeric[2]) + 1).padStart(numeric[2].length, '0')
  if (/^[A-Z]+$/.test(current)) {
    const chars = current.split('')
    let i = chars.length - 1
    while (i >= 0 && chars[i] === 'Z') { chars[i] = 'A'; i-- }
    if (i < 0) return 'A' + chars.join('')
    chars[i] = String.fromCharCode(chars[i].charCodeAt(0) + 1)
    return chars.join('')
  }
  return ''
}

type Form = {
  isRevision: boolean
  itemId: string
  drawingId: string
  drawingNo: string
  title: string
  drawingType: DrawingType
  isPrimary: boolean
  revision: string
  receivedDate: string
  customerRef: string
  changeNotes: string
  file: FileList | null
}

interface UploadDrawingDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onUploaded?: (drawing: Drawing) => void
  /** Open straight in revision mode for this drawing (item + drawing are fixed). */
  reviseDrawing?: Pick<Drawing, 'id' | 'drawingNo' | 'itemId' | 'currentRevision'> | null
  /**
   * Item page: new drawings are uploaded Unassigned and linked when the item is saved,
   * so the item picker is hidden. `defaults` pre-fill drawing no / title.
   */
  hideItem?: boolean
  defaults?: Partial<Pick<Form, 'drawingNo' | 'title'>>
}

const today = () => todayISO()

/**
 * The one drawing upload, used on the Drawings page and the item page.
 * New drawing → registered with its first revision, optionally for an item (else Unassigned).
 * "This is a revision" → pick the item, then which of its drawings; the next revision label is suggested.
 * The file is required either way.
 */
export function UploadDrawingDialog({ open, onOpenChange, onUploaded, reviseDrawing, hideItem, defaults }: UploadDrawingDialogProps) {
  const qc = useQueryClient()
  const empty: Form = {
    isRevision: false, itemId: '', drawingId: '', drawingNo: '', title: '', drawingType: 'PART', isPrimary: false,
    revision: 'A', receivedDate: today(), customerRef: '', changeNotes: '', file: null,
  }
  const { register, handleSubmit, reset, setValue, control, formState: { errors } } = useForm<Form>({ defaultValues: empty })
  const values = useWatch({ control }) as Form
  const [fileError, setFileError] = useState('')

  useEffect(() => {
    if (!open) return
    setFileError('')
    if (reviseDrawing) {
      reset({
        ...empty, isRevision: true, itemId: reviseDrawing.itemId ?? '', drawingId: reviseDrawing.id,
        revision: nextRevision(reviseDrawing.currentRevision),
      })
    } else {
      reset({ ...empty, ...defaults })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, reviseDrawing])

  // Drawings of the chosen item (revision mode)
  const { data: itemDrawingData } = useQuery({
    queryKey: ['drawings', 'of-item', values.itemId],
    queryFn: () => engineeringApi.getDrawings({ itemId: values.itemId, pageSize: 100 }),
    enabled: open && values.isRevision && !!values.itemId && !reviseDrawing,
  })
  const itemDrawings: Drawing[] = itemDrawingData?.items ?? []

  // Same drawing number = a new revision of that drawing, never a second drawing (industry rule)
  const [typedNo, setTypedNo] = useState('')
  useEffect(() => {
    const t = setTimeout(() => setTypedNo(values.isRevision ? '' : (values.drawingNo ?? '').trim()), 400)
    return () => clearTimeout(t)
  }, [values.drawingNo, values.isRevision])
  const { data: sameNoData } = useQuery({
    queryKey: ['drawings', 'same-no', typedNo],
    queryFn: () => engineeringApi.getDrawings({ search: typedNo, pageSize: 20 }),
    enabled: open && typedNo.length >= 2,
    staleTime: 30_000,
  })
  const existing: Drawing | undefined = (sameNoData?.items as Drawing[] | undefined)
    ?.find(d => d.drawingNo?.trim().toUpperCase() === typedNo.toUpperCase())
  function uploadAsRevision(d: Drawing) {
    setValue('isRevision', true)
    setValue('itemId', d.itemId ?? '')
    setValue('drawingId', d.id)
    setValue('revision', nextRevision(d.currentRevision))
  }

  function pickDrawingToRevise(drawingId: string) {
    setValue('drawingId', drawingId)
    setValue('revision', nextRevision(itemDrawings.find(d => d.id === drawingId)?.currentRevision))
  }

  const mutation = useMutation({
    mutationFn: (form: Form): Promise<Drawing> => {
      const fd = new FormData()
      if (form.isRevision) {
        fd.append('isRevision', 'true')
        fd.append('drawingId', form.drawingId)
        if (form.itemId) fd.append('itemId', form.itemId)
      } else {
        fd.append('drawingNo', form.drawingNo.trim())
        if (form.title) fd.append('title', form.title)
        fd.append('drawingType', form.drawingType)
        if (form.itemId && !hideItem) {
          fd.append('itemId', form.itemId)
          if (form.isPrimary) fd.append('isPrimary', 'true')
        }
      }
      fd.append('revision', form.revision.trim())
      if (form.receivedDate) fd.append('receivedDate', form.receivedDate)
      if (form.customerRef) fd.append('customerRef', form.customerRef)
      if (form.changeNotes) fd.append('changeNotes', form.changeNotes)
      fd.append('file', form.file![0])
      return engineeringApi.uploadDrawing(fd)
    },
    onSuccess: (drawing) => {
      qc.invalidateQueries({ queryKey: ['drawings'] })
      qc.invalidateQueries({ queryKey: ['drawings-combo'] })
      qc.invalidateQueries({ queryKey: ['drawing-detail'] })
      qc.invalidateQueries({ queryKey: ['item-drawings'] })
      qc.invalidateQueries({ queryKey: ['item'] })
      qc.invalidateQueries({ queryKey: ['routing'] })
      qc.invalidateQueries({ queryKey: ['routings'] })
      toast({ title: values.isRevision ? `${drawing.drawingNo} Rev ${drawing.currentRevision} uploaded` : `Drawing ${drawing.drawingNo} uploaded` })
      onUploaded?.(drawing)
      onOpenChange(false)
    },
    onError: (e: unknown) => toast({ title: 'Upload failed', description: apiMessage(e), variant: 'destructive' }),
  })

  const submit = handleSubmit((form) => {
    if (!form.file?.[0]) { setFileError('Attach the drawing file'); return }
    if (form.isRevision && !form.drawingId) { toast({ title: 'Select the drawing to revise', variant: 'destructive' }); return }
    mutation.mutate(form)
  })

  const lockedRevision = !!reviseDrawing
  const title = lockedRevision ? `New Revision — ${reviseDrawing!.drawingNo}` : 'Upload Drawing'

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={values.isRevision
        ? 'The uploaded file becomes the current revision. If it is the item\'s primary drawing, its routing is flagged for review.'
        : hideItem
          ? 'The drawing is linked to this item when you save the item.'
          : 'Leave Item empty if the part is not created yet. The drawing waits under "Unassigned" until you create the item.'}
      size="lg"
      footer={<>
        <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
        <Button onClick={submit} disabled={mutation.isPending}>{mutation.isPending ? 'Uploading...' : 'Upload'}</Button>
      </>}
    >
      <div className="grid grid-cols-2 gap-4">
        {!lockedRevision && !hideItem && (
          <label className="col-span-2 flex items-center gap-2 text-sm font-medium">
            <Checkbox checked={values.isRevision} onCheckedChange={(v) => { setValue('isRevision', !!v); setValue('drawingId', '') }} />
            This is a revision of an existing drawing
          </label>
        )}

        {values.isRevision ? (
          !lockedRevision && (
            <>
              <FormField label="Item" required>
                <ItemCombobox value={values.itemId} onChange={(id) => { setValue('itemId', id); setValue('drawingId', '') }} addNew />
              </FormField>
              <FormField label="Drawing to revise" required>
                <Select value={values.drawingId || ''} onValueChange={pickDrawingToRevise} disabled={!values.itemId}>
                  <SelectTrigger><SelectValue placeholder={values.itemId ? (itemDrawings.length ? 'Select drawing...' : 'Item has no drawings') : 'Pick the item first'} /></SelectTrigger>
                  <SelectContent>
                    {itemDrawings.map(d => (
                      <SelectItem key={d.id} value={d.id}>
                        {d.drawingNo}{d.currentRevision ? ` — Rev ${d.currentRevision}` : ''}{d.isPrimary ? ' ★' : ''}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FormField>
            </>
          )
        ) : (
          <>
            {!hideItem && (
              <FormField label="Item" className="col-span-2" hint="Optional: the part this drawing belongs to">
                <ItemCombobox addNew value={values.itemId} onChange={(id, item) => {
                  setValue('itemId', id)
                  if (item && !values.title) setValue('title', item.name)
                }} />
              </FormField>
            )}
            <FormField label="Drawing No" required error={errors.drawingNo?.message}>
              <Input {...register('drawingNo', { validate: (v, f) => f.isRevision || !!v.trim() || 'Drawing no is required' })} placeholder="KHL-DRG-1021" />
            </FormField>
              {existing && (
                <div className="col-span-2 flex flex-wrap items-center gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  <span>
                    <b className="font-mono">{existing.drawingNo}</b> already exists{existing.currentRevision ? ` (Rev ${existing.currentRevision})` : ''} —
                    the same drawing number means a new revision, not a new drawing.
                  </span>
                  <Button type="button" size="sm" variant="outline" className="h-7" onClick={() => uploadAsRevision(existing)}>
                    Upload as Rev {nextRevision(existing.currentRevision) || 'next'}
                  </Button>
                </div>
              )}
            <FormField label="Drawing Type">
              <Select value={values.drawingType} onValueChange={(v) => setValue('drawingType', v as DrawingType)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{DRAWING_TYPES.map(t => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}</SelectContent>
              </Select>
            </FormField>
            <FormField label="Title" className="col-span-2"><Input {...register('title')} placeholder="Flange 80NB PN16" /></FormField>
            {values.itemId && !hideItem && (
              <label className="col-span-2 flex items-center gap-2 text-sm">
                <Checkbox checked={values.isPrimary} onCheckedChange={(v) => setValue('isPrimary', !!v)} />
                Make this the item's primary drawing (its routing is built for this drawing)
              </label>
            )}
          </>
        )}

        <FormField label="Revision" required error={errors.revision?.message} hint={values.isRevision ? 'Suggested next revision; change if the customer uses another label' : undefined}>
          <Input {...register('revision', { validate: v => !!v.trim() || 'Revision is required' })} placeholder="A" />
        </FormField>
        <FormField label="Received Date"><DateInput {...register('receivedDate')} /></FormField>
        <FormField label="Customer Ref / ECN No" className="col-span-2"><Input {...register('customerRef')} placeholder="ECN-2026-014 / letter ref" /></FormField>
        <FormField label="Drawing File (PDF / DXF / DWG / image)" required error={fileError} className="col-span-2">
          <Input type="file" accept={`${DRAWING_ACCEPT},${MODEL_3D_ACCEPT}`} {...register('file', { onChange: () => setFileError('') })} />
        </FormField>
        <FormField label="Change Notes" className="col-span-2">
          <Textarea {...register('changeNotes')} rows={2} placeholder={values.isRevision ? 'What changed in this revision?' : 'Initial release'} />
        </FormField>
      </div>
    </Modal>
  )
}
