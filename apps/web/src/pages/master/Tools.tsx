import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Edit, MoreHorizontal } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Progress } from '@/components/ui/progress'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { toast } from '@/components/ui/use-toast'
import { masterApi } from '@/lib/api'
import { useAuth } from '@/hooks/useAuth'
import { COST_ROLES } from '@/lib/machineCost'
import { formatCurrency } from '@/lib/utils'
import { cn } from '@/lib/utils'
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

export default function Tools() {
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<Tool | null>(null)
  const { hasAnyRole } = useAuth()
  const showCost = hasAnyRole(...COST_ROLES) // costPerUnit is only sent to cost roles

  const { data, isLoading } = useQuery({
    queryKey: ['tools', page, search],
    queryFn: () => masterApi.getTools({ page, limit: 20, search }),
  })

  const { register, handleSubmit, reset, setValue, formState: { errors } } = useForm<FormData>({ resolver: zodResolver(schema) })

  const mutation = useMutation({
    mutationFn: (d: FormData) => editing ? masterApi.updateTool(editing.id, d) : masterApi.createTool(d),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['tools'] }); toast({ title: 'Tool saved' }); setModalOpen(false); reset() },
    onError: (error: any) => toast({ title: 'Error', description: error?.response?.data?.message, variant: 'destructive' }),
  })

  const columns: ColumnDef<Tool>[] = [
    { accessorKey: 'code', header: 'Code', cell: ({ getValue }) => <span className="font-mono">{getValue() as string}</span> },
    { accessorKey: 'name', header: 'Name' },
    { accessorKey: 'toolType', header: 'Type' },
    { accessorKey: 'lifeUnit', header: 'Life Unit' },
    { accessorKey: 'totalLife', header: 'Total Life' },
    {
      id: 'currentLifeRemaining', header: 'Remaining Life',
      cell: ({ row }) => {
        const remaining = Number(row.original.currentLifeRemaining ?? 0)
        const pct = (row.original as Tool & { lifeRemainingPct?: number }).lifeRemainingPct ?? 0 // computed by the API
        return (
          <div className="space-y-1 min-w-[120px]">
            <div className="flex justify-between text-xs">
              <span>{remaining}</span>
              <span className={cn(pct < 20 ? 'text-red-600' : '')}>{pct.toFixed(0)}%</span>
            </div>
            <Progress value={pct} className={cn('h-2', pct < 20 ? '[&>div]:bg-red-500' : '')} />
          </div>
        )
      }
    },
    { accessorKey: 'costPerUnit', header: 'Cost/Unit', cell: ({ getValue }) => formatCurrency(getValue() as number) },
    {
      id: 'actions', header: 'Actions',
      cell: ({ row }) => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="ghost" size="icon"><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => {
              setEditing(row.original)
              reset({
                code: row.original.code,
                name: row.original.name,
                toolType: row.original.toolType || '',
                specification: row.original.specification || '',
                lifeUnit: row.original.lifeUnit,
                totalLife: Number(row.original.totalLife ?? 0),
                costPerUnit: Number(row.original.costPerUnit ?? 0),
              })
              setModalOpen(true)
            }}><Edit className="mr-2 h-4 w-4" />Edit</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
  ]

  return (
    <div>
      <PageHeader
        title="Tools"
        description="Manage cutting tools and tooling inventory"
        breadcrumbs={[{ label: 'Master Data' }, { label: 'Tools' }]}
        actions={<Button onClick={() => { setEditing(null); reset({}); setModalOpen(true) }}><Plus className="mr-2 h-4 w-4" />New Tool</Button>}
      />
      <DataTable
        columns={showCost ? columns : columns.filter((c) => (c as { accessorKey?: string }).accessorKey !== 'costPerUnit')}
        data={data?.items || []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        onPageChange={setPage}
        searchable
        onSearch={setSearch}
      />
      <Modal open={modalOpen} onOpenChange={setModalOpen} title={editing ? 'Edit Tool' : 'New Tool'}
        footer={<>
          <Button variant="outline" onClick={() => setModalOpen(false)}>Cancel</Button>
          <Button onClick={handleSubmit((d) => mutation.mutate(d))} disabled={mutation.isPending}>{mutation.isPending ? 'Saving...' : 'Save'}</Button>
        </>}
      >
        <form className="grid grid-cols-2 gap-4">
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
        </form>
      </Modal>
    </div>
  )
}
