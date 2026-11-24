import { useEffect } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { FormPage } from '@/components/shared/FormPage'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { FormField } from '@/components/shared/FormField'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { masterApi } from '@/lib/api'
import { COST_BASES, COST_BASIS_LABEL, COST_HEAD_CATEGORIES, enumLabel } from '@/lib/machineCost'
import type { CostHead } from '@/types'
import { apiMessage } from '@/lib/errors'

const schema = z.object({
  code: z.string().trim().min(1, 'Required'),
  name: z.string().trim().min(1, 'Required'),
  category: z.string().min(1, 'Required'),
  basis: z.string().min(1, 'Required'),
  defaultAmount: z.string(),
  description: z.string(),
})

type FormData = z.infer<typeof schema>

const EMPTY: FormData = { code: '', name: '', category: '', basis: '', defaultAmount: '0', description: '' }

const BACK = '/master/machines?tab=cost-heads'

/** New cost head (/master/cost-heads/new) or edit (/master/cost-heads/:id/edit). */
export default function CostHeadForm() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const qc = useQueryClient()

  // No single-get endpoint for cost heads: the cost head is found in the list
  const { data: listData, isLoading } = useQuery({
    queryKey: ['cost-heads', 'form-source'],
    queryFn: () => masterApi.getCostHeads({ page: 1, limit: 500 }),
    enabled: !!id,
  })
  const editing: CostHead | null = id ? ((listData?.items as CostHead[] | undefined)?.find((h) => h.id === id) ?? null) : null

  const { register, handleSubmit, reset, setValue, watch, formState: { errors } } = useForm<FormData>({
    resolver: zodResolver(schema),
    defaultValues: EMPTY,
  })

  useEffect(() => {
    if (!editing) return
    reset({
      code: editing.code, name: editing.name, category: editing.category, basis: editing.basis,
      defaultAmount: String(editing.defaultAmount ?? 0), description: editing.description ?? '',
    })
  }, [editing, reset])

  const mutation = useMutation({
    mutationFn: (d: FormData) => id ? masterApi.updateCostHead(id, d) : masterApi.createCostHead(d),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['cost-heads'] }); toast({ title: 'Cost head saved' }); navigate(BACK) },
    onError: (error: unknown) => toast({ title: 'Error', description: apiMessage(error), variant: 'destructive' }),
  })

  if (id && isLoading) return <MachineLoader label="Loading cost head..." />
  if (id && !editing) return <div className="p-6 text-sm text-muted-foreground">Cost head not found.</div>

  return (
    <FormPage
      title={id ? 'Edit Cost Head' : 'New Cost Head'}
      description="Charge that can be assigned to machines"
      breadcrumbs={[{ label: 'Master Data' }, { label: 'Machines', href: '/master/machines' }, { label: 'Cost Heads', href: BACK }, { label: id ? 'Edit' : 'New' }]}
      backTo={BACK}
      onSubmit={handleSubmit((d) => mutation.mutate(d))}
      saving={mutation.isPending}
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <FormField label="Code" required error={errors.code?.message}><Input {...register('code')} placeholder="GREASE" /></FormField>
        <FormField label="Name" required error={errors.name?.message}><Input {...register('name')} placeholder="Grease" /></FormField>
        <FormField label="Category" required error={errors.category?.message}>
          <Select value={watch('category')} onValueChange={(v) => setValue('category', v, { shouldValidate: true })}>
            <SelectTrigger><SelectValue placeholder="Select..." /></SelectTrigger>
            <SelectContent>
              {COST_HEAD_CATEGORIES.map((c) => <SelectItem key={c} value={c}>{enumLabel(c)}</SelectItem>)}
            </SelectContent>
          </Select>
        </FormField>
        <FormField label="Basis" required error={errors.basis?.message} hint="How the amount is entered on a machine">
          <Select value={watch('basis')} onValueChange={(v) => setValue('basis', v, { shouldValidate: true })}>
            <SelectTrigger><SelectValue placeholder="Select..." /></SelectTrigger>
            <SelectContent>
              {COST_BASES.map((b) => <SelectItem key={b} value={b}>{COST_BASIS_LABEL[b]}</SelectItem>)}
            </SelectContent>
          </Select>
        </FormField>
        <FormField label="Default Amount (₹)" hint="Pre-filled when added to a machine">
          <Input type="number" min={0} step="any" {...register('defaultAmount')} />
        </FormField>
        <FormField label="Description" className="md:col-span-2"><Textarea {...register('description')} rows={2} /></FormField>
      </div>
    </FormPage>
  )
}
