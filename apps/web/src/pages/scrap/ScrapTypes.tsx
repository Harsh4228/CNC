import { usePermanentDelete } from '@/components/shared/PermanentDelete'
import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Edit2 } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { toast } from '@/components/ui/use-toast'
import { usePermissions } from '@/hooks/usePermissions'
import { scrapApi } from '@/lib/api'
import { formatCurrency } from '@/lib/utils'
import { kg } from './scrapUi'
import { apiMessage } from '@/lib/errors'

type Row = { id: string; code: string; name: string; ratePerKg: string | null; hsnCode: string | null; gstRate: string | null; isActive: boolean; materialCount: number; onHandKg: number }
type Form = { name: string; ratePerKg: string; hsnCode: string; gstRate: string; isActive: boolean }
const EMPTY: Form = { name: '', ratePerKg: '', hsnCode: '', gstRate: '', isActive: true }

/** The kinds of scrap you keep (MS, SS, brass…) and the price per kg each one is worth. Materials point at one of these. */
export default function ScrapTypes() {
  const del = usePermanentDelete('scrap-types')
  const qc = useQueryClient()
  const canManage = usePermissions().can('scrap.manage')
  const [editing, setEditing] = useState<Row | 'new' | null>(null)

  const { data, isLoading , error: tableReadError0, refetch: retryReadTable0 } = useQuery<Row[]>({ queryKey: ['scrap-types'], queryFn: scrapApi.getTypes })
  const { control, register, handleSubmit, reset, formState: { errors } } = useForm<Form>({ defaultValues: EMPTY })

  const open = (row: Row | 'new') => {
    reset(row === 'new' ? EMPTY : { name: row.name, ratePerKg: row.ratePerKg ?? '', hsnCode: row.hsnCode ?? '', gstRate: row.gstRate == null ? '' : String(Number(row.gstRate)), isActive: row.isActive })
    setEditing(row)
  }
  const save = useMutation({
    mutationFn: (f: Form) => {
      const body = { name: f.name, ratePerKg: f.ratePerKg === '' ? null : f.ratePerKg, hsnCode: f.hsnCode.trim() || null, gstRate: f.gstRate === '' ? null : f.gstRate, isActive: f.isActive }
      return editing === 'new' || !editing ? scrapApi.createType(body) : scrapApi.updateType(editing.id, body)
    },
    onSuccess: (r: any) => {
      for (const k of ['scrap-types', 'scrap-stock', 'materials', 'item']) qc.invalidateQueries({ queryKey: [k] })
      toast({ title: editing === 'new' ? `Scrap type ${r.code} created` : 'Scrap type updated' })
      setEditing(null)
    },
    onError: (e: unknown) => toast({ title: 'Could not save', description: apiMessage(e), variant: 'destructive' }),
  })

  const columns: ColumnDef<Row>[] = [
    { accessorKey: 'code', header: 'Code', cell: ({ getValue }) => <span className="font-mono">{getValue() as string}</span> },
    { accessorKey: 'name', header: 'Scrap type', cell: ({ getValue }) => <span className="font-medium">{getValue() as string}</span> },
    { accessorKey: 'ratePerKg', header: 'Price / kg', cell: ({ getValue }) => getValue() === null ? <span className="text-muted-foreground">-</span> : formatCurrency(Number(getValue())) , meta: { filterType: 'number' }},
    { accessorKey: 'hsnCode', header: 'HSN', cell: ({ getValue }) => getValue() ? <span className="font-mono">{getValue() as string}</span> : <span className="text-muted-foreground" title="The company's default HSN is used">default</span> },
    { accessorKey: 'gstRate', header: 'GST', cell: ({ getValue }) => getValue() == null ? <span className="text-muted-foreground" title="The company's default GST rate is used">default</span> : `${Number(getValue())} %`, meta: { filterType: 'number' } },
    { accessorKey: 'materialCount', header: 'Materials using it' , meta: { filterType: 'number' }},
    { accessorKey: 'onHandKg', header: 'In store', cell: ({ getValue }) => kg(getValue() as number) , meta: { filterType: 'number' }},
    { accessorKey: 'isActive', header: 'Status', cell: ({ getValue }) => <StatusBadge status={getValue() ? 'ACTIVE' : 'INACTIVE'} /> , meta: { filterType: 'select' }},
    {
      id: 'actions', header: '',
      cell: ({ row }) => canManage ? <Button variant="ghost" size="sm" onClick={() => open(row.original)} title="Edit"><Edit2 className="h-3.5 w-3.5" /></Button> : null,
    },
  ]

  return (
    <div>
      <PageHeader
        title="Scrap Types"
        description="The kinds of scrap and what each is worth per kg"
        breadcrumbs={[{ label: 'Scrap' }, { label: 'Types' }]}
        actions={canManage && <Button onClick={() => open('new')}><Plus className="mr-2 h-4 w-4" />New scrap type</Button>}
      />
      <DataTable error={tableReadError0 ? String(tableReadError0) : undefined} onRetry={() => { void retryReadTable0() }} tableId="pages-scrap-scrap-types" columns={columns} data={data ?? []} isLoading={isLoading}  {...del.tableProps} toolbar={del.button}/>
      {del.dialog}

      <Modal
        open={!!editing}
        onOpenChange={(o) => { if (!o) setEditing(null) }}
        title={editing === 'new' ? 'New scrap type' : 'Edit scrap type'}
        footer={<>
          <Button variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
          <Button onClick={handleSubmit((f) => save.mutate(f))} disabled={save.isPending}>{save.isPending ? 'Saving...' : 'Save'}</Button>
        </>}
      >
        <div className="space-y-4">
          <FormField label="Name" required error={errors.name?.message}>
            <Input placeholder="e.g. MS scrap, SS scrap, Brass scrap" autoComplete="off" {...register('name', { required: 'Required', validate: (v) => v.trim() !== '' || 'Required' })} />
          </FormField>
          <FormField label="Price per kg (₹)">
            <Input type="number" step="0.01" min="0" placeholder="0.00" {...register('ratePerKg')} />
          </FormField>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormField label="HSN code" hint="Printed on the tax invoice when this scrap is sold. Blank: the company's default HSN." error={errors.hsnCode?.message}>
              <Input className="font-mono" inputMode="numeric" maxLength={8} placeholder="e.g. 7204" {...register('hsnCode', { pattern: { value: /^(\d{4,8})?$/, message: '4 to 8 digits' } })} />
            </FormField>
            <FormField label="GST on a sale (%)" hint="Blank: the company's default GST rate." error={errors.gstRate?.message}>
              <Input type="number" step="0.01" min="0" max="40" placeholder="e.g. 18" {...register('gstRate')} />
            </FormField>
          </div>
          {editing !== 'new' && (
            <div className="flex items-center gap-3 rounded-md border px-3 py-2">
              <Controller control={control} name="isActive" render={({ field }) => <Switch id="active" checked={field.value} onCheckedChange={field.onChange} />} />
              <label htmlFor="active" className="cursor-pointer text-sm">Active</label>
            </div>
          )}
        </div>
      </Modal>
    </div>
  )
}
