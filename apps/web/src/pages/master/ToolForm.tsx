import { useParams, useNavigate, useLocation } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { FormPage } from '@/components/shared/FormPage'
import { FormField } from '@/components/shared/FormField'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { masterApi } from '@/lib/api'
import type { Tool } from '@/types'

const schema = z.object({
  code: z.string().min(1, 'Required'),
  name: z.string().min(1, 'Required'),
  toolType: z.string().min(1, 'Required'),
  specification: z.string().optional(),
  lifeUnit: z.enum(['HOURS', 'PIECES']).default('PIECES'),
  totalLife: z.coerce.number().min(0),
  costPerUnit: z.coerce.number().min(0),
})

type FormData = z.infer<typeof schema>

/** New tool (/master/tools/new) or edit (/master/tools/:id/edit). */
export default function ToolForm() {
  const { id } = useParams<{ id: string }>()
  const stateRow = (useLocation().state as { row?: Tool } | null)?.row
  // No single-get endpoint: use the row handed over by the list, else find it in the list endpoint
  const { data, isLoading } = useQuery({
    queryKey: ['tools', 'for-edit'],
    queryFn: () => masterApi.getTools({ page: 1, limit: 500 }),
    enabled: !!id && !stateRow,
  })
  if (!id) return <ToolFormBody editing={null} />
  const row: Tool | undefined = stateRow ?? (data?.items as Tool[] | undefined)?.find((t) => t.id === id)
  if (!row) {
    return <p className="p-6 text-sm text-muted-foreground">{isLoading ? 'Loading…' : 'Tool not found.'}</p>
  }
  return <ToolFormBody editing={row} />
}

function ToolFormBody({ editing }: { editing: Tool | null }) {
  const navigate = useNavigate()
  const qc = useQueryClient()

  const { register, handleSubmit, setValue, formState: { errors } } = useForm<FormData>({
    resolver: zodResolver(schema),
    defaultValues: editing ? {
      code: editing.code,
      name: editing.name,
      toolType: editing.toolType || '',
      specification: editing.specification || '',
      lifeUnit: editing.lifeUnit,
      totalLife: Number(editing.totalLife ?? 0),
      costPerUnit: Number(editing.costPerUnit ?? 0),
    } : {},
  })

  const mutation = useMutation({
    mutationFn: (d: FormData) => editing ? masterApi.updateTool(editing.id, d) : masterApi.createTool(d),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['tools'] }); toast({ title: 'Tool saved' }); navigate('/master/tools') },
    onError: (error: any) => toast({ title: 'Error', description: error?.response?.data?.message, variant: 'destructive' }),
  })

  return (
    <FormPage
      title={editing ? 'Edit Tool' : 'New Tool'}
      description="Cutting tool master data"
      breadcrumbs={[{ label: 'Master Data' }, { label: 'Tools', href: '/master/tools' }, { label: editing ? 'Edit' : 'New' }]}
      backTo="/master/tools"
      onSubmit={handleSubmit((d) => mutation.mutate(d))}
      saving={mutation.isPending}
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <FormField label="Code" required error={errors.code?.message}><Input {...register('code')} placeholder="TOOL-001" /></FormField>
        <FormField label="Name" required error={errors.name?.message}><Input {...register('name')} /></FormField>
        <FormField label="Tool Type" required error={errors.toolType?.message}><Input {...register('toolType')} placeholder="DRILL / ENDMILL / INSERT" /></FormField>
        <FormField label="Specification" error={errors.specification?.message}><Input {...register('specification')} /></FormField>
        <FormField label="Life Unit" error={errors.lifeUnit?.message}>
          <Select onValueChange={(v) => setValue('lifeUnit', v as 'HOURS' | 'PIECES')} defaultValue={editing?.lifeUnit || 'PIECES'}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="PIECES">Pieces</SelectItem>
              <SelectItem value="HOURS">Hours</SelectItem>
            </SelectContent>
          </Select>
        </FormField>
        <FormField label="Total Life" error={errors.totalLife?.message}><Input {...register('totalLife')} type="number" /></FormField>
        <FormField label="Cost/Unit (₹)" error={errors.costPerUnit?.message}><Input {...register('costPerUnit')} type="number" /></FormField>
      </div>
    </FormPage>
  )
}
