import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, useWatch } from 'react-hook-form'
import { FormPage } from '@/components/shared/FormPage'
import { FormField } from '@/components/shared/FormField'
import { ItemCombobox } from '@/components/shared/ItemCombobox'
import { DRAWING_TYPES, nextRevision } from '@/components/shared/UploadDrawingDialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Checkbox } from '@/components/ui/checkbox'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { engineeringApi, masterApi } from '@/lib/api'
import type { Drawing, DrawingType } from '@/types'
import { apiMessage } from '@/lib/errors'
import { todayISO } from '@/lib/dates'
import { DateInput } from '@/components/ui/date-input'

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

const today = () => todayISO()

/**
 * Upload a drawing (was the "Upload Drawing" popup on the Drawings list).
 * New drawing -> registered with its first revision, optionally for an item (else Unassigned).
 * "This is a revision" -> pick the item, then which of its drawings. The file is required either way.
 */
export default function UploadDrawingPage() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { register, handleSubmit, setValue, control, formState: { errors } } = useForm<Form>({
    defaultValues: {
      isRevision: false, itemId: '', drawingId: '', drawingNo: '', title: '', drawingType: 'PART', isPrimary: false,
      revision: 'A', receivedDate: today(), customerRef: '', changeNotes: '', file: null,
    },
  })
  const values = useWatch({ control }) as Form
  const [fileError, setFileError] = useState('')

  // Drawings of the chosen item (revision mode)
  // Same drawing number = a new revision of that drawing, never a second drawing (industry rule)
  const [typedNo, setTypedNo] = useState('')
  useEffect(() => {
    const t = setTimeout(() => setTypedNo(values.isRevision ? '' : (values.drawingNo ?? '').trim()), 400)
    return () => clearTimeout(t)
  }, [values.drawingNo, values.isRevision])
  const { data: sameNoData } = useQuery({
    queryKey: ['drawings', 'same-no', typedNo],
    queryFn: () => engineeringApi.getDrawings({ search: typedNo, pageSize: 20 }),
    enabled: typedNo.length >= 2,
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

  const { data: itemDrawingData, isLoading: drawingsLoading } = useQuery({
    queryKey: ['drawings', 'of-item', values.itemId],
    queryFn: () => engineeringApi.getDrawings({ itemId: values.itemId, pageSize: 100 }),
    enabled: values.isRevision && !!values.itemId,
  })
  const itemDrawings: Drawing[] = itemDrawingData?.items ?? []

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
        if (form.itemId) {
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
      navigate('/engineering/drawings')
    },
    onError: (e: unknown) => toast({ title: 'Upload failed', description: apiMessage(e), variant: 'destructive' }),
  })

  const submit = handleSubmit((form) => {
    if (!form.file?.[0]) { setFileError('Attach the drawing file'); return }
    if (form.isRevision && !form.drawingId) { toast({ title: 'Select the drawing to revise', variant: 'destructive' }); return }
    mutation.mutate(form)
  })

  return (
    <FormPage
      title="Upload Drawing"
      description={values.isRevision
        ? 'The uploaded file becomes the current revision. If it is the item\'s primary drawing, its routing is flagged for review.'
        : 'Leave Item empty if the part is not created yet. The drawing waits under "Unassigned" until you create the item.'}
      breadcrumbs={[{ label: 'Engineering' }, { label: 'Drawings', href: '/engineering/drawings' }, { label: 'Upload' }]}
      backTo="/engineering/drawings"
      onSubmit={submit}
      saving={mutation.isPending}
      submitLabel="Upload"
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <label className="flex items-center gap-2 text-sm font-medium md:col-span-2">
          <Checkbox checked={values.isRevision} onCheckedChange={(v) => { setValue('isRevision', !!v); setValue('drawingId', '') }} />
          This is a revision of an existing drawing
        </label>

        {values.isRevision ? (
          <>
            <FormField label="Item" required>
              <ItemCombobox value={values.itemId} onChange={(id) => { setValue('itemId', id); setValue('drawingId', '') }} addNew />
            </FormField>
            <FormField label="Drawing to revise" required>
              <Select value={values.drawingId || ''} onValueChange={pickDrawingToRevise} disabled={!values.itemId || drawingsLoading}>
                <SelectTrigger><SelectValue placeholder={!values.itemId ? 'Pick the item first' : drawingsLoading ? 'Loading drawings…' : itemDrawings.length ? 'Select drawing...' : 'Item has no drawings'} /></SelectTrigger>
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
        ) : (
          <>
            <FormField label="Item" className="md:col-span-2" hint="Optional: the part this drawing belongs to">
              <ItemCombobox addNew value={values.itemId} onChange={(id, item) => {
                setValue('itemId', id)
                if (item && !values.title) setValue('title', item.name)
                // The item already has its drawing no.: the drawing takes it (no typing it twice)
                const itemNo = (item as { drawingNo?: string | null } | undefined)?.drawingNo
                if (itemNo && !values.drawingNo?.trim()) setValue('drawingNo', itemNo)
                else if (id && !itemNo && !values.drawingNo?.trim()) void masterApi.getItem(id).then((it: { drawingNo?: string | null }) => { if (it?.drawingNo) setValue('drawingNo', it.drawingNo) }).catch(() => undefined)
              }} />
            </FormField>
            <FormField label="Drawing No" required error={errors.drawingNo?.message}>
              <Input {...register('drawingNo', { validate: (v, f) => f.isRevision || !!v.trim() || 'Drawing no is required' })} placeholder="KHL-DRG-1021 (filled from the item when it has one)" />
            </FormField>
            {existing && (
              <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 md:col-span-2">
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
            <FormField label="Title" className="md:col-span-2"><Input {...register('title')} placeholder="Flange 80NB PN16" /></FormField>
            {values.itemId && (
              <label className="flex items-center gap-2 text-sm md:col-span-2">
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
        <FormField label="Customer Ref / ECN No" className="md:col-span-2"><Input {...register('customerRef')} placeholder="ECN-2026-014 / letter ref" /></FormField>
        <FormField label="Drawing File (PDF / DXF / DWG / image)" required error={fileError} className="md:col-span-2">
          <Input type="file" accept=".pdf,.dxf,.dwg,.png,.jpg,.jpeg" {...register('file', { onChange: () => setFileError('') })} />
        </FormField>
        <FormField label="Change Notes" className="md:col-span-2">
          <Textarea {...register('changeNotes')} rows={2} placeholder={values.isRevision ? 'What changed in this revision?' : 'Initial release'} />
        </FormField>
      </div>
    </FormPage>
  )
}
