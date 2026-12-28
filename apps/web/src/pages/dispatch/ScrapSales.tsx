import { usePermanentDelete } from '@/components/shared/PermanentDelete'
import { useTableQuery } from '@/hooks/useTableQuery'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, useFieldArray, Controller } from 'react-hook-form'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Trash2 } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { CustomerCombobox } from '@/components/shared/CustomerCombobox'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { usePermissions } from '@/hooks/usePermissions'
import { scrapApi } from '@/lib/api'
import { formatCurrency, formatDate } from '@/lib/utils'
import { kg } from '../scrap/scrapUi'
import { apiMessage } from '@/lib/errors'
import { todayISO } from '@/lib/dates'
import { DateInput } from '@/components/ui/date-input'

type Row = {
  id: string; saleNo: string; saleDate: string; buyerName: string; buyerPhone: string | null; vehicleNo: string | null
  qtyKg: string; ratePerKg: string; amount: string; notes: string | null; scrapTypeName: string; customerName: string | null; doneBy: string | null
  invoiceId: string | null; invoiceNo: string | null; invoiceStatus: string | null; invoiceTotal: string | null; cancelledAt: string | null; ewayBillNo: string | null
}
type TypeStock = { id: string; name: string; ratePerKg: number | null; gstRate: number | null; onHandKg: number; isActive: boolean }
type Line = { scrapTypeId: string; qtyKg: string; ratePerKg: string }
type Form = { customerId: string; saleDate: string; vehicleNo: string; transporter: string; distanceKm: string; notes: string; lines: Line[] }
type Load = { vehicleNo: string; transporter: string; transporterId: string; lrNo: string; distanceKm: string; ewayBillNo: string; ewayBillDate: string; ewayBillValidUntil: string }

const EMPTY_LINE: Line = { scrapTypeId: '', qtyKg: '', ratePerKg: '' }
const EMPTY: Form = { customerId: '', saleDate: todayISO(), vehicleNo: '', transporter: '', distanceKm: '', notes: '', lines: [EMPTY_LINE] }
const money = (n: number) => Math.round(n * 100) / 100

/**
 * Dispatch → Scrap Sales. Scrap that leaves the shop is taxable goods: every sale takes the scrap out of stock AND makes a
 * tax invoice (draft) in the same step. The invoice is sent, e-invoiced and paid from Dispatch → Invoices like any other.
 */
export default function ScrapSales() {
  const del = usePermanentDelete('scrap-sales', { document: true })
  const tableQuery = useTableQuery('pages-dispatch-scrap-sales')
  const qc = useQueryClient()
  const { can } = usePermissions()
  const [open, setOpen] = useState(false)
  const [loadOf, setLoadOf] = useState<Row | null>(null)

  const { data, isLoading, error: tableError0, refetch: retryTable0 } = useQuery({ queryKey: ['scrap-sales', ...tableQuery.queryKey], queryFn: () => scrapApi.getSales({ ...tableQuery.params }) })
  const { data: stock } = useQuery<{ types: TypeStock[] }>({ queryKey: ['scrap-stock'], queryFn: scrapApi.getStock })
  const types = (stock?.types ?? []).filter((t) => t.isActive)

  const { control, register, handleSubmit, watch, reset, setValue, formState: { errors } } = useForm<Form>({ defaultValues: EMPTY })
  const { fields, append, remove } = useFieldArray({ control, name: 'lines' })
  const lines = watch('lines')
  const subtotal = money(lines.reduce((s, l) => s + (Number(l.qtyKg) > 0 && Number(l.ratePerKg) >= 0 ? Number(l.qtyKg) * Number(l.ratePerKg) : 0), 0))
  const totalKg = lines.reduce((s, l) => s + (Number(l.qtyKg) > 0 ? Number(l.qtyKg) : 0), 0)

  const refresh = () => { for (const k of ['scrap-sales', 'scrap-stock', 'scrap-ledger', 'invoices']) void qc.invalidateQueries({ queryKey: [k] }) }
  const close = () => { setOpen(false); reset(EMPTY) }

  const save = useMutation({
    mutationFn: (f: Form) => scrapApi.createSale({
      customerId: f.customerId, saleDate: f.saleDate || undefined, vehicleNo: f.vehicleNo || undefined, transporter: f.transporter || undefined,
      distanceKm: f.distanceKm || undefined, notes: f.notes || undefined,
      lines: f.lines.map((l) => ({ scrapTypeId: l.scrapTypeId, qtyKg: l.qtyKg, ratePerKg: l.ratePerKg })),
    }),
    onSuccess: (r: { invNo: string; totalAmount: string; sales: unknown[] }) => {
      refresh()
      toast({
        title: `Invoice ${r.invNo} made`,
        description: `${r.sales.length} scrap type${r.sales.length === 1 ? '' : 's'} left the store · ${formatCurrency(Number(r.totalAmount))} with GST. ${can('finance.edit') ? 'Send it from Dispatch → Invoices.' : 'Accounts sends it from Dispatch → Invoices.'}`,
      })
      close()
    },
    onError: (e: unknown) => toast({ title: 'Could not record the sale', description: apiMessage(e), variant: 'destructive' }),
  })

  const loadForm = useForm<Load>({ defaultValues: { vehicleNo: '', transporter: '', transporterId: '', lrNo: '', distanceKm: '', ewayBillNo: '', ewayBillDate: '', ewayBillValidUntil: '' } })
  const openLoad = (r: Row) => {
    loadForm.reset({ vehicleNo: r.vehicleNo ?? '', transporter: '', transporterId: '', lrNo: '', distanceKm: '', ewayBillNo: r.ewayBillNo ?? '', ewayBillDate: '', ewayBillValidUntil: '' })
    setLoadOf(r)
  }
  const saveLoad = useMutation({
    mutationFn: (f: Load) => scrapApi.updateSaleLoad(loadOf!.id, Object.fromEntries(Object.entries(f).filter(([, v]) => v !== ''))),
    onSuccess: () => { refresh(); toast({ title: 'Load details saved' }); setLoadOf(null) },
    onError: (e: unknown) => toast({ title: 'Could not save', description: apiMessage(e), variant: 'destructive' }),
  })

  const columns: ColumnDef<Row>[] = [
    { accessorKey: 'saleNo', header: 'Sale', cell: ({ row: { original: r } }) => <div><p className="font-mono font-medium">{r.saleNo}</p><p className="text-xs text-muted-foreground">{formatDate(r.saleDate)}</p></div> },
    {
      id: 'buyer', header: 'Sold to',
      cell: ({ row: { original: r } }) => (
        <div><p className="font-medium">{r.buyerName}</p>
          <p className="text-xs text-muted-foreground">{r.customerName ? 'Customer' : 'Walk-in (before invoices)'}{r.vehicleNo ? ` · ${r.vehicleNo}` : ''}</p></div>
      ), accessorFn: (record) => [record?.buyerName, record?.customerName, record?.buyerPhone, record?.vehicleNo].filter(value => value !== null && value !== undefined).join(' ')},
    { accessorKey: 'scrapTypeName', header: 'Scrap type', meta: { filterType: 'select' } },
    { accessorKey: 'qtyKg', header: 'Weight', cell: ({ getValue }) => <span className="font-semibold">{kg(getValue() as string)}</span>, meta: { filterType: 'number' } },
    { accessorKey: 'ratePerKg', header: 'Price / kg', cell: ({ getValue }) => formatCurrency(Number(getValue())), meta: { filterType: 'number' } },
    { accessorKey: 'amount', header: 'Amount', cell: ({ getValue }) => <span className="font-semibold">{formatCurrency(Number(getValue()))}</span>, meta: { filterType: 'number' } },
    {
      id: 'invoice', header: 'Tax invoice', accessorFn: (r) => r.invoiceNo ?? '',
      cell: ({ row: { original: r } }) => {
        if (!r.invoiceNo) return <span className="text-xs text-muted-foreground">None: sold before scrap was invoiced</span>
        return (
          <div className="flex flex-wrap items-center gap-2">
            {can('finance.view') && r.invoiceId
              ? <Link className="font-mono font-medium text-primary hover:underline" to={`/dispatch/invoices/${r.invoiceId}/print`}>{r.invoiceNo}</Link>
              : <span className="font-mono font-medium">{r.invoiceNo}</span>}
            <StatusBadge status={r.cancelledAt ? 'CANCELLED' : r.invoiceStatus ?? 'DRAFT'} />
          </div>
        )
      },
    },
    { accessorKey: 'ewayBillNo', header: 'E-way bill', cell: ({ getValue }) => getValue() ? <span className="font-mono text-xs">{getValue() as string}</span> : <span className="text-muted-foreground">-</span> },
    { accessorKey: 'doneBy', header: 'Entered by', cell: ({ getValue }) => <span className="text-xs">{(getValue() as string) || '-'}</span> },
  ]

  const used = new Set(lines.map((l) => l.scrapTypeId).filter(Boolean))

  return (
    <div>
      <PageHeader
        title="Scrap Sales"
        description="Scrap that leaves the shop goes on a tax invoice: the stock goes down and the invoice is made together"
        breadcrumbs={[{ label: 'Dispatch' }, { label: 'Scrap Sales' }]}
        actions={can('scrap.sell') && <Button onClick={() => { reset(EMPTY); setOpen(true) }}><Plus className="mr-2 h-4 w-4" />New sale</Button>}
      />
      <DataTable error={tableError0 ? String(tableError0) : undefined} onRetry={() => { void retryTable0() }} capabilities={data?.tableCapabilities}
        onExport={() => tableQuery.exportAll<Row>(params => scrapApi.getSales({ ...params }))}
        columns={columns}
        data={data?.items ?? []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        {...tableQuery.tableProps}
        onEdit={can('scrap.sell') ? openLoad : undefined}
        canEditRow={(r) => !!r.invoiceId && !r.cancelledAt}
        {...del.tableProps} toolbar={del.button} />
      {del.dialog}

      <Modal
        open={open}
        onOpenChange={(o) => { if (!o) close() }}
        title="Sell scrap"
        size="xl"
        footer={<>
          <Button variant="outline" onClick={close}>Cancel</Button>
          <Button onClick={handleSubmit((f) => save.mutate(f))} disabled={save.isPending}>{save.isPending ? 'Saving...' : 'Sell and make invoice'}</Button>
        </>}
      >
        <div className="space-y-5">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <FormField label="Buyer (customer)" required error={errors.customerId?.message} hint="Their GSTIN and state decide the tax. A new buyer: use Add new.">
              <Controller control={control} name="customerId" rules={{ required: 'Pick the buyer' }} render={({ field }) => (
                <CustomerCombobox addNew value={field.value} onChange={field.onChange} placeholder="Pick the buyer" />
              )} />
            </FormField>
            <FormField label="Invoice date" required error={errors.saleDate?.message}>
              <DateInput max={todayISO()} {...register('saleDate', { required: 'Required' })} />
            </FormField>
          </div>

          <div className="space-y-2">
            <p className="text-sm font-medium">Scrap going out</p>
            {fields.map((f, i) => {
              const t = types.find((x) => x.id === lines[i]?.scrapTypeId)
              const w = Number(lines[i]?.qtyKg) || 0
              const r = Number(lines[i]?.ratePerKg)
              return (
                <div key={f.id} className="grid grid-cols-1 items-start gap-3 rounded-md border p-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto]">
                  <FormField label="Scrap type" error={errors.lines?.[i]?.scrapTypeId?.message}>
                    <Controller control={control} name={`lines.${i}.scrapTypeId`} rules={{ required: 'Select the scrap' }} render={({ field }) => (
                      <Select value={field.value} onValueChange={(v) => {
                        field.onChange(v)
                        const pick = types.find((x) => x.id === v)
                        // Suggest the type's price; the sale may use any price
                        if (pick?.ratePerKg != null && !lines[i]?.ratePerKg) setValue(`lines.${i}.ratePerKg`, String(pick.ratePerKg))
                      }}>
                        <SelectTrigger><SelectValue placeholder="Select scrap type" /></SelectTrigger>
                        <SelectContent>{types.filter((x) => x.id === field.value || !used.has(x.id)).map((x) => <SelectItem key={x.id} value={x.id}>{x.name} — {kg(x.onHandKg)} in store</SelectItem>)}</SelectContent>
                      </Select>
                    )} />
                  </FormField>
                  <FormField label="Weight (kg)" error={errors.lines?.[i]?.qtyKg?.message}>
                    <Input type="number" step="0.001" min="0" placeholder="0.000" {...register(`lines.${i}.qtyKg`, {
                      required: 'Required',
                      validate: (v) => (Number(v) > 0 && (!t || Number(v) <= t.onHandKg + 0.0005)) || (Number(v) > 0 ? `Only ${kg(t?.onHandKg)} in store` : 'Must be more than 0'),
                    })} />
                  </FormField>
                  <FormField label="Price per kg (₹)" error={errors.lines?.[i]?.ratePerKg?.message}>
                    <Input type="number" step="0.01" min="0" placeholder="0.00" {...register(`lines.${i}.ratePerKg`, { required: 'Required' })} />
                  </FormField>
                  <FormField label="Amount" hint={t ? `${t.gstRate == null ? 'GST: company default' : `GST ${t.gstRate} %`}` : undefined}>
                    <p className="flex h-10 items-center text-sm font-semibold tabular-nums">{w > 0 && r >= 0 ? formatCurrency(money(w * r)) : '-'}</p>
                  </FormField>
                  <div className="sm:pt-6">
                    <Button type="button" variant="ghost" size="icon" aria-label="Remove this scrap type" disabled={fields.length === 1} onClick={() => remove(i)}><Trash2 className="h-4 w-4" /></Button>
                  </div>
                </div>
              )
            })}
            <Button type="button" variant="outline" size="sm" disabled={used.size >= types.length} onClick={() => append(EMPTY_LINE)}><Plus className="mr-1 h-3.5 w-3.5" />Add another scrap type</Button>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <FormField label="Vehicle no." hint="Needed for the e-way bill">
              <Input className="font-mono" {...register('vehicleNo')} />
            </FormField>
            <FormField label="Transporter">
              <Input {...register('transporter')} />
            </FormField>
            <FormField label="Distance (km)">
              <Input type="number" min="0" max="4000" step="1" {...register('distanceKm')} />
            </FormField>
            <FormField label="Notes" className="md:col-span-3">
              <Textarea rows={1} {...register('notes')} />
            </FormField>
          </div>

          {totalKg > 0 && (
            <div className="rounded-md bg-muted/50 px-3 py-2 text-sm">
              <span className="text-muted-foreground">{kg(totalKg)} · before GST: </span><span className="text-lg font-semibold">{formatCurrency(subtotal)}</span>
              <span className="ml-3 text-muted-foreground">GST and the total are on the invoice.</span>
            </div>
          )}
        </div>
      </Modal>

      <Modal
        open={!!loadOf}
        onOpenChange={(o) => { if (!o) setLoadOf(null) }}
        title={`Load and e-way bill · ${loadOf?.invoiceNo ?? ''}`}
        footer={<>
          <Button variant="outline" onClick={() => setLoadOf(null)}>Cancel</Button>
          <Button onClick={loadForm.handleSubmit((f) => saveLoad.mutate(f))} disabled={saveLoad.isPending}>{saveLoad.isPending ? 'Saving...' : 'Save'}</Button>
        </>}
      >
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <p className="text-sm text-muted-foreground md:col-span-2">All the scrap on this invoice goes in one load, so these details are shared. Fill only what you have; the e-way bill file is made from Dispatch → Invoices.</p>
          <FormField label="Vehicle no."><Input className="font-mono" {...loadForm.register('vehicleNo')} /></FormField>
          <FormField label="Transporter"><Input {...loadForm.register('transporter')} /></FormField>
          <FormField label="Transporter GSTIN / ID"><Input className="font-mono" maxLength={15} {...loadForm.register('transporterId')} /></FormField>
          <FormField label="LR no."><Input {...loadForm.register('lrNo')} /></FormField>
          <FormField label="Distance (km)"><Input type="number" min="0" max="4000" step="1" {...loadForm.register('distanceKm')} /></FormField>
          <FormField label="E-way bill no."><Input className="font-mono" {...loadForm.register('ewayBillNo')} /></FormField>
          <FormField label="E-way bill date"><DateInput {...loadForm.register('ewayBillDate')} /></FormField>
          <FormField label="Valid until"><DateInput {...loadForm.register('ewayBillValidUntil')} /></FormField>
        </div>
      </Modal>
    </div>
  )
}
