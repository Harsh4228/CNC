import { useForm } from 'react-hook-form'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { toast } from '@/components/ui/use-toast'
import { scrapApi } from '@/lib/api'
import { kg } from './scrapUi'
import { apiMessage } from '@/lib/errors'

type Form = { qtyKg: string; notes: string }

/** A count correction (after weighing the heap): + adds, − removes. It needs a reason and goes through the ledger. */
export function AdjustScrapDialog({ type, onClose }: { type: { id: string; name: string; onHandKg: number } | null; onClose: () => void }) {
  const qc = useQueryClient()
  const { register, handleSubmit, reset, formState: { errors } } = useForm<Form>({ defaultValues: { qtyKg: '', notes: '' } })

  const save = useMutation({
    mutationFn: (f: Form) => scrapApi.adjust({ scrapTypeId: type!.id, qtyKg: f.qtyKg, notes: f.notes }),
    onSuccess: () => {
      for (const k of ['scrap-stock', 'scrap-ledger', 'scrap-types']) qc.invalidateQueries({ queryKey: [k] })
      toast({ title: 'Scrap stock adjusted' })
      reset(); onClose()
    },
    onError: (e: unknown) => toast({ title: 'Could not adjust', description: apiMessage(e), variant: 'destructive' }),
  })

  return (
    <Modal
      open={!!type}
      onOpenChange={(o) => { if (!o) { reset(); onClose() } }}
      title={type ? `Adjust ${type.name}` : 'Adjust'}
      description={type ? `In store now: ${kg(type.onHandKg)}` : ''}
      footer={<>
        <Button variant="outline" onClick={() => { reset(); onClose() }}>Cancel</Button>
        <Button onClick={handleSubmit((f) => save.mutate(f))} disabled={save.isPending}>{save.isPending ? 'Saving...' : 'Save adjustment'}</Button>
      </>}
    >
      <div className="space-y-4">
        <FormField label="Change (kg)" required error={errors.qtyKg?.message}>
          <Input type="number" step="0.001" placeholder="e.g. 12.5 or -4"
            {...register('qtyKg', { required: 'Required', validate: (v) => Number(v) !== 0 || 'Cannot be zero' })} />
        </FormField>
        <FormField label="Reason" required error={errors.notes?.message}>
          <Textarea rows={2} placeholder="e.g. weighed the heap, 12 kg more than the books"
            {...register('notes', { required: 'Say why', validate: (v) => v.trim() !== '' || 'Say why' })} />
        </FormField>
      </div>
    </Modal>
  )
}
