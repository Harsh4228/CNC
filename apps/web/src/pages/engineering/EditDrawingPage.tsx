import { useEffect } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, useWatch } from 'react-hook-form'
import { FormPage } from '@/components/shared/FormPage'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { FormField } from '@/components/shared/FormField'
import { ItemCombobox } from '@/components/shared/ItemCombobox'
import { DRAWING_TYPES } from '@/components/shared/UploadDrawingDialog'
import { Input } from '@/components/ui/input'
import { Checkbox } from '@/components/ui/checkbox'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { engineeringApi } from '@/lib/api'
import type { Drawing, DrawingType } from '@/types'
import { apiMessage } from '@/lib/errors'

type Form = { drawingNo: string; title: string; drawingType: DrawingType; itemId: string; isPrimary: boolean }

/** Edit drawing details and its item link (was the "Edit Drawing" popup). New files go through Upload Drawing as a revision. */
export default function EditDrawingPage() {
  const { id = '' } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { register, handleSubmit, reset, setValue, control, formState: { errors } } = useForm<Form>()
  const values = useWatch({ control }) as Form

  const { data: drawing, isLoading } = useQuery<Drawing>({
    queryKey: ['drawing-detail', id],
    queryFn: () => engineeringApi.getDrawing(id),
    enabled: !!id,
  })

  useEffect(() => {
    if (drawing) {
      reset({
        drawingNo: drawing.drawingNo, title: drawing.title ?? '', drawingType: drawing.drawingType,
        itemId: drawing.itemId ?? '', isPrimary: drawing.isPrimary,
      })
    }
  }, [drawing, reset])

  const mutation = useMutation({
    mutationFn: (form: Form): Promise<Drawing> => engineeringApi.updateDrawing(id, {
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
      navigate('/engineering/drawings')
    },
    onError: (e: unknown) => toast({ title: 'Could not save drawing', description: apiMessage(e), variant: 'destructive' }),
  })

  return (
    <FormPage
      title={`Edit Drawing — ${drawing?.drawingNo ?? ''}`}
      description="Change details or which item the drawing belongs to. Upload new files as a revision."
      breadcrumbs={[{ label: 'Engineering' }, { label: 'Drawings', href: '/engineering/drawings' }, { label: 'Edit' }]}
      backTo="/engineering/drawings"
      onSubmit={handleSubmit((d) => mutation.mutate(d))}
      saving={mutation.isPending || isLoading || !drawing}
      submitLabel="Save Changes"
    >
      {isLoading || !drawing ? (
        <MachineLoader label="Loading drawing..." size="sm" />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <FormField label="Drawing No" required error={errors.drawingNo?.message}>
            <Input {...register('drawingNo', { validate: v => !!v?.trim() || 'Drawing no is required' })} />
          </FormField>
          <FormField label="Drawing Type">
            <Select value={values.drawingType} onValueChange={(v) => setValue('drawingType', v as DrawingType)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{DRAWING_TYPES.map(t => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}</SelectContent>
            </Select>
          </FormField>
          <FormField label="Title" className="md:col-span-2"><Input {...register('title')} /></FormField>
          <FormField label="Item" className="md:col-span-2" hint="Clear to move it back to Unassigned (not allowed for an item's only drawing)">
            <ItemCombobox value={values.itemId} onChange={(id) => setValue('itemId', id)} addNew />
          </FormField>
          {values.itemId && (
            <label className="flex items-center gap-2 text-sm md:col-span-2">
              <Checkbox checked={values.isPrimary} onCheckedChange={(v) => setValue('isPrimary', !!v)} />
              Primary drawing of the item (its routing is built for this drawing)
            </label>
          )}
        </div>
      )}
    </FormPage>
  )
}
