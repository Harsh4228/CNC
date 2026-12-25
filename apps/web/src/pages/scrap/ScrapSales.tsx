import { usePermanentDelete } from '@/components/shared/PermanentDelete'
import { useTableQuery } from '@/hooks/useTableQuery'
import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import { ColumnDef } from '@tanstack/react-table'
import { Plus } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { CustomerCombobox } from '@/components/shared/CustomerCombobox'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { usePermissions } from '@/hooks/usePermissions'
import { scrapApi } from '@/lib/api'
import { formatCurrency, formatDate } from '@/lib/utils'
import { kg } from './scrapUi'
import { apiMessage } from '@/lib/errors'
import { todayISO } from '@/lib/dates'
import { DateInput } from '@/components/ui/date-input'

type Row = {
  id: string; saleNo: string; saleDate: string; buyerName: string; buyerPhone: string | null; vehicleNo: string | null
  qtyKg: string; ratePerKg: string; amount: string; notes: string | null; scrapTypeName: string; customerName: string | null; doneBy: string | null
}
type TypeStock = { id: string; name: string; ratePerKg: number | null; onHandKg: number; isActive: boolean }
type Form = {
  scrapTypeId: string; customerId: string; buyerName: string; buyerPhone: string; vehicleNo: string
  qtyKg: string; ratePerKg: string; saleDate: string; notes: string
}
const today = () => todayISO()
const EMPTY: Form = { scrapTypeId: '', customerId: '', buyerName: '', buyerPhone: '', vehicleNo: '', qtyKg: '', ratePerKg: '', saleDate: today(), notes: '' }

/** Sell scrap — to a customer or to anyone who comes for it. The sale lowers the scrap stock; there is no GST on it. */
export default function ScrapSales() {
  const del = usePermanentDelete('scrap-sales', { document: true })
  const tableQuery = useTableQuery('pages-scrap-scrap-sales')


  const qc = useQueryClient()
  const { can } = usePermissions()
  const [open, setOpen] = useState(false)

  const { data, isLoading , error: tableError0, refetch: retryTable0 } = useQuery({ queryKey: ['scrap-sales', ...tableQuery.queryKey], queryFn: () => scrapApi.getSales({ ...tableQuery.params }) })
  const { data: stock } = useQuery<{ types: TypeStock[] }>({ queryKey: ['scrap-stock'], queryFn: scrapApi.getStock })
  const types = (stock?.types ?? []).filter((t) => t.isActive)

  const { control, register, handleSubmit, watch, reset, setValue, formState: { errors } } = useForm<Form>({ defaultValues: EMPTY })
  const typeId = watch('scrapTypeId')
  const customerId = watch('customerId')
  const qty = Number(watch('qtyKg') || 0)
  const rate = Number(watch('ratePerKg') || 0)
  const picked = types.find((t) => t.id === typeId)

  const save = useMutation({
    mutationFn: (f: Form) => scrapApi.createSale({
      scrapTypeId: f.scrapTypeId, customerId: f.customerId || undefined, buyerName: f.buyerName || undefined, buyerPhone: f.buyerPhone || undefined,
      vehicleNo: f.vehicleNo || undefined, qtyKg: f.qtyKg, ratePerKg: f.ratePerKg, saleDate: f.saleDate || undefined, notes: f.notes || undefined,
    }),
    onSuccess: (r: any) => {
      for (const k of ['scrap-sales', 'scrap-stock', 'scrap-ledger']) qc.invalidateQueries({ queryKey: [k] })
      toast({ title: `${r.saleNo} recorded`, description: `${formatCurrency(Number(r.amount))} · ${kg(r.balanceAfter)} left in store` })
      setOpen(false); reset(EMPTY)
    },
    onError: (e: unknown) => toast({ title: 'Could not record the sale', description: apiMessage(e), variant: 'destructive' }),
  })

  const columns: ColumnDef<Row>[] = [
    { accessorKey: 'saleNo', header: 'Sale', cell: ({ row: { original: r } }) => <div><p className="font-mono font-medium">{r.saleNo}</p><p className="text-xs text-muted-foreground">{formatDate(r.saleDate)}</p></div> },
    {
      id: 'buyer', header: 'Sold to',
      cell: ({ row: { original: r } }) => (
        <div><p className="font-medium">{r.buyerName}</p>
          <p className="text-xs text-muted-foreground">{r.customerName ? 'Customer' : 'Walk-in'}{r.buyerPhone ? ` · ${r.buyerPhone}` : ''}{r.vehicleNo ? ` · ${r.vehicleNo}` : ''}</p></div>
      ), accessorFn: (record) => [record?.buyerName, record?.customerName, record?.buyerPhone, record?.vehicleNo].filter(value => value !== null && value !== undefined).join(' ')},
    { accessorKey: 'scrapTypeName', header: 'Scrap type' , meta: { filterType: 'select' }},
    { accessorKey: 'qtyKg', header: 'Weight', cell: ({ getValue }) => <span className="font-semibold">{kg(getValue() as string)}</span> , meta: { filterType: 'number' }},
    { accessorKey: 'ratePerKg', header: 'Price / kg', cell: ({ getValue }) => formatCurrency(Number(getValue())) , meta: { filterType: 'number' }},
    { accessorKey: 'amount', header: 'Amount', cell: ({ getValue }) => <span className="font-semibold">{formatCurrency(Number(getValue()))}</span> , meta: { filterType: 'number' }},
    { accessorKey: 'doneBy', header: 'Entered by', cell: ({ getValue }) => <span className="text-xs">{(getValue() as string) || '-'}</span> },
  ]

  return (
    <div>
      <PageHeader
        title="Sell Scrap"
        description="Scrap sold, to whom, how much and at what price"
        breadcrumbs={[{ label: 'Scrap' }, { label: 'Sales' }]}
        actions={can('scrap.sell') && <Button onClick={() => { reset(EMPTY); setOpen(true) }}><Plus className="mr-2 h-4 w-4" />New sale</Button>}
      />
      <DataTable error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities} onExport={() => tableQuery.exportAll<Row>(params => scrapApi.getSales({ ...params }))}
        columns={columns}
        data={data?.items ?? []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        {...tableQuery.tableProps}
       {...del.tableProps} toolbar={del.button}/>
      {del.dialog}

      <Modal
        open={open}
        onOpenChange={(o) => { if (!o) { setOpen(false); reset(EMPTY) } }}
        title="Sell scrap"
        size="lg"
        footer={<>
          <Button variant="outline" onClick={() => { setOpen(false); reset(EMPTY) }}>Cancel</Button>
          <Button onClick={handleSubmit((f) => save.mutate(f))} disabled={save.isPending}>{save.isPending ? 'Saving...' : 'Record sale'}</Button>
        </>}
      >
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <FormField label="Scrap type" required error={errors.scrapTypeId?.message}>
            <Controller control={control} name="scrapTypeId" rules={{ required: 'Select the scrap' }}
              render={({ field }) => (
                <Select value={field.value} onValueChange={(v) => {
                  field.onChange(v)
                  const t = types.find((x) => x.id === v)
                  // Suggest the type's price; the sale may use any price
                  if (t?.ratePerKg != null && !watch('ratePerKg')) setValue('ratePerKg', String(t.ratePerKg))
                }}>
                  <SelectTrigger><SelectValue placeholder="Select scrap type" /></SelectTrigger>
                  <SelectContent>{types.map((t) => <SelectItem key={t.id} value={t.id}>{t.name} — {kg(t.onHandKg)} in store</SelectItem>)}</SelectContent>
                </Select>
              )} />
          </FormField>
          <FormField label="Sale date" required error={errors.saleDate?.message}>
            <DateInput max={today()} {...register('saleDate', { required: 'Required' })} />
          </FormField>

          <FormField label="Weight (kg)" required error={errors.qtyKg?.message}>
            <Input type="number" step="0.001" min="0" placeholder="0.000"
              {...register('qtyKg', { required: 'Required', validate: (v) => (Number(v) > 0 && (!picked || Number(v) <= picked.onHandKg + 0.0005)) || (Number(v) > 0 ? `Only ${kg(picked?.onHandKg)} in store` : 'Must be greater than 0') })} />
          </FormField>
          <FormField label="Price per kg (₹)" required error={errors.ratePerKg?.message}>
            <Input type="number" step="0.01" min="0" placeholder="0.00" {...register('ratePerKg', { required: 'Required' })} />
          </FormField>

          <FormField label="Customer (optional)" className="md:col-span-2">
            <Controller control={control} name="customerId" render={({ field }) => (
              <CustomerCombobox addNew value={field.value} onChange={(v) => { field.onChange(v) }} placeholder="Pick a customer, or leave empty and type the buyer below" />
            )} />
          </FormField>
          <FormField label="Buyer name" required={!customerId} error={errors.buyerName?.message}>
            <Input placeholder={customerId ? 'Taken from the customer' : 'Who is buying'} {...register('buyerName', { validate: (v) => !!customerId || v.trim() !== '' || 'Enter who is buying' })} />
          </FormField>
          <FormField label="Phone">
            <Input {...register('buyerPhone')} />
          </FormField>
          <FormField label="Vehicle no.">
            <Input className="font-mono" {...register('vehicleNo')} />
          </FormField>
          <FormField label="Notes">
            <Textarea rows={1} {...register('notes')} />
          </FormField>

          {qty > 0 && rate >= 0 && (
            <div className="rounded-md bg-muted/50 px-3 py-2 text-sm md:col-span-2">
              <span className="text-muted-foreground">Amount: </span><span className="text-lg font-semibold">{formatCurrency(Math.round(qty * rate * 100) / 100)}</span>
              {picked && <span className="ml-3 text-muted-foreground">· {kg(Math.max(picked.onHandKg - qty, 0))} left after this sale</span>}
            </div>
          )}
        </div>
      </Modal>
    </div>
  )
}
