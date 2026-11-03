import { useParams, useNavigate, useLocation } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { FormPage } from '@/components/shared/FormPage'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { FormField } from '@/components/shared/FormField'
import { Input } from '@/components/ui/input'
import { Checkbox } from '@/components/ui/checkbox'
import { formatCurrency } from '@/lib/utils'
import { costPerEdge, toolCostPerPiece } from '@/lib/toolCost'
import { toast } from '@/components/ui/use-toast'
import { masterApi } from '@/lib/api'
import type { Tool } from '@/types'

const schema = z.object({
  code: z.string().min(1, 'Required'),
  name: z.string().min(1, 'Required'),
  toolType: z.string().min(1, 'Required'),
  specification: z.string().optional(),
  totalLife: z.coerce.number().min(0),
  costPerUnit: z.coerce.number().min(0),
  cuttingEdges: z.coerce.number().int().min(1, 'At least 1').max(20),
  isConsumable: z.boolean(),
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
    return isLoading ? <MachineLoader label="Loading tool..." /> : <p className="p-6 text-sm text-muted-foreground">Tool not found.</p>
  }
  return <ToolFormBody editing={row} />
}

function ToolFormBody({ editing }: { editing: Tool | null }) {
  const navigate = useNavigate()
  const qc = useQueryClient()

  const { register, handleSubmit, watch, setValue, formState: { errors } } = useForm<FormData>({
    resolver: zodResolver(schema),
    defaultValues: editing ? {
      code: editing.code,
      name: editing.name,
      toolType: editing.toolType || '',
      specification: editing.specification || '',
      totalLife: Number(editing.totalLife ?? 0),
      costPerUnit: Number(editing.costPerUnit ?? 0),
      cuttingEdges: Number(editing.cuttingEdges ?? 1),
      isConsumable: editing.isConsumable ?? true,
    } : { cuttingEdges: 1, isConsumable: true },
  })
  const v = watch()
  const edge = costPerEdge(v.costPerUnit, v.cuttingEdges)
  const perPiece = toolCostPerPiece(v.costPerUnit, v.cuttingEdges, v.totalLife)

  const mutation = useMutation({
    // Life is always pieces (per cutting edge)
    mutationFn: (d: FormData) => editing ? masterApi.updateTool(editing.id, { ...d, lifeUnit: 'PIECES' }) : masterApi.createTool({ ...d, lifeUnit: 'PIECES' }),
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
        <label className="flex items-center gap-2 md:col-span-2">
          <Checkbox checked={v.isConsumable} onCheckedChange={(c) => setValue('isConsumable', !!c, { shouldDirty: true })} />
          <span className="text-sm">Wears out — charge it per piece</span>
          <span className="text-xs text-muted-foreground">(untick for holders, boring bars, chucks: they last for years)</span>
        </label>
        <FormField label="Price (₹ per insert / tool)" error={errors.costPerUnit?.message}><Input {...register('costPerUnit')} type="number" step="0.01" min="0" /></FormField>
        <FormField label="Cutting edges" hint="Insert corners you can use (CNMG 4, TNMG 6, WNMG 6…). Solid drill / end mill = 1" error={errors.cuttingEdges?.message}>
          <Input {...register('cuttingEdges')} type="number" min="1" max="20" step="1" />
        </FormField>
        <FormField label="Pieces per edge" hint="Normal pieces one edge makes before it is changed" error={errors.totalLife?.message}>
          <Input {...register('totalLife')} type="number" min="0" step="1" />
        </FormField>
        <div className="flex items-end">
          <div className="w-full rounded-md border bg-muted/40 px-3 py-2 text-sm">
            {!v.isConsumable ? (
              <span className="text-muted-foreground">Holder — not charged per piece</span>
            ) : (
              <>
                <span className="text-muted-foreground">Cost per edge </span><b>{edge !== null ? formatCurrency(edge) : '—'}</b>
                <span className="mx-2 text-muted-foreground">→</span>
                <span className="text-muted-foreground">per piece </span><b className="text-primary">{perPiece !== null ? formatCurrency(perPiece) : '—'}</b>
              </>
            )}
          </div>
        </div>
      </div>
    </FormPage>
  )
}
