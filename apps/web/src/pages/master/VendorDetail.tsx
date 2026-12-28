import { useEffect, useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { isAfter } from 'date-fns'
import { Mail, Phone, CreditCard, Building, FileText, AlertTriangle, Receipt, TrendingUp, Factory, ShoppingCart, Plus, AlertCircle, DollarSign, ChevronRight, ExternalLink, FilePlus, BadgeAlert, Package } from 'lucide-react'
import { DetailPage, DetailHeader } from '@/components/shared/DetailPage'
import { useEditMode, useEditSection, EDITABLE } from '@/components/shared/EditMode'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { DataTable } from '@/components/shared/DataTable'
import { FormField } from '@/components/shared/FormField'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Tabs, TabsContent } from '@/components/ui/tabs'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { Badge } from '@/components/ui/badge'
import { Progress } from '@/components/ui/progress'
import { masterApi } from '@/lib/api'
import { formatDate, formatCurrency, cn } from '@/lib/utils'
import { ColumnDef } from '@tanstack/react-table'
import { type FormData, PriorityBadge, RecordPaymentModal, customerValues, schema } from './customer/CustomerParts'
import { useVendorPurchases, VendorPurchaseTabs, VENDOR_TYPE_LABELS } from './vendor/VendorPurchases'
import { RecordPhotoPanel } from '@/components/shared/PhotoPanel'
import { usePermissions } from '@/hooks/usePermissions'

// ─── Main Component ───────────────────────────────────────────────────────────

/**
 * One page per firm — customers and vendors are one record. Opens in VIEW mode; "Edit" in the sticky top bar turns
 * the Overview into the firm's fields and the one "Save" at the top saves them. Sales tabs (parts, quotes, orders,
 * production, dispatches, complaints, invoices) and purchase tabs (POs, GRNs, supplier performance) sit side by side.
 */
export default function VendorDetail() {
  return (
    <DetailPage>
      <VendorDetailPage />
    </DetailPage>
  )
}

function VendorDetailPage() {
  const { id = '' } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { editing } = useEditMode()
  const [tab, setTab] = useState('overview')
  const [paymentOpen, setPaymentOpen] = useState(false)

  // ── Data fetching ──
  const { data: customer, isLoading } = useQuery({
    queryKey: ['vendor', id],
    queryFn: () => masterApi.getVendor(id),
    enabled: !!id,
  })
  const purchases = useVendorPurchases(id)
  const { can } = usePermissions()
  const { data: ordersRaw , error: tableReadError2, refetch: retryReadTable2 }     = useQuery({ queryKey: ['customer-orders', id],      queryFn: () => masterApi.getCustomerOrders(id),           enabled: !!id })
  const { data: complaintsRaw , error: tableReadError5, refetch: retryReadTable5 } = useQuery({ queryKey: ['customer-complaints', id],  queryFn: () => masterApi.getCustomerComplaints(id),       enabled: !!id })
  const { data: invoicesRaw , error: tableReadError6, refetch: retryReadTable6 }   = useQuery({ queryKey: ['customer-payments', id],    queryFn: () => masterApi.getCustomerPayments(id),         enabled: !!id })
  const { data: itemsRaw , error: tableReadError0, refetch: retryReadTable0 }      = useQuery({ queryKey: ['customer-items', id],       queryFn: () => masterApi.getCustomerItems(id),            enabled: !!id })
  const { data: quotationsRaw , error: tableReadError1, refetch: retryReadTable1 } = useQuery({ queryKey: ['customer-quotations', id],  queryFn: () => masterApi.getCustomerQuotations(id),       enabled: !!id })
  const { data: dispatchRaw , error: tableReadError4, refetch: retryReadTable4 }   = useQuery({ queryKey: ['customer-dispatch', id],    queryFn: () => masterApi.getCustomerDispatchNotes(id),    enabled: !!id })
  const { data: productionRaw , error: tableReadError3, refetch: retryReadTable3 } = useQuery({ queryKey: ['customer-production', id],  queryFn: () => masterApi.getCustomerActiveProduction(id), enabled: !!id })

  const orders:     any[] = ordersRaw?.items     ?? ordersRaw     ?? []
  const complaints: any[] = complaintsRaw?.items  ?? complaintsRaw  ?? []
  const invoices:   any[] = invoicesRaw?.items    ?? invoicesRaw    ?? []
  const custItems:  any[] = itemsRaw?.items       ?? itemsRaw       ?? []
  const quotations: any[] = quotationsRaw?.items  ?? quotationsRaw  ?? []
  const dispatches: any[] = dispatchRaw?.items    ?? dispatchRaw    ?? []
  const production: any[] = productionRaw?.items  ?? productionRaw  ?? []

  // ── KPIs computed by the API (money fields are absent for roles without cost access) ──
  const { data: summary } = useQuery({ queryKey: ['customer-summary', id], queryFn: () => masterApi.getCustomerSummary(id), enabled: !!id })
  const hasFinance       = summary?.totalRevenue !== undefined
  const totalRevenue     = Number(summary?.totalRevenue ?? 0)
  const totalPaid        = Number(summary?.totalPaid ?? 0)
  const totalOutstanding = Number(summary?.totalOutstanding ?? 0)
  /** Credit the customer has with us (a credit note issued after they paid): used on a bill or refunded in Finance → Receivables */
  const creditWithUs     = Number(summary?.creditWithUs ?? 0)
  const overdueCount     = Number(summary?.overdueCount ?? 0)
  const overdueAmount    = Number(summary?.overdueAmount ?? 0)
  const aging: Record<string, number> = summary?.aging ?? {}
  const openComplaints   = Number(summary?.openComplaints ?? 0)
  const onTimePct: number | null        = summary?.onTimePct ?? null
  const quotationWonCount = Number(summary?.quotationWonCount ?? 0)
  const conversionRate: number | null   = summary?.conversionRate ?? null

  // ── Details: edited in place (edit mode, Overview tab), saved with the page's Save ──
  const { register, handleSubmit, reset, setValue, watch, formState: { errors, isDirty } } = useForm<FormData>({ resolver: zodResolver(schema) })
  const watchedType = watch('vendorType')

  // The form follows the saved record; fields you changed and haven't saved are kept
  useEffect(() => {
    if (customer) reset(customerValues(customer), isDirty ? { keepDirtyValues: true } : undefined)
  }, [customer, editing]) // eslint-disable-line react-hooks/exhaustive-deps

  const updateMutation = useMutation({
    mutationFn: (data: FormData) => masterApi.updateVendor(id, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['vendor', id] })
      qc.invalidateQueries({ queryKey: ['vendors'] })
      qc.invalidateQueries({ queryKey: ['customers'] })
    },
  })

  useEditSection('details', isDirty, {
    save: () => new Promise<void>((resolve, reject) => {
      handleSubmit(
        async d => {
          try { await updateMutation.mutateAsync(d); reset(d); resolve() } catch (e) { reject(e) }
        },
        () => { setTab('overview'); reject(new Error('Check the highlighted fields on the Overview tab')) },
      )()
    }),
    discard: () => { if (customer) reset(customerValues(customer)) },
  })

  // ── Column definitions ──
  const orderColumns: ColumnDef<any>[] = [
    { accessorKey: 'soNo',         header: 'SO #',         cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span> },
    { accessorKey: 'customerPoNo', header: 'Customer PO',  cell: ({ getValue }) => (getValue() as string) || '—' },
    { accessorKey: 'soDate',       header: 'Order Date',   cell: ({ getValue }) => formatDate(getValue() as string) , meta: { filterType: 'date' }},
    { accessorKey: 'deliveryDate', header: 'Delivery',     cell: ({ getValue }) => formatDate(getValue() as string) , meta: { filterType: 'date' }},
    { accessorKey: 'status',       header: 'Status',       cell: ({ getValue }) => <StatusBadge status={getValue() as string} /> , meta: { filterType: 'select' }},
    { id: 'go', header: '', cell: ({ row }) => (
      <Button variant="ghost" size="icon" aria-label="Open" onClick={() => navigate(`/sales/orders/${row.original.id}`)}>
        <ChevronRight className="h-4 w-4" />
      </Button>
    )},
  ]

  const quotationColumns: ColumnDef<any>[] = [
    { accessorKey: 'quotNo',      header: 'Quote #',      cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span> },
    { accessorKey: 'createdAt',   header: 'Date',         cell: ({ getValue }) => formatDate(getValue() as string) , meta: { filterType: 'date' }},
    { accessorKey: 'validUntil',  header: 'Valid Until',  cell: ({ getValue }) => formatDate(getValue() as string) , meta: { filterType: 'date' }},
    { accessorKey: 'totalAmount', header: 'Amount',       cell: ({ getValue }) => formatCurrency(parseFloat(getValue() as string) || 0) , meta: { filterType: 'number' }},
    { accessorKey: 'status',      header: 'Status',       cell: ({ getValue }) => <StatusBadge status={getValue() as string} /> , meta: { filterType: 'select' }},
    { id: 'go', header: '', cell: ({ row }) => (
      <Button variant="ghost" size="icon" aria-label="Open" onClick={() => navigate(`/sales/quotations/${row.original.id}`)}>
        <ChevronRight className="h-4 w-4" />
      </Button>
    )},
  ]

  const itemColumns: ColumnDef<any>[] = [
    { accessorKey: 'code',       header: 'Part Code',    cell: ({ getValue }) => <span className="font-mono font-semibold">{getValue() as string}</span> },
    { accessorKey: 'name',       header: 'Description' },
    { accessorKey: 'drawingNo',  header: 'Drawing No',   cell: ({ getValue }) => <span className="font-mono text-sm">{(getValue() as string) || '—'}</span> },
    { accessorKey: 'materialSpec', header: 'Material',   cell: ({ getValue }) => (getValue() as string) || '—' },
    { accessorKey: 'unit',       header: 'Unit' },
    { accessorKey: 'isActive',   header: 'Status',       cell: ({ getValue }) => <StatusBadge status={getValue() ? 'ACTIVE' : 'INACTIVE'} /> , meta: { filterType: 'select' }},
    { id: 'go', header: '', cell: ({ row }) => (
      <Button variant="ghost" size="icon" aria-label="Open" onClick={() => navigate(`/master/items/${row.original.id}`)}>
        <ExternalLink className="h-3.5 w-3.5" />
      </Button>
    )},
  ]

  const productionColumns: ColumnDef<any>[] = [
    { accessorKey: 'woNo',       header: 'Batch',         cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span> },
    { accessorKey: 'soNo',       header: 'SO #',         cell: ({ getValue }) => <span className="font-mono text-sm">{(getValue() as string) || '—'}</span> },
    { accessorKey: 'itemName',   header: 'Part' },
    { accessorKey: 'drawingNo',  header: 'Drawing',      cell: ({ getValue }) => <span className="font-mono text-xs">{(getValue() as string) || '—'}</span> },
    {
      id: 'progress',
      header: 'Progress',
      cell: ({ row }) => {
        const qty     = row.original.qty
        const done    = row.original.qtyCompleted
        const pct     = row.original.progressPct ?? 0
        return (
          <div className="flex items-center gap-2 min-w-[120px]">
            <Progress value={pct} className="h-1.5 flex-1" />
            <span className="text-xs text-muted-foreground whitespace-nowrap">{done}/{qty}</span>
          </div>
        )
      }, accessorFn: (record) => [record?.qty, record?.qtyCompleted, record?.progressPct].filter(value => value !== null && value !== undefined).join(' ')},
    { accessorKey: 'status',   header: 'Status',   cell: ({ getValue }) => <StatusBadge status={getValue() as string} /> , meta: { filterType: 'select' }},
    { accessorKey: 'priority', header: 'Priority', cell: ({ getValue }) => <PriorityBadge priority={getValue() as string} /> , meta: { filterType: 'select' }},
    { accessorKey: 'dueDate',  header: 'Due',      cell: ({ getValue }) => {
      const d = getValue() as string
      if (!d) return '—'
      const overdue = isAfter(new Date(), new Date(d))
      return <span className={overdue ? 'text-red-600 font-medium' : ''}>{formatDate(d)}</span>
    }, meta: { filterType: 'date' }},
    { id: 'go', header: '', cell: ({ row }) => (
      <Button variant="ghost" size="icon" aria-label="Open" onClick={() => navigate(`/production/work-orders/${row.original.id}`)}>
        <ChevronRight className="h-4 w-4" />
      </Button>
    )},
  ]

  const dispatchColumns: ColumnDef<any>[] = [
    { accessorKey: 'dnNo',          header: 'DN #',           cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span> },
    { accessorKey: 'dispatchDate',  header: 'Dispatch Date',  cell: ({ getValue }) => formatDate(getValue() as string) , meta: { filterType: 'date' }},
    { accessorKey: 'transporter',   header: 'Transporter',    cell: ({ getValue }) => (getValue() as string) || '—' },
    { accessorKey: 'vehicleNo',     header: 'Vehicle',        cell: ({ getValue }) => (getValue() as string) || '—' },
    { accessorKey: 'totalQty',      header: 'Qty' , meta: { filterType: 'number' }},
    { accessorKey: 'status',        header: 'Status',         cell: ({ getValue }) => <StatusBadge status={getValue() as string} /> , meta: { filterType: 'select' }},
  ]

  const complaintColumns: ColumnDef<any>[] = [
    { accessorKey: 'complaintNo',   header: 'Complaint #',  cell: ({ getValue }) => <span className="font-mono">{getValue() as string}</span> },
    { accessorKey: 'complaintDate', header: 'Date',         cell: ({ getValue }) => formatDate(getValue() as string) , meta: { filterType: 'date' }},
    { accessorKey: 'severity',      header: 'Severity',     cell: ({ getValue }) => <StatusBadge status={getValue() as string} /> },
    { accessorKey: 'status',        header: 'Status',       cell: ({ getValue }) => <StatusBadge status={getValue() as string} /> , meta: { filterType: 'select' }},
    { accessorKey: 'description',   header: 'Issue',        cell: ({ getValue }) => (
      <span className="text-sm text-muted-foreground line-clamp-1 max-w-[220px]">{getValue() as string}</span>
    )},
  ]

  const invoiceColumns: ColumnDef<any>[] = [
    { accessorKey: 'invNo',       header: 'Invoice #',    cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span> },
    { accessorKey: 'invoiceDate', header: 'Invoice Date', cell: ({ getValue }) => formatDate(getValue() as string) , meta: { filterType: 'date' }},
    { accessorKey: 'dueDate',     header: 'Due Date',     cell: ({ getValue }) => {
      const d = getValue() as string
      if (!d) return '—'
      const overdue = isAfter(new Date(), new Date(d))
      return <span className={overdue ? 'text-red-600 font-medium' : ''}>{formatDate(d)}</span>
    }, meta: { filterType: 'date' }},
    { accessorKey: 'totalAmount', header: 'Amount',       cell: ({ getValue }) => formatCurrency(parseFloat(getValue() as string) || 0) , meta: { filterType: 'number' }},
    { accessorKey: 'paidAmount',  header: 'Paid',         cell: ({ getValue }) => formatCurrency(parseFloat(getValue() as string) || 0) , meta: { filterType: 'number' }},
    {
      id: 'balance',
      header: 'Balance',
      cell: ({ row }) => {
        const bal = Number(row.original.balance ?? 0)
        return <span className={bal > 0 ? 'font-semibold text-red-600' : 'text-emerald-600'}>{formatCurrency(bal)}</span>
      }, accessorFn: (record) => record?.balance},
    { accessorKey: 'status', header: 'Status', cell: ({ getValue }) => <StatusBadge status={getValue() as string} /> , meta: { filterType: 'select' }},
  ]

  if (isLoading) return <MachineLoader label="Loading vendor..." />

  return (
    <div className="space-y-4">
      <Tabs value={tab} onValueChange={setTab}>
        <DetailHeader
          breadcrumbs={[{ label: 'Master Data' }, { label: 'Vendors', href: '/master/vendors' }, { label: customer?.name ?? '' }]}
          title={customer?.name ?? ''}
          badges={customer && <StatusBadge status={customer.isActive ? 'ACTIVE' : 'INACTIVE'} />}
          subtitle={<>
            Code <span className="font-mono text-foreground">{customer?.code ?? ''}</span>
            {customer?.gstNumber && <> · GST <span className="font-mono text-foreground">{customer.gstNumber}</span></>}
            {customer?.city && <> · {customer.city}</>}
            {customer?.vendorType && <> · {VENDOR_TYPE_LABELS[customer.vendorType] ?? customer.vendorType}</>}
            {' '}· Credit terms {customer?.creditTermsDays ?? 30} days
          </>}
          backTo="/master/vendors"
          // New RFQ / New SO only open other pages; Record Payment changes data, so it is an edit-mode action
          actions={<>
            <Button variant="outline" onClick={() => navigate('/sales/rfq')}>
              <FilePlus className="mr-1.5 h-4 w-4" /> New RFQ
            </Button>
            <Button variant="outline" onClick={() => navigate('/sales/orders')}>
              <ShoppingCart className="mr-1.5 h-4 w-4" /> New SO
            </Button>
            {editing && (
              <Button variant="outline" onClick={() => setPaymentOpen(true)} disabled={invoices.length === 0}>
                <DollarSign className="mr-1.5 h-4 w-4" /> Record Payment
              </Button>
            )}
          </>}
          tabs={[
            { value: 'overview', label: 'Overview' },
            { value: 'parts', label: <>Parts {custItems.length > 0 && <Badge variant="secondary" className="ml-1">{custItems.length}</Badge>}</> },
            { value: 'quotations', label: <>Quotes {quotations.length > 0 && <Badge variant="secondary" className="ml-1">{quotations.length}</Badge>}</> },
            { value: 'orders', label: <>Orders {orders.length > 0 && <Badge variant="secondary" className="ml-1">{orders.length}</Badge>}</> },
            { value: 'production', label: <>Production {production.length > 0 && <Badge variant="secondary" className="ml-1 bg-amber-100 text-amber-700">{production.length}</Badge>}</> },
            { value: 'dispatch', label: <>Dispatches {dispatches.length > 0 && <Badge variant="secondary" className="ml-1">{dispatches.length}</Badge>}</> },
            { value: 'complaints', label: <>Complaints {openComplaints > 0 && <Badge variant="secondary" className="ml-1 bg-red-100 text-red-700">{openComplaints}</Badge>}</> },
            { value: 'invoices', label: <>Invoices {invoices.length > 0 && <Badge variant="secondary" className="ml-1">{invoices.length}</Badge>}</> },
            { value: 'pending', label: <>Pending POs {purchases.pendingPos.length > 0 && <Badge variant="secondary" className="ml-1 bg-amber-100 text-amber-700">{purchases.pendingPos.length}</Badge>}</> },
            { value: 'po-history', label: <>Purchase Orders {purchases.pos.length > 0 && <Badge variant="secondary" className="ml-1">{purchases.pos.length}</Badge>}</> },
            { value: 'grn-history', label: 'Goods received' },
            { value: 'supplier', label: 'Supplier rating' },
          ]}
        />

        <div className="mt-4 space-y-4">
          {/* Overdue alert */}
          {overdueAmount > 0 && (
            <div className="flex items-center gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3">
              <BadgeAlert className="h-5 w-5 text-red-500 shrink-0" />
              <p className="text-sm font-medium text-red-800">
                {overdueCount} overdue invoice{overdueCount > 1 ? 's' : ''} totalling{' '}
                <span className="font-bold">{formatCurrency(overdueAmount)}</span>. Follow up required.
              </p>
              {editing && (
                <Button size="sm" variant="outline" className="ml-auto border-red-300 text-red-700 hover:bg-red-100"
                  onClick={() => setPaymentOpen(true)}>
                  Record Payment
                </Button>
              )}
            </div>
          )}

          {/* Overdue purchase orders */}
          {purchases.overdueCount > 0 && (
            <div className="flex items-center gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3">
              <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0" />
              <p className="text-sm font-medium text-amber-800">
                {purchases.overdueCount} purchase order{purchases.overdueCount > 1 ? 's are' : ' is'} past the expected delivery date.
              </p>
            </div>
          )}

          {/* KPI strip */}
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            {[
              { label: 'Total Orders',     value: orders.length,               icon: FileText,       color: 'text-blue-500' },
              { label: 'Total Revenue',    value: hasFinance ? formatCurrency(totalRevenue) : '—', icon: TrendingUp,     color: 'text-emerald-500' },
              { label: 'Outstanding',      value: hasFinance ? formatCurrency(totalOutstanding) : '—', icon: Receipt,    color: totalOutstanding > 0 ? 'text-amber-500' : 'text-emerald-500' },
              { label: 'Open Complaints',  value: openComplaints,              icon: AlertTriangle,  color: openComplaints > 0 ? 'text-red-500' : 'text-slate-400' },
            ].map(({ label, value, icon: Icon, color }) => (
              <Card key={label} className="shadow-sm">
                <CardContent className="p-4 flex items-center gap-3">
                  <Icon className={cn('h-9 w-9 shrink-0 rounded-lg p-2 bg-muted', color)} />
                  <div>
                    <p className="text-xs text-muted-foreground uppercase tracking-wide">{label}</p>
                    <p className="text-xl font-bold text-foreground">{value}</p>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>

        {/* ── OVERVIEW ── (kept mounted so unsaved detail changes survive switching tabs) */}
        <TabsContent value="overview" forceMount className="mt-4 data-[state=inactive]:hidden">
          {/* The firm's details beside its photos (shop front, products, visiting card…) */}
          <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <div className="grid gap-4 md:grid-cols-2">
            {/* Details: the fields themselves in edit mode, read-only contact card in view mode */}
            {editing ? (
            <Card className="md:col-span-2">
              <CardHeader className="flex flex-row items-center justify-between pb-3">
                <CardTitle className="text-sm">Vendor Details</CardTitle>
                <span className="text-xs text-primary">Edit the fields below · saved with <b>Save</b> at the top</span>
              </CardHeader>
              <CardContent>
                <form className="grid grid-cols-2 gap-4" onSubmit={e => e.preventDefault()}>
                  <FormField label="Code" required error={errors.code?.message}><Input {...register('code')} className={EDITABLE} /></FormField>
                  <FormField label="Name" required error={errors.name?.message}><Input {...register('name')} className={EDITABLE} /></FormField>
                  <FormField label="Contact Person" error={errors.contactPerson?.message}><Input {...register('contactPerson')} className={EDITABLE} /></FormField>
                  <FormField label="Phone" error={errors.phone?.message}><Input {...register('phone')} type="tel" className={EDITABLE} /></FormField>
                  <FormField label="Email" error={errors.email?.message}><Input {...register('email')} type="email" className={EDITABLE} /></FormField>
                  <FormField label="GST Number" error={errors.gstNumber?.message}><Input {...register('gstNumber')} placeholder="29AAAAA0000A1Z5" className={EDITABLE} /></FormField>
                  <FormField label="Prefix" error={errors.prefix?.message} hint="Short code of the firm"><Input {...register('prefix')} maxLength={10} placeholder="e.g. GLB" className={`uppercase ${EDITABLE}`} /></FormField>
                  <FormField label="City" error={errors.city?.message}><Input {...register('city')} className={EDITABLE} /></FormField>
                  <FormField label="State" error={errors.state?.message}><Input {...register('state')} className={EDITABLE} /></FormField>
                  <FormField label="PIN code" error={errors.pincode?.message} hint="Needed on e-invoices and e-way bills"><Input {...register('pincode')} inputMode="numeric" maxLength={6} className={EDITABLE} /></FormField>
                  <FormField label="Credit Terms (days)" error={errors.creditTermsDays?.message} hint="Days they have to pay your invoices"><Input {...register('creditTermsDays')} type="number" min={0} className={EDITABLE} /></FormField>
                  <FormField label="Supplies" error={errors.vendorType?.message} hint="What you buy from them">
                    {/* Radix sends '' when the form resets under it: ignore it, or Supplies goes blank and the save fails */}
                    <Select value={watchedType} onValueChange={(t) => { if (t) setValue('vendorType', t as FormData['vendorType'], { shouldDirty: true }) }}>
                      <SelectTrigger className={EDITABLE}><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="MATERIAL">Material Supplier</SelectItem>
                        <SelectItem value="SERVICE">Service Provider</SelectItem>
                        <SelectItem value="BOTH">Material & Service</SelectItem>
                      </SelectContent>
                    </Select>
                  </FormField>
                  <FormField label="Payment Terms" error={errors.paymentTerms?.message} hint="How you pay their bills"><Input {...register('paymentTerms')} placeholder="Net 30" className={EDITABLE} /></FormField>
                  <FormField label="Address" error={errors.address?.message} className="col-span-2"><Textarea {...register('address')} rows={2} className={EDITABLE} /></FormField>
                  <FormField label="Notes" error={errors.notes?.message} className="col-span-2"><Textarea {...register('notes')} rows={2} className={EDITABLE} /></FormField>
                </form>
              </CardContent>
            </Card>
            ) : (
            <Card>
              <CardHeader className="pb-3"><CardTitle className="text-sm">Contact Information</CardTitle></CardHeader>
              <CardContent className="space-y-3 text-sm">
                <div>
                  <p className="text-xs text-muted-foreground">Contact Person</p>
                  <p className="font-medium mt-0.5">{customer?.contactPerson || '—'}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Phone</p>
                  {customer?.phone
                    ? <a href={`tel:${customer.phone}`} className="font-medium text-primary hover:underline flex items-center gap-1.5 mt-0.5">
                        <Phone className="h-3.5 w-3.5" />{customer.phone}
                      </a>
                    : <p className="text-muted-foreground">—</p>}
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Email</p>
                  {customer?.email
                    ? <a href={`mailto:${customer.email}`} className="font-medium text-primary hover:underline flex items-center gap-1.5 mt-0.5">
                        <Mail className="h-3.5 w-3.5" />{customer.email}
                      </a>
                    : <p className="text-muted-foreground">—</p>}
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Location</p>
                  <p className="font-medium mt-0.5">{[customer?.city, customer?.state, customer?.pincode].filter(Boolean).join(', ') || '—'}</p>
                </div>
                {customer?.address && (
                  <div>
                    <p className="text-xs text-muted-foreground">Address</p>
                    <p className="mt-0.5 text-muted-foreground">{customer.address}</p>
                  </div>
                )}
                <div className="flex items-center gap-2 pt-1 border-t">
                  <Building className="h-3.5 w-3.5 text-muted-foreground" />
                  <div>
                    <p className="text-xs text-muted-foreground">GST</p>
                    <p className="font-mono font-medium">{customer?.gstNumber || '—'}</p>
                    <p className="mt-1 text-xs text-muted-foreground">Prefix</p>
                    <p className="font-mono font-medium">{customer?.prefix || '—'}</p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <CreditCard className="h-3.5 w-3.5 text-muted-foreground" />
                  <div>
                    <p className="text-xs text-muted-foreground">Credit Terms</p>
                    <p className="font-medium">{customer?.creditTermsDays ?? 30} days</p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <StatusBadge status={customer?.isActive ? 'ACTIVE' : 'INACTIVE'} />
                </div>
                <div className="border-t pt-3">
                  <p className="text-xs text-muted-foreground">Supplies</p>
                  <p className="font-medium">{customer?.vendorType ? VENDOR_TYPE_LABELS[customer.vendorType] ?? customer.vendorType : '—'}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Payment Terms</p>
                  <p className="font-medium">{customer?.paymentTerms || '—'}</p>
                </div>
                {customer?.notes && (
                  <div>
                    <p className="text-xs text-muted-foreground">Notes</p>
                    <p className="whitespace-pre-wrap text-muted-foreground">{customer.notes}</p>
                  </div>
                )}
              </CardContent>
            </Card>
            )}

            {/* Financial Health */}
            {hasFinance && <Card>
              <CardHeader className="pb-3"><CardTitle className="text-sm">Financial Health</CardTitle></CardHeader>
              <CardContent className="space-y-4 text-sm">
                <div className="flex justify-between">
                  <span className="text-muted-foreground" title="Sent invoices less their credit notes (drafts and cancelled invoices are not counted)">Total Billed</span>
                  <span className="font-semibold">{formatCurrency(totalRevenue)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Total Received</span>
                  <span className="font-semibold text-emerald-600">{formatCurrency(totalPaid)}</span>
                </div>
                <div className="flex justify-between border-t pt-2">
                  <span className="text-muted-foreground font-medium">Outstanding</span>
                  <span className={cn('font-bold', totalOutstanding > 0 ? 'text-amber-600' : 'text-emerald-600')}>
                    {formatCurrency(totalOutstanding)}
                  </span>
                </div>
                {creditWithUs > 0 && (
                  <div className="flex justify-between" title="Credit notes issued after the customer had paid. Use it on their next invoice or refund it in Finance → Accounts Receivable.">
                    <span className="font-medium text-emerald-700">Credit with us</span>
                    <span className="font-bold text-emerald-700">{formatCurrency(creditWithUs)}</span>
                  </div>
                )}
                {overdueAmount > 0 && (
                  <div className="flex justify-between">
                    <span className="text-red-600 font-medium flex items-center gap-1">
                      <AlertCircle className="h-3.5 w-3.5" /> Overdue
                    </span>
                    <span className="font-bold text-red-600">{formatCurrency(overdueAmount)}</span>
                  </div>
                )}

                {/* Aging buckets */}
                {overdueAmount > 0 && (
                  <div className="space-y-1.5 border-t pt-3">
                    <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Aging (overdue)</p>
                    {(Object.entries(aging) as [string, number][]).filter(([, v]) => v > 0).map(([label, val]) => (
                      <div key={label} className="flex justify-between text-xs">
                        <span className="text-muted-foreground">{label} days</span>
                        <span className="font-medium text-red-600">{formatCurrency(val)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>}

            {/* Performance */}
            <Card>
              <CardHeader className="pb-3"><CardTitle className="text-sm">Performance</CardTitle></CardHeader>
              <CardContent className="space-y-4 text-sm">
                <div>
                  <div className="flex justify-between mb-1">
                    <span className="text-muted-foreground">On-Time Delivery</span>
                    <span className="font-semibold">{onTimePct !== null ? `${onTimePct}%` : '—'}</span>
                  </div>
                  {onTimePct !== null && <Progress value={onTimePct} className="h-1.5" />}
                </div>
                <div>
                  <div className="flex justify-between mb-1">
                    <span className="text-muted-foreground">Quote Conversion</span>
                    <span className="font-semibold">{conversionRate !== null ? `${conversionRate}%` : '—'}</span>
                  </div>
                  {conversionRate !== null && <Progress value={conversionRate} className="h-1.5" />}
                </div>
                <div className="border-t pt-3 space-y-2">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Total Dispatches</span>
                    <span className="font-semibold">{dispatches.length}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Quotes Sent</span>
                    <span className="font-semibold">{quotations.length}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Quotes Won</span>
                    <span className="font-semibold text-emerald-600">{quotationWonCount}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Active batches</span>
                    <span className={cn('font-semibold', production.length > 0 ? 'text-blue-600' : '')}>{production.length}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Parts Manufactured</span>
                    <span className="font-semibold">{custItems.length}</span>
                  </div>
                </div>
                {customer?.notes && (
                  <div className="border-t pt-3">
                    <p className="text-xs text-muted-foreground mb-1">Notes</p>
                    <p className="text-muted-foreground whitespace-pre-line text-xs">{customer.notes}</p>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Purchasing: what we buy from them */}
            <Card>
              <CardHeader className="pb-3"><CardTitle className="text-sm flex items-center gap-2"><Package className="h-4 w-4" />Purchasing</CardTitle></CardHeader>
              <CardContent className="space-y-3 text-sm">
                <div className="flex justify-between"><span className="text-muted-foreground">Supplies</span><span className="font-medium">{VENDOR_TYPE_LABELS[customer?.vendorType ?? ''] ?? '—'}</span></div>
                <div className="flex justify-between"><span className="text-muted-foreground">Payment Terms</span><span className="font-medium">{customer?.paymentTerms || '—'}</span></div>
                <div className="border-t pt-3 space-y-2">
                  <div className="flex justify-between"><span className="text-muted-foreground">Purchase Orders</span><span className="font-semibold">{purchases.pos.length}</span></div>
                  <div className="flex justify-between"><span className="text-muted-foreground">Pending</span><span className={cn('font-semibold', purchases.pendingPos.length > 0 ? 'text-amber-600' : '')}>{purchases.pendingPos.length}</span></div>
                  {purchases.totalSpend !== undefined && <div className="flex justify-between"><span className="text-muted-foreground">Total Spend</span><span className="font-semibold">{formatCurrency(Number(purchases.totalSpend ?? 0))}</span></div>}
                  <div className="flex justify-between"><span className="text-muted-foreground">On-time Delivery</span><span className="font-semibold">{purchases.deliveredCount ? `${purchases.onTimeDeliveryPct}%` : '—'}</span></div>
                </div>
              </CardContent>
            </Card>
          </div>
          {id && <RecordPhotoPanel entity="vendor" id={id} canEdit={can('vendors.edit')} className="order-first lg:order-last lg:sticky lg:top-20" />}
          </div>
        </TabsContent>

        {/* ── PARTS ── */}
        <TabsContent value="parts" className="mt-4">
          <div className="mb-3 flex items-center justify-between">
            <p className="text-sm text-muted-foreground">{custItems.length} part{custItems.length !== 1 ? 's' : ''} registered for this customer</p>
            <Button size="sm" onClick={() => navigate('/master/items')}>
              <Plus className="mr-1.5 h-4 w-4" /> Add Part
            </Button>
          </div>
          <DataTable<NonNullable<typeof custItems>[number], unknown> error={tableReadError0 ? String(tableReadError0) : undefined} onRetry={() => { void retryReadTable0() }} tableId="pages-master-customer-detail-1" columns={itemColumns} data={custItems} emptyMessage="No parts registered for this customer yet" />
        </TabsContent>

        {/* ── QUOTATIONS ── */}
        <TabsContent value="quotations" className="mt-4">
          <div className="mb-3 flex items-center justify-between">
            <p className="text-sm text-muted-foreground">
              {quotationWonCount} won of {quotations.length} sent
              {conversionRate !== null && <span className="ml-2 font-medium text-foreground">({conversionRate}% conversion)</span>}
            </p>
            <Button size="sm" onClick={() => navigate('/sales/quotations')}>
              <Plus className="mr-1.5 h-4 w-4" /> New Quotation
            </Button>
          </div>
          <DataTable<NonNullable<typeof quotations>[number], unknown> error={tableReadError1 ? String(tableReadError1) : undefined} onRetry={() => { void retryReadTable1() }} tableId="pages-master-customer-detail-2" columns={quotationColumns} data={quotations} emptyMessage="No quotations sent to this customer" />
        </TabsContent>

        {/* ── ORDERS ── */}
        <TabsContent value="orders" className="mt-4">
          <div className="mb-3 flex items-center justify-between">
            <p className="text-sm text-muted-foreground">{orders.length} sales order{orders.length !== 1 ? 's' : ''}</p>
            <Button size="sm" onClick={() => navigate('/sales/orders')}>
              <Plus className="mr-1.5 h-4 w-4" /> New Order
            </Button>
          </div>
          <DataTable<NonNullable<typeof orders>[number], unknown> error={tableReadError2 ? String(tableReadError2) : undefined} onRetry={() => { void retryReadTable2() }} tableId="pages-master-customer-detail-3" columns={orderColumns} data={orders} emptyMessage="No orders placed by this customer" />
        </TabsContent>

        {/* ── PRODUCTION ── */}
        <TabsContent value="production" className="mt-4">
          {production.length === 0 ? (
            <div className="rounded-lg border bg-card p-10 text-center">
              <Factory className="h-12 w-12 text-muted-foreground/40 mx-auto mb-3" />
              <p className="font-medium text-foreground">No active batches</p>
              <p className="text-sm text-muted-foreground mt-1">All production for this customer is complete or not yet started.</p>
            </div>
          ) : (
            <>
              <div className="mb-3 flex items-center gap-2">
                <span className="h-2 w-2 rounded-full bg-amber-500 animate-pulse" />
                <p className="text-sm font-medium">{production.length} batch{production.length !== 1 ? 's' : ''} in production</p>
              </div>
              <DataTable<NonNullable<typeof production>[number], unknown> error={tableReadError3 ? String(tableReadError3) : undefined} onRetry={() => { void retryReadTable3() }} tableId="pages-master-customer-detail-4" columns={productionColumns} data={production} emptyMessage="No active production" />
            </>
          )}
        </TabsContent>

        {/* ── DISPATCHES ── */}
        <TabsContent value="dispatch" className="mt-4">
          <DataTable<NonNullable<typeof dispatches>[number], unknown> error={tableReadError4 ? String(tableReadError4) : undefined} onRetry={() => { void retryReadTable4() }} tableId="pages-master-customer-detail-5" columns={dispatchColumns} data={dispatches} emptyMessage="No dispatch notes for this customer" />
        </TabsContent>

        {/* ── COMPLAINTS ── */}
        <TabsContent value="complaints" className="mt-4">
          <div className="mb-3 flex items-center justify-between">
            <p className="text-sm text-muted-foreground">
              {openComplaints > 0 && <span className="text-red-600 font-medium">{openComplaints} open · </span>}
              {complaints.length} total
            </p>
          </div>
          <DataTable<NonNullable<typeof complaints>[number], unknown> error={tableReadError5 ? String(tableReadError5) : undefined} onRetry={() => { void retryReadTable5() }} tableId="pages-master-customer-detail-6" columns={complaintColumns} data={complaints} emptyMessage="No complaints on record — great!" />
        </TabsContent>

        {/* ── INVOICES ── */}
        <TabsContent value="invoices" className="mt-4">
          <div className="mb-3 flex items-center justify-between">
            <p className="text-sm text-muted-foreground">
              {overdueCount > 0 && <span className="text-red-600 font-medium">{overdueCount} overdue · </span>}
              {invoices.length} total
            </p>
            {editing && (
              <Button size="sm" onClick={() => setPaymentOpen(true)} disabled={invoices.length === 0}>
                <DollarSign className="mr-1.5 h-4 w-4" /> Record Payment
              </Button>
            )}
          </div>
          <DataTable<NonNullable<typeof invoices>[number], unknown> error={tableReadError6 ? String(tableReadError6) : undefined} onRetry={() => { void retryReadTable6() }} tableId="pages-master-customer-detail-7" columns={invoiceColumns} data={invoices} emptyMessage="No invoices raised for this customer" />
        </TabsContent>

        {/* ── PURCHASES: pending POs, PO / GRN history, supplier performance ── */}
        <VendorPurchaseTabs p={purchases} />
      </Tabs>

      {/* Record Payment Modal */}
      <RecordPaymentModal
        open={paymentOpen}
        onClose={() => setPaymentOpen(false)}
        invoices={invoices}
        customerId={id}
      />
    </div>
  )
}
