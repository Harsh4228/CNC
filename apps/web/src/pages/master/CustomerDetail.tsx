import { useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { format, differenceInDays, isAfter } from 'date-fns'
import {
  ArrowLeft, Mail, Phone, MapPin, CreditCard, Building, Edit,
  FileText, AlertTriangle, Receipt, TrendingUp, Package,
  Truck, Factory, ShoppingCart, Plus, CheckCircle2, Clock,
  AlertCircle, DollarSign, BarChart3, ChevronRight, ExternalLink,
  FilePlus, BadgeAlert,
} from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { DataTable } from '@/components/shared/DataTable'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Skeleton } from '@/components/ui/skeleton'
import { Badge } from '@/components/ui/badge'
import { Progress } from '@/components/ui/progress'
import { masterApi, salesApi, financeApi } from '@/lib/api'
import { formatDate, formatCurrency, cn } from '@/lib/utils'
import { toast } from '@/components/ui/use-toast'
import { ColumnDef } from '@tanstack/react-table'

// ─── Edit form schema ─────────────────────────────────────────────────────────

const schema = z.object({
  code:            z.string().min(1, 'Required'),
  name:            z.string().min(1, 'Required'),
  contactPerson:   z.string().min(1, 'Required'),
  phone:           z.string().min(1, 'Required'),
  email:           z.string().email('Enter a valid email').or(z.literal('')).optional(),
  address:         z.string().optional(),
  city:            z.string().optional(),
  state:           z.string().optional(),
  gstNumber:       z.string().optional(),
  creditTermsDays: z.coerce.number().min(0).default(30),
  notes:           z.string().optional(),
})
type FormData = z.infer<typeof schema>

// ─── Helpers ──────────────────────────────────────────────────────────────────

function ageBucket(dueDate: string | null): '0-30' | '31-60' | '61-90' | '90+' | 'current' {
  if (!dueDate) return 'current'
  const days = differenceInDays(new Date(), new Date(dueDate))
  if (days <= 0) return 'current'
  if (days <= 30) return '0-30'
  if (days <= 60) return '31-60'
  if (days <= 90) return '61-90'
  return '90+'
}

function PriorityBadge({ priority }: { priority: string }) {
  const styles: Record<string, string> = {
    LOW:      'bg-slate-100 text-slate-600',
    MEDIUM:   'bg-blue-100 text-blue-700',
    HIGH:     'bg-amber-100 text-amber-700',
    CRITICAL: 'bg-red-100 text-red-700',
  }
  return (
    <span className={cn('inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium', styles[priority] ?? 'bg-slate-100 text-slate-600')}>
      {priority}
    </span>
  )
}

// ─── Record Payment Modal ─────────────────────────────────────────────────────

function RecordPaymentModal({
  open, onClose, invoices, customerId,
}: { open: boolean; onClose: () => void; invoices: any[]; customerId: string }) {
  const qc = useQueryClient()
  const [form, setForm] = useState({ invoiceId: '', amount: '', paymentMode: 'NEFT', referenceNo: '', notes: '' })
  const [error, setError] = useState('')

  const unpaid = invoices.filter(inv => inv.status !== 'PAID' && inv.status !== 'CANCELLED')
  const selected = unpaid.find(inv => inv.id === form.invoiceId)
  const balance = selected ? (parseFloat(selected.totalAmount) - parseFloat(selected.paidAmount || '0')) : 0

  const mutation = useMutation({
    mutationFn: (data: unknown) => financeApi.recordPayment(data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['customer-payments', customerId] })
      toast({ title: 'Payment recorded successfully' })
      onClose()
      setForm({ invoiceId: '', amount: '', paymentMode: 'NEFT', referenceNo: '', notes: '' })
      setError('')
    },
    onError: (err: any) => setError(err?.response?.data?.message ?? 'Failed to record payment'),
  })

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.invoiceId || !form.amount) { setError('Invoice and amount are required'); return }
    mutation.mutate({
      invoiceId: form.invoiceId,
      amount: parseFloat(form.amount),
      paymentMode: form.paymentMode,
      referenceNo: form.referenceNo || undefined,
      notes: form.notes || undefined,
      paymentDate: new Date().toISOString(),
    })
  }

  return (
    <Modal open={open} onOpenChange={onClose} title="Record Payment" size="md">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="text-sm font-medium block mb-1.5">Invoice</label>
          <select className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
            value={form.invoiceId} onChange={e => setForm(f => ({ ...f, invoiceId: e.target.value }))}>
            <option value="">Select invoice…</option>
            {unpaid.map(inv => (
              <option key={inv.id} value={inv.id}>
                {inv.invNo} — Balance: {formatCurrency(parseFloat(inv.totalAmount) - parseFloat(inv.paidAmount || '0'))}
              </option>
            ))}
          </select>
        </div>
        {selected && (
          <div className="rounded-md bg-amber-50 border border-amber-200 p-3 text-sm">
            <p className="font-medium text-amber-900">Invoice {selected.invNo}</p>
            <p className="text-amber-700 mt-0.5">
              Total: {formatCurrency(parseFloat(selected.totalAmount))} &nbsp;·&nbsp;
              Paid: {formatCurrency(parseFloat(selected.paidAmount || '0'))} &nbsp;·&nbsp;
              <span className="font-semibold">Due: {formatCurrency(balance)}</span>
            </p>
          </div>
        )}
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="text-sm font-medium block mb-1.5">Amount (₹)</label>
            <Input type="number" step="0.01" min="0.01" placeholder="0.00"
              value={form.amount} onChange={e => setForm(f => ({ ...f, amount: e.target.value }))} />
          </div>
          <div>
            <label className="text-sm font-medium block mb-1.5">Payment Mode</label>
            <select className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
              value={form.paymentMode} onChange={e => setForm(f => ({ ...f, paymentMode: e.target.value }))}>
              {['CASH', 'CHEQUE', 'NEFT', 'RTGS', 'UPI'].map(m => <option key={m} value={m}>{m}</option>)}
            </select>
          </div>
        </div>
        <div>
          <label className="text-sm font-medium block mb-1.5">Reference / UTR No.</label>
          <Input placeholder="UTR or cheque number" value={form.referenceNo}
            onChange={e => setForm(f => ({ ...f, referenceNo: e.target.value }))} />
        </div>
        <div>
          <label className="text-sm font-medium block mb-1.5">Notes (optional)</label>
          <Textarea rows={2} placeholder="Any remarks…" value={form.notes}
            onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} />
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <Button type="submit" className="w-full" disabled={mutation.isPending}>
          {mutation.isPending ? 'Recording…' : 'Record Payment'}
        </Button>
      </form>
    </Modal>
  )
}

// ─── Main Component ───────────────────────────────────────────────────────────

export default function CustomerDetail() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [editOpen, setEditOpen] = useState(false)
  const [paymentOpen, setPaymentOpen] = useState(false)

  // ── Data fetching ──
  const { data: customer, isLoading } = useQuery({
    queryKey: ['customer', id],
    queryFn: () => masterApi.getCustomer(id!),
  })
  const { data: ordersRaw }     = useQuery({ queryKey: ['customer-orders', id],      queryFn: () => masterApi.getCustomerOrders(id!),           enabled: !!id })
  const { data: complaintsRaw } = useQuery({ queryKey: ['customer-complaints', id],  queryFn: () => masterApi.getCustomerComplaints(id!),       enabled: !!id })
  const { data: invoicesRaw }   = useQuery({ queryKey: ['customer-payments', id],    queryFn: () => masterApi.getCustomerPayments(id!),         enabled: !!id })
  const { data: itemsRaw }      = useQuery({ queryKey: ['customer-items', id],       queryFn: () => masterApi.getCustomerItems(id!),            enabled: !!id })
  const { data: quotationsRaw } = useQuery({ queryKey: ['customer-quotations', id],  queryFn: () => masterApi.getCustomerQuotations(id!),       enabled: !!id })
  const { data: dispatchRaw }   = useQuery({ queryKey: ['customer-dispatch', id],    queryFn: () => masterApi.getCustomerDispatchNotes(id!),    enabled: !!id })
  const { data: productionRaw } = useQuery({ queryKey: ['customer-production', id],  queryFn: () => masterApi.getCustomerActiveProduction(id!), enabled: !!id })

  const orders:     any[] = ordersRaw?.items     ?? ordersRaw     ?? []
  const complaints: any[] = complaintsRaw?.items  ?? complaintsRaw  ?? []
  const invoices:   any[] = invoicesRaw?.items    ?? invoicesRaw    ?? []
  const custItems:  any[] = itemsRaw?.items       ?? itemsRaw       ?? []
  const quotations: any[] = quotationsRaw?.items  ?? quotationsRaw  ?? []
  const dispatches: any[] = dispatchRaw?.items    ?? dispatchRaw    ?? []
  const production: any[] = productionRaw?.items  ?? productionRaw  ?? []

  // ── Financial calculations ──
  const totalRevenue   = invoices.reduce((s, inv) => s + (parseFloat(inv.totalAmount) || 0), 0)
  const totalPaid      = invoices.reduce((s, inv) => s + (parseFloat(inv.paidAmount)  || 0), 0)
  const totalOutstanding = totalRevenue - totalPaid
  const overdueInvoices  = invoices.filter(inv => inv.dueDate && isAfter(new Date(), new Date(inv.dueDate)) && inv.status !== 'PAID' && inv.status !== 'CANCELLED')
  const overdueAmount    = overdueInvoices.reduce((s, inv) => s + ((parseFloat(inv.totalAmount) || 0) - (parseFloat(inv.paidAmount) || 0)), 0)

  // Payment aging
  const aging = { '0-30': 0, '31-60': 0, '61-90': 0, '90+': 0 }
  for (const inv of overdueInvoices) {
    const b = (parseFloat(inv.totalAmount) || 0) - (parseFloat(inv.paidAmount) || 0)
    const bucket = ageBucket(inv.dueDate)
    if (bucket !== 'current') aging[bucket] += b
  }

  // ── Performance ──
  const openComplaints     = complaints.filter(c => c.status === 'OPEN' || c.status === 'IN_PROGRESS').length
  const dispatchedOrders   = dispatches.filter(d => d.status === 'DISPATCHED' || d.status === 'DELIVERED').length
  const onTimeDispatches   = dispatches.filter(d => {
    if (!d.dispatchDate) return false
    const so = orders.find(o => o.id === d.soId)
    if (!so?.deliveryDate) return true
    return !isAfter(new Date(d.dispatchDate), new Date(so.deliveryDate))
  }).length
  const onTimePct = dispatchedOrders > 0 ? Math.round((onTimeDispatches / dispatchedOrders) * 100) : null
  const quotationWonCount  = quotations.filter(q => q.status === 'ACCEPTED').length
  const conversionRate     = quotations.length > 0 ? Math.round((quotationWonCount / quotations.length) * 100) : null

  // ── Edit form ──
  const { register, handleSubmit, reset, formState: { errors } } = useForm<FormData>({ resolver: zodResolver(schema) })

  const updateMutation = useMutation({
    mutationFn: (data: FormData) => masterApi.updateCustomer(id!, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['customer', id] })
      qc.invalidateQueries({ queryKey: ['customers'] })
      toast({ title: 'Customer updated' })
      setEditOpen(false)
    },
    onError: (err: any) => toast({ title: 'Error', description: err?.response?.data?.message, variant: 'destructive' }),
  })

  const openEdit = () => {
    if (!customer) return
    reset({
      code: customer.code, name: customer.name, contactPerson: customer.contactPerson,
      phone: customer.phone, email: customer.email ?? '', address: customer.address ?? '',
      city: customer.city ?? '', state: customer.state ?? '', gstNumber: customer.gstNumber ?? '',
      creditTermsDays: customer.creditTermsDays ?? 30, notes: customer.notes ?? '',
    })
    setEditOpen(true)
  }

  // ── Column definitions ──
  const orderColumns: ColumnDef<any>[] = [
    { accessorKey: 'soNo',         header: 'SO #',         cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span> },
    { accessorKey: 'customerPoNo', header: 'Customer PO',  cell: ({ getValue }) => (getValue() as string) || '—' },
    { accessorKey: 'soDate',       header: 'Order Date',   cell: ({ getValue }) => formatDate(getValue() as string) },
    { accessorKey: 'deliveryDate', header: 'Delivery',     cell: ({ getValue }) => formatDate(getValue() as string) },
    { accessorKey: 'status',       header: 'Status',       cell: ({ getValue }) => <StatusBadge status={getValue() as string} /> },
    { id: 'go', header: '', cell: ({ row }) => (
      <Button variant="ghost" size="icon" onClick={() => navigate(`/sales/orders/${row.original.id}`)}>
        <ChevronRight className="h-4 w-4" />
      </Button>
    )},
  ]

  const quotationColumns: ColumnDef<any>[] = [
    { accessorKey: 'quotNo',      header: 'Quote #',      cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span> },
    { accessorKey: 'createdAt',   header: 'Date',         cell: ({ getValue }) => formatDate(getValue() as string) },
    { accessorKey: 'validUntil',  header: 'Valid Until',  cell: ({ getValue }) => formatDate(getValue() as string) },
    { accessorKey: 'totalAmount', header: 'Amount',       cell: ({ getValue }) => formatCurrency(parseFloat(getValue() as string) || 0) },
    { accessorKey: 'status',      header: 'Status',       cell: ({ getValue }) => <StatusBadge status={getValue() as string} /> },
    { id: 'go', header: '', cell: ({ row }) => (
      <Button variant="ghost" size="icon" onClick={() => navigate(`/sales/quotations/${row.original.id}`)}>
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
    { accessorKey: 'isActive',   header: 'Status',       cell: ({ getValue }) => <StatusBadge status={getValue() ? 'ACTIVE' : 'INACTIVE'} /> },
    { id: 'go', header: '', cell: ({ row }) => (
      <Button variant="ghost" size="icon" onClick={() => navigate(`/master/items/${row.original.id}`)}>
        <ExternalLink className="h-3.5 w-3.5" />
      </Button>
    )},
  ]

  const productionColumns: ColumnDef<any>[] = [
    { accessorKey: 'woNo',       header: 'WO #',         cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span> },
    { accessorKey: 'soNo',       header: 'SO #',         cell: ({ getValue }) => <span className="font-mono text-sm">{(getValue() as string) || '—'}</span> },
    { accessorKey: 'itemName',   header: 'Part' },
    { accessorKey: 'drawingNo',  header: 'Drawing',      cell: ({ getValue }) => <span className="font-mono text-xs">{(getValue() as string) || '—'}</span> },
    {
      id: 'progress',
      header: 'Progress',
      cell: ({ row }) => {
        const qty     = parseFloat(row.original.qty) || 0
        const done    = parseFloat(row.original.qtyCompleted) || 0
        const pct     = qty > 0 ? Math.round((done / qty) * 100) : 0
        return (
          <div className="flex items-center gap-2 min-w-[120px]">
            <Progress value={pct} className="h-1.5 flex-1" />
            <span className="text-xs text-muted-foreground whitespace-nowrap">{done}/{qty}</span>
          </div>
        )
      },
    },
    { accessorKey: 'status',   header: 'Status',   cell: ({ getValue }) => <StatusBadge status={getValue() as string} /> },
    { accessorKey: 'priority', header: 'Priority', cell: ({ getValue }) => <PriorityBadge priority={getValue() as string} /> },
    { accessorKey: 'dueDate',  header: 'Due',      cell: ({ getValue }) => {
      const d = getValue() as string
      if (!d) return '—'
      const overdue = isAfter(new Date(), new Date(d))
      return <span className={overdue ? 'text-red-600 font-medium' : ''}>{formatDate(d)}</span>
    }},
    { id: 'go', header: '', cell: ({ row }) => (
      <Button variant="ghost" size="icon" onClick={() => navigate(`/production/work-orders/${row.original.id}`)}>
        <ChevronRight className="h-4 w-4" />
      </Button>
    )},
  ]

  const dispatchColumns: ColumnDef<any>[] = [
    { accessorKey: 'dnNo',          header: 'DN #',           cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span> },
    { accessorKey: 'dispatchDate',  header: 'Dispatch Date',  cell: ({ getValue }) => formatDate(getValue() as string) },
    { accessorKey: 'transporter',   header: 'Transporter',    cell: ({ getValue }) => (getValue() as string) || '—' },
    { accessorKey: 'vehicleNo',     header: 'Vehicle',        cell: ({ getValue }) => (getValue() as string) || '—' },
    { accessorKey: 'totalQty',      header: 'Qty' },
    { accessorKey: 'status',        header: 'Status',         cell: ({ getValue }) => <StatusBadge status={getValue() as string} /> },
  ]

  const complaintColumns: ColumnDef<any>[] = [
    { accessorKey: 'complaintNo',   header: 'Complaint #',  cell: ({ getValue }) => <span className="font-mono">{getValue() as string}</span> },
    { accessorKey: 'complaintDate', header: 'Date',         cell: ({ getValue }) => formatDate(getValue() as string) },
    { accessorKey: 'severity',      header: 'Severity',     cell: ({ getValue }) => <StatusBadge status={getValue() as string} /> },
    { accessorKey: 'status',        header: 'Status',       cell: ({ getValue }) => <StatusBadge status={getValue() as string} /> },
    { accessorKey: 'description',   header: 'Issue',        cell: ({ getValue }) => (
      <span className="text-sm text-muted-foreground line-clamp-1 max-w-[220px]">{getValue() as string}</span>
    )},
  ]

  const invoiceColumns: ColumnDef<any>[] = [
    { accessorKey: 'invNo',       header: 'Invoice #',    cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span> },
    { accessorKey: 'invoiceDate', header: 'Invoice Date', cell: ({ getValue }) => formatDate(getValue() as string) },
    { accessorKey: 'dueDate',     header: 'Due Date',     cell: ({ getValue }) => {
      const d = getValue() as string
      if (!d) return '—'
      const overdue = isAfter(new Date(), new Date(d))
      return <span className={overdue ? 'text-red-600 font-medium' : ''}>{formatDate(d)}</span>
    }},
    { accessorKey: 'totalAmount', header: 'Amount',       cell: ({ getValue }) => formatCurrency(parseFloat(getValue() as string) || 0) },
    { accessorKey: 'paidAmount',  header: 'Paid',         cell: ({ getValue }) => formatCurrency(parseFloat(getValue() as string) || 0) },
    {
      id: 'balance',
      header: 'Balance',
      cell: ({ row }) => {
        const bal = (parseFloat(row.original.totalAmount) || 0) - (parseFloat(row.original.paidAmount) || 0)
        return <span className={bal > 0 ? 'font-semibold text-red-600' : 'text-emerald-600'}>{formatCurrency(bal)}</span>
      },
    },
    { accessorKey: 'status', header: 'Status', cell: ({ getValue }) => <StatusBadge status={getValue() as string} /> },
  ]

  if (isLoading) return (
    <div className="space-y-4 p-6">
      <Skeleton className="h-8 w-64" />
      <div className="grid grid-cols-4 gap-4"><Skeleton className="h-24" /><Skeleton className="h-24" /><Skeleton className="h-24" /><Skeleton className="h-24" /></div>
      <Skeleton className="h-64" />
    </div>
  )

  return (
    <div className="space-y-6">
      {/* Header */}
      <PageHeader
        title={customer?.name || ''}
        description={`Code: ${customer?.code}  ·  Credit Terms: ${customer?.creditTermsDays ?? 30} days`}
        breadcrumbs={[
          { label: 'Master Data' },
          { label: 'Customers', href: '/master/customers' },
          { label: customer?.name || '' },
        ]}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => navigate('/master/customers')}>
              <ArrowLeft className="mr-1.5 h-4 w-4" /> Back
            </Button>
            <Button variant="outline" size="sm" onClick={() => navigate('/sales/rfq')}>
              <FilePlus className="mr-1.5 h-4 w-4" /> New RFQ
            </Button>
            <Button variant="outline" size="sm" onClick={() => navigate('/sales/orders')}>
              <ShoppingCart className="mr-1.5 h-4 w-4" /> New SO
            </Button>
            <Button variant="outline" size="sm" onClick={() => setPaymentOpen(true)} disabled={invoices.length === 0}>
              <DollarSign className="mr-1.5 h-4 w-4" /> Record Payment
            </Button>
            <Button size="sm" onClick={openEdit}>
              <Edit className="mr-1.5 h-4 w-4" /> Edit
            </Button>
          </div>
        }
      />

      {/* Overdue alert */}
      {overdueAmount > 0 && (
        <div className="flex items-center gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3">
          <BadgeAlert className="h-5 w-5 text-red-500 shrink-0" />
          <p className="text-sm font-medium text-red-800">
            {overdueInvoices.length} overdue invoice{overdueInvoices.length > 1 ? 's' : ''} totalling{' '}
            <span className="font-bold">{formatCurrency(overdueAmount)}</span>. Follow up required.
          </p>
          <Button size="sm" variant="outline" className="ml-auto border-red-300 text-red-700 hover:bg-red-100"
            onClick={() => setPaymentOpen(true)}>
            Record Payment
          </Button>
        </div>
      )}

      {/* KPI strip */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        {[
          { label: 'Total Orders',     value: orders.length,               icon: FileText,       color: 'text-blue-500' },
          { label: 'Total Revenue',    value: formatCurrency(totalRevenue), icon: TrendingUp,     color: 'text-emerald-500' },
          { label: 'Outstanding',      value: formatCurrency(totalOutstanding), icon: Receipt,    color: totalOutstanding > 0 ? 'text-amber-500' : 'text-emerald-500' },
          { label: 'Open Complaints',  value: openComplaints,              icon: AlertTriangle,  color: openComplaints > 0 ? 'text-red-500' : 'text-slate-400' },
        ].map(({ label, value, icon: Icon, color }) => (
          <Card key={label} className="shadow-sm">
            <CardContent className="p-4 flex items-center gap-3">
              <Icon className={cn('h-9 w-9 shrink-0 rounded-lg p-2 bg-slate-50', color)} />
              <div>
                <p className="text-xs text-muted-foreground uppercase tracking-wide">{label}</p>
                <p className="text-xl font-bold text-foreground">{value}</p>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Tabs */}
      <Tabs defaultValue="overview">
        <TabsList className="flex-wrap h-auto">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="parts">
            Parts {custItems.length > 0 && <Badge variant="secondary" className="ml-1">{custItems.length}</Badge>}
          </TabsTrigger>
          <TabsTrigger value="quotations">
            Quotes {quotations.length > 0 && <Badge variant="secondary" className="ml-1">{quotations.length}</Badge>}
          </TabsTrigger>
          <TabsTrigger value="orders">
            Orders {orders.length > 0 && <Badge variant="secondary" className="ml-1">{orders.length}</Badge>}
          </TabsTrigger>
          <TabsTrigger value="production">
            Production {production.length > 0 && <Badge variant="secondary" className="ml-1 bg-amber-100 text-amber-700">{production.length}</Badge>}
          </TabsTrigger>
          <TabsTrigger value="dispatch">
            Dispatches {dispatches.length > 0 && <Badge variant="secondary" className="ml-1">{dispatches.length}</Badge>}
          </TabsTrigger>
          <TabsTrigger value="complaints">
            Complaints {openComplaints > 0 && <Badge variant="secondary" className="ml-1 bg-red-100 text-red-700">{openComplaints}</Badge>}
          </TabsTrigger>
          <TabsTrigger value="invoices">
            Invoices {invoices.length > 0 && <Badge variant="secondary" className="ml-1">{invoices.length}</Badge>}
          </TabsTrigger>
        </TabsList>

        {/* ── OVERVIEW ── */}
        <TabsContent value="overview" className="mt-4">
          <div className="grid gap-4 md:grid-cols-3">
            {/* Contact */}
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
                  <p className="font-medium mt-0.5">{[customer?.city, customer?.state].filter(Boolean).join(', ') || '—'}</p>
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
              </CardContent>
            </Card>

            {/* Financial Health */}
            <Card>
              <CardHeader className="pb-3"><CardTitle className="text-sm">Financial Health</CardTitle></CardHeader>
              <CardContent className="space-y-4 text-sm">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Total Billed</span>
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
            </Card>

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
                    <span className="text-muted-foreground">Active WOs</span>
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
          <DataTable columns={itemColumns} data={custItems} emptyMessage="No parts registered for this customer yet" />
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
          <DataTable columns={quotationColumns} data={quotations} emptyMessage="No quotations sent to this customer" />
        </TabsContent>

        {/* ── ORDERS ── */}
        <TabsContent value="orders" className="mt-4">
          <div className="mb-3 flex items-center justify-between">
            <p className="text-sm text-muted-foreground">{orders.length} sales order{orders.length !== 1 ? 's' : ''}</p>
            <Button size="sm" onClick={() => navigate('/sales/orders')}>
              <Plus className="mr-1.5 h-4 w-4" /> New Order
            </Button>
          </div>
          <DataTable columns={orderColumns} data={orders} emptyMessage="No orders placed by this customer" />
        </TabsContent>

        {/* ── PRODUCTION ── */}
        <TabsContent value="production" className="mt-4">
          {production.length === 0 ? (
            <div className="rounded-lg border bg-white p-10 text-center">
              <Factory className="h-12 w-12 text-slate-300 mx-auto mb-3" />
              <p className="font-medium text-foreground">No active work orders</p>
              <p className="text-sm text-muted-foreground mt-1">All production for this customer is complete or not yet started.</p>
            </div>
          ) : (
            <>
              <div className="mb-3 flex items-center gap-2">
                <span className="h-2 w-2 rounded-full bg-amber-500 animate-pulse" />
                <p className="text-sm font-medium">{production.length} work order{production.length !== 1 ? 's' : ''} in production</p>
              </div>
              <DataTable columns={productionColumns} data={production} emptyMessage="No active production" />
            </>
          )}
        </TabsContent>

        {/* ── DISPATCHES ── */}
        <TabsContent value="dispatch" className="mt-4">
          <DataTable columns={dispatchColumns} data={dispatches} emptyMessage="No dispatch notes for this customer" />
        </TabsContent>

        {/* ── COMPLAINTS ── */}
        <TabsContent value="complaints" className="mt-4">
          <div className="mb-3 flex items-center justify-between">
            <p className="text-sm text-muted-foreground">
              {openComplaints > 0 && <span className="text-red-600 font-medium">{openComplaints} open · </span>}
              {complaints.length} total
            </p>
          </div>
          <DataTable columns={complaintColumns} data={complaints} emptyMessage="No complaints on record — great!" />
        </TabsContent>

        {/* ── INVOICES ── */}
        <TabsContent value="invoices" className="mt-4">
          <div className="mb-3 flex items-center justify-between">
            <p className="text-sm text-muted-foreground">
              {overdueInvoices.length > 0 && <span className="text-red-600 font-medium">{overdueInvoices.length} overdue · </span>}
              {invoices.length} total
            </p>
            <Button size="sm" onClick={() => setPaymentOpen(true)} disabled={invoices.length === 0}>
              <DollarSign className="mr-1.5 h-4 w-4" /> Record Payment
            </Button>
          </div>
          <DataTable columns={invoiceColumns} data={invoices} emptyMessage="No invoices raised for this customer" />
        </TabsContent>
      </Tabs>

      {/* Edit Modal */}
      <Modal open={editOpen} onOpenChange={setEditOpen} title="Edit Customer" size="lg"
        footer={
          <>
            <Button variant="outline" onClick={() => setEditOpen(false)}>Cancel</Button>
            <Button onClick={handleSubmit((d) => updateMutation.mutate(d))} disabled={updateMutation.isPending}>
              {updateMutation.isPending ? 'Saving…' : 'Update'}
            </Button>
          </>
        }>
        <form className="grid grid-cols-2 gap-4">
          <FormField label="Code" required error={errors.code?.message}><Input {...register('code')} /></FormField>
          <FormField label="Customer Name" required error={errors.name?.message}><Input {...register('name')} /></FormField>
          <FormField label="Contact Person" required error={errors.contactPerson?.message}><Input {...register('contactPerson')} /></FormField>
          <FormField label="Phone" required error={errors.phone?.message}><Input {...register('phone')} type="tel" /></FormField>
          <FormField label="Email" error={errors.email?.message}><Input {...register('email')} type="email" /></FormField>
          <FormField label="GST Number" error={errors.gstNumber?.message}><Input {...register('gstNumber')} placeholder="29AAAAA0000A1Z5" /></FormField>
          <FormField label="City" error={errors.city?.message}><Input {...register('city')} /></FormField>
          <FormField label="State" error={errors.state?.message}><Input {...register('state')} /></FormField>
          <FormField label="Credit Terms (days)" error={errors.creditTermsDays?.message}><Input {...register('creditTermsDays')} type="number" min={0} /></FormField>
          <FormField label="Address" error={errors.address?.message} className="col-span-2"><Textarea {...register('address')} rows={2} /></FormField>
          <FormField label="Notes" error={errors.notes?.message} className="col-span-2"><Textarea {...register('notes')} rows={2} /></FormField>
        </form>
      </Modal>

      {/* Record Payment Modal */}
      <RecordPaymentModal
        open={paymentOpen}
        onClose={() => setPaymentOpen(false)}
        invoices={invoices}
        customerId={id!}
      />
    </div>
  )
}
