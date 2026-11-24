import { useEffect } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, useWatch } from 'react-hook-form'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { ItemCombobox } from '@/components/shared/ItemCombobox'
import { DRAWING_TYPES } from '@/components/shared/UploadDrawingDialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Checkbox } from '@/components/ui/checkbox'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { engineeringApi } from '@/lib/api'
import type { Drawing, DrawingType } from '@/types'
import { apiMessage } from '@/lib/errors'

type Form = { drawingNo: string; title: string; drawingType: DrawingType; itemId: string; isPrimary: boolean }

interface EditDrawingDialogProps {
  drawing: Drawing | null
  onOpenChange: (open: boolean) => void
}

/** Edit drawing details and its item link. New files always go through "Upload Drawing" as a revision. */
export function EditDrawingDialog({ drawing, onOpenChange }: EditDrawingDialogProps) {
  const qc = useQueryClient()
  const { register, handleSubmit, reset, setValue, control, formState: { errors } } = useForm<Form>()
  const values = useWatch({ control }) as Form

  useEffect(() => {
    if (drawing) {
      reset({
        drawingNo: drawing.drawingNo, title: drawing.title ?? '', drawingType: drawing.drawingType,
        itemId: drawing.itemId ?? '', isPrimary: drawing.isPrimary,
      })
    }
  }, [drawing, reset])

  const mutation = useMutation({
    mutationFn: (form: Form): Promise<Drawing> => engineeringApi.updateDrawing(drawing!.id, {
      drawingNo: form.drawingNo.trim(),
      title: form.title,
      drawingType: form.drawingType,
      itemId: form.itemId || null,
      isPrimary: form.itemId ? form.isPrimary : false,
    }),
    onSuccess: (saved) => {
      qc.invalidateQueries({ queryKey: ['drawings'] })
      qc.invalidateQueries({ queryKey: ['drawing-detail'] })
      qc.invalidateQueries({ queryKey: ['item-drawings'] })
      qc.invalidateQueries({ queryKey: ['item'] })
      qc.invalidateQueries({ queryKey: ['routings'] })
      toast({ title: `Drawing ${saved.drawingNo} updated` })
      onOpenChange(false)
    },
    onError: (e: unknown) => toast({ title: 'Could not save drawing', description: apiMessage(e), variant: 'destructive' }),
  })

  // Industry rule: the drawing number never changes once a revision is released (approved)
  const numberLocked = !!((drawing as any)?.approvedAt ?? (drawing as any)?.currentRevisionData?.approvedAt)
  return (
    <Modal
      open={!!drawing}
      onOpenChange={onOpenChange}
      title={`Edit Drawing — ${drawing?.drawingNo ?? ''}`}
      description="Change details or which item the drawing belongs to. Upload new files as a revision."
      footer={<>
        <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
        <Button onClick={handleSubmit((d) => mutation.mutate(d))} disabled={mutation.isPending}>{mutation.isPending ? 'Saving...' : 'Save Changes'}</Button>
      </>}
    >
      <div className="grid grid-cols-2 gap-4">
        <FormField label="Drawing No" required error={errors.drawingNo?.message}
          hint={numberLocked ? 'Fixed — a revision is approved. Changes come as a new revision.' : 'Can be corrected until a revision is approved'}>
          <Input {...register('drawingNo', { validate: v => !!v?.trim() || 'Drawing no is required' })} disabled={numberLocked} />
        </FormField>
        <FormField label="Drawing Type">
          <Select value={values.drawingType} onValueChange={(v) => setValue('drawingType', v as DrawingType)}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>{DRAWING_TYPES.map(t => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}</SelectContent>
          </Select>
        </FormField>
        <FormField label="Title" className="col-span-2"><Input {...register('title')} /></FormField>
        <FormField label="Item" className="col-span-2" hint="Clear to move it back to Unassigned (not allowed for an item's only drawing)">
          <ItemCombobox value={values.itemId} onChange={(id) => setValue('itemId', id)} addNew />
        </FormField>
        {values.itemId && (
          <label className="col-span-2 flex items-center gap-2 text-sm">
            <Checkbox checked={values.isPrimary} onCheckedChange={(v) => setValue('isPrimary', !!v)} />
            Primary drawing of the item (its routing is built for this drawing)
          </label>
        )}
      </div>
    </Modal>
  )
}
