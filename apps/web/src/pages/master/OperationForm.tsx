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
import type { Operation, OperationType } from '@/types'
import { apiMessage } from '@/lib/errors'

const OPERATION_TYPES: OperationType[] = [
  'MACHINING', 'INSPECTION', 'QUALITY_CHECK', 'EXTERNAL', 'DEBURRING', 'ASSEMBLY',
]

const schema = z.object({
  /** New operation: empty = the server gives the next OP-#### */
  code: z.string().trim().optional(),
  name: z.string().min(1, 'Required'),
  operationType: z.string().min(1, 'Required'),
  description: z.string().optional(),
})

/** Editing: the code stays required */
const editSchema = schema.extend({ code: z.string().trim().min(1, 'Required') })

type FormData = z.infer<typeof schema>

/** New operation (/master/operations/new) or edit operation (/master/operations/:id/edit). */
export default function OperationForm() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const qc = useQueryClient()

  // No single-get endpoint for operations: the operation is found in the list
  const { data: listData, isLoading } = useQuery({
    queryKey: ['operations', 'form-source'],
    queryFn: () => masterApi.getOperations({ page: 1, limit: 500 }),
    enabled: !!id,
  })
  const editing: Operation | null = id ? ((listData?.items as Operation[] | undefined)?.find((o) => o.id === id) ?? null) : null

  const { register, handleSubmit, reset, setValue, watch, formState: { errors } } = useForm<FormData>({ resolver: zodResolver(id ? editSchema : schema) })

  useEffect(() => {
    if (!editing) return
    reset({ code: editing.code, name: editing.name, operationType: editing.operationType, description: editing.description })
  }, [editing, reset])

  const mutation = useMutation({
    mutationFn: (d: FormData) => id ? masterApi.updateOperation(id, d) : masterApi.createOperation({ ...d, code: d.code || undefined }),
    onSuccess: (res: { data?: { code?: string } } | undefined) => {
      qc.invalidateQueries({ queryKey: ['operations'] })
      const code = res?.data?.code
      toast({ title: id || !code ? 'Operation saved' : `Operation ${code} created` })
      navigate('/master/operations')
    },
    onError: (error: unknown) => toast({ title: 'Error', description: apiMessage(error), variant: 'destructive' }),
  })

  if (id && isLoading) return <MachineLoader label="Loading operation..." />
  if (id && !editing) return <div className="p-6 text-sm text-muted-foreground">Operation not found.</div>

  return (
    <FormPage
      title={id ? 'Edit Operation' : 'New Operation'}
      description="Manufacturing operation"
      breadcrumbs={[{ label: 'Master Data' }, { label: 'Operations', href: '/master/operations' }, { label: id ? 'Edit' : 'New' }]}
      backTo="/master/operations"
      onSubmit={handleSubmit((d) => mutation.mutate(d))}
      saving={mutation.isPending}
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <FormField label="Code" required={!!id} error={errors.code?.message}>
          <Input {...register('code')} placeholder={id ? 'OP-0001' : 'Automatic (OP-0001…)'} />
        </FormField>
        <FormField label="Name" required error={errors.name?.message}><Input {...register('name')} placeholder="Turning" /></FormField>
        <FormField label="Operation Type" required error={errors.operationType?.message}>
          <Select value={watch('operationType')} onValueChange={(v) => setValue('operationType', v)}>
            <SelectTrigger><SelectValue placeholder="Select type..." /></SelectTrigger>
            <SelectContent>
              {OPERATION_TYPES.map((t) => (
                <SelectItem key={t} value={t}>{t.replace('_', ' ')}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>
        <FormField label="Description" error={errors.description?.message} className="md:col-span-2"><Textarea {...register('description')} rows={2} /></FormField>
      </div>
    </FormPage>
  )
}
