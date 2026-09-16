import { useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { ColumnDef } from '@tanstack/react-table'
import {
  ArrowLeft, Edit, Phone, Mail, Star, Building2, Package,
  TrendingUp, Clock, ShoppingCart, Truck, AlertTriangle,
} from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { DataTable } from '@/components/shared/DataTable'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { toast } from '@/components/ui/use-toast'
import { masterApi } from '@/lib/api'
import { formatDate, formatCurrency } from '@/lib/utils'
import type { Vendor } from '@/types'

const editSchema = z.object({
  code: z.string().min(1, 'Required'),
  name: z.string().min(1, 'Required'),
  contactPerson: z.string().optional(),
  phone: z.string().optional(),
  email: z.string().email('Invalid email').or(z.literal('')).optional(),
  address: z.string().optional(),
  gstNumber: z.string().optional(),
  vendorType: z.enum(['MATERIAL', 'SERVICE', 'BOTH']),
  rating: z.coerce.number().min(1).max(5).optional(),
  leadTimeDays: z.coerce.number().min(0).optional(),
  paymentTerms: z.string().optional(),
})
type EditForm = z.infer<typeof editSchema>

function StarRating({ value }: { value?: number | null }) {
  if (!value) return <span className="text-muted-foreground text-sm">Not rated</span>
  return (
    <span className="flex items-center gap-0.5">
      {Array.from({ length: 5 }).map((_, i) => (
        <Star
          key={i}
          className={`h-4 w-4 ${i < value ? 'fill-amber-400 text-amber-400' : 'text-slate-200'}`}
        />
      ))}
      <span className="ml-1 text-sm text-muted-foreground">{value}/5</span>
    </span>
  )
}

function KpiCard({ label, value, sub, icon: Icon, color }: {
  label: string; value: string | number; sub?: string; icon: React.ElementType; color?: string
}) {
  return (
    <Card>
      <CardContent className="pt-6">
        <div className="flex items-start justify-between">
          <div>
            <p className="text-sm text-muted-foreground">{label}</p>
            <p className={`text-2xl font-bold mt-1 ${color ?? ''}`}>{value}</p>
            {sub && <p className="text-xs text-muted-foreground mt-0.5">{sub}</p>}
          </div>
          <div className="rounded-lg bg-slate-100 p-2">
            <Icon className="h-5 w-5 text-slate-600" />
          </div>
        </div>
      </CardContent>
    </Card>
  )
}

const VENDOR_TYPE_LABELS: Record<string, string> = {
  MATERIAL: 'Material Supplier',
  SERVICE: 'Service Provider',
  BOTH: 'Material & Service',
}

export default function VendorDetail() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [editOpen, setEditOpen] = useState(false)

  const { data: vendor } = useQuery({
    queryKey: ['vendor', id],
    queryFn: () => masterApi.getVendor(id!),
    enabled: !!id,
  })

  const { data: poData } = useQuery({
    queryKey: ['vendor-pos', id],
    queryFn: () => masterApi.getVendorPOs(id!),
    enabled: !!id,
  })

  const { data: grnData } = useQuery({
    queryKey: ['vendor-grns', id],
    queryFn: () => masterApi.getVendorGRNs(id!),
    enabled: !!id,
  })

  const pos: any[] = Array.isArray(poData) ? poData : (poData?.items ?? [])
  const grns: any[] = Array.isArray(grnData) ? grnData : (grnData?.items ?? [])

  // Performance metrics
  const deliveredPos = pos.filter((p: any) => p.status === 'RECEIVED' || p.status === 'CLOSED')
  const onTimeCount = deliveredPos.filter(
    (p: any) => p.expectedDelivery && p.updatedAt && new Date(p.updatedAt) <= new Date(p.expectedDelivery)
  ).length
  const onTimeDeliveryPct = deliveredPos.length > 0
    ? Math.round((onTimeCount / deliveredPos.length) * 100) : 0
  const totalSpend = pos.reduce((sum: number, p: any) => sum + (parseFloat(p.totalAmount) || 0), 0)
  const pendingPos = pos.filter((p: any) => p.status === 'SENT' || p.status === 'PARTIAL')
  const pendingValue = pendingPos.reduce((sum: number, p: any) => sum + (parseFloat(p.totalAmount) || 0), 0)

  // Edit form
  const { register, handleSubmit, reset, setValue, watch, formState: { errors } } = useForm<EditForm>({
    resolver: zodResolver(editSchema),
  })

  const editMutation = useMutation({
    mutationFn: (d: EditForm) => masterApi.updateVendor(id!, d),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['vendor', id] })
      qc.invalidateQueries({ queryKey: ['vendors'] })
      toast({ title: 'Vendor updated successfully' })
      setEditOpen(false)
    },
    onError: (err: any) => toast({ title: 'Error', description: err?.response?.data?.message, variant: 'destructive' }),
  })

  const openEdit = () => {
    if (!vendor) return
    reset({
      code: vendor.code,
      name: vendor.name,
      contactPerson: vendor.contactPerson ?? '',
      phone: vendor.phone ?? '',
      email: vendor.email ?? '',
      address: vendor.address ?? '',
      gstNumber: vendor.gstNumber ?? '',
      vendorType: vendor.vendorType as EditForm['vendorType'],
      rating: vendor.rating ?? undefined,
      leadTimeDays: vendor.leadTimeDays ?? undefined,
      paymentTerms: vendor.paymentTerms ?? '',
    })
    setEditOpen(true)
  }

  const watchedType = watch('vendorType')

  // Table columns
  const poColumns: ColumnDef<any>[] = [
    {
      accessorKey: 'poNo',
      header: 'PO#',
      cell: ({ getValue }) => <span className="font-mono text-xs font-semibold">{getValue() as string}</span>,
    },
    {
      accessorKey: 'poDate',
      header: 'Date',
      cell: ({ getValue }) => formatDate(getValue() as string),
    },
    {
      accessorKey: 'expectedDelivery',
      header: 'Expected',
      cell: ({ getValue }) => {
        const v = getValue() as string
        if (!v) return '-'
        const overdue = new Date(v) < new Date()
        return <span className={overdue ? 'text-red-600 font-medium' : ''}>{formatDate(v)}</span>
      },
    },
    {
      accessorKey: 'poType',
      header: 'Type',
      cell: ({ getValue }) => <span className="text-xs">{getValue() as string}</span>,
    },
    {
      accessorKey: 'totalAmount',
      header: 'Amount',
      cell: ({ getValue }) => formatCurrency(parseFloat(getValue() as string) || 0),
    },
    {
      accessorKey: 'status',
      header: 'Status',
      cell: ({ getValue }) => <StatusBadge status={getValue() as string} />,
    },
  ]

  const grnColumns: ColumnDef<any>[] = [
    {
      accessorKey: 'grnNo',
      header: 'GRN#',
      cell: ({ getValue }) => <span className="font-mono text-xs font-semibold">{getValue() as string}</span>,
    },
    {
      accessorKey: 'receivedDate',
      header: 'Received',
      cell: ({ getValue }) => formatDate(getValue() as string),
    },
    {
      accessorKey: 'challanNo',
      header: 'Challan No',
      cell: ({ getValue }) => getValue() as string || '-',
    },
    {
      accessorKey: 'vehicleNo',
      header: 'Vehicle No',
      cell: ({ getValue }) => getValue() as string || '-',
    },
    {
      accessorKey: 'notes',
      header: 'Notes',
      cell: ({ getValue }) => <span className="text-xs text-muted-foreground">{getValue() as string || '-'}</span>,
    },
  ]

  const pendingColumns: ColumnDef<any>[] = [
    {
      accessorKey: 'poNo',
      header: 'PO#',
      cell: ({ getValue }) => <span className="font-mono text-xs font-semibold">{getValue() as string}</span>,
    },
    {
      accessorKey: 'poDate',
      header: 'PO Date',
      cell: ({ getValue }) => formatDate(getValue() as string),
    },
    {
      accessorKey: 'expectedDelivery',
      header: 'Expected',
      cell: ({ getValue }) => {
        const v = getValue() as string
        if (!v) return <span className="text-muted-foreground">-</span>
        const daysLeft = Math.ceil((new Date(v).getTime() - Date.now()) / 86400000)
        const overdue = daysLeft < 0
        return (
          <span className={overdue ? 'text-red-600 font-medium' : daysLeft <= 3 ? 'text-amber-600' : ''}>
            {formatDate(v)} {overdue ? `(${Math.abs(daysLeft)}d late)` : daysLeft === 0 ? '(today)' : `(${daysLeft}d)`}
          </span>
        )
      },
    },
    {
      accessorKey: 'totalAmount',
      header: 'Value',
      cell: ({ getValue }) => formatCurrency(parseFloat(getValue() as string) || 0),
    },
    {
      accessorKey: 'status',
      header: 'Status',
      cell: ({ getValue }) => <StatusBadge status={getValue() as string} />,
    },
  ]

  const v = vendor as Vendor | undefined

  return (
    <div className="space-y-6">
      <PageHeader
        title={v?.name || ''}
        description={`${v?.code || ''} • ${VENDOR_TYPE_LABELS[v?.vendorType ?? ''] ?? v?.vendorType ?? ''}`}
        breadcrumbs={[
          { label: 'Master Data' },
          { label: 'Vendors', href: '/master/vendors' },
          { label: v?.name || '' },
        ]}
        actions={
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => navigate('/master/vendors')}>
              <ArrowLeft className="mr-2 h-4 w-4" />Back
            </Button>
            <Button onClick={openEdit}>
              <Edit className="mr-2 h-4 w-4" />Edit
            </Button>
          </div>
        }
      />

      {/* KPI row */}
      <div className="grid gap-4 md:grid-cols-4">
        <KpiCard label="Total Orders" value={pos.length} icon={ShoppingCart} />
        <KpiCard label="Total Spend" value={formatCurrency(totalSpend)} icon={TrendingUp} />
        <KpiCard label="Pending Value" value={formatCurrency(pendingValue)} sub={`${pendingPos.length} open POs`} icon={Clock} color={pendingValue > 0 ? 'text-amber-600' : undefined} />
        <KpiCard label="On-time Delivery" value={`${onTimeDeliveryPct}%`} sub={`${deliveredPos.length} completed`} icon={Truck} color={onTimeDeliveryPct >= 90 ? 'text-green-600' : onTimeDeliveryPct >= 70 ? 'text-amber-600' : 'text-red-600'} />
      </div>

      {/* Pending deliveries alert */}
      {pendingPos.some((p: any) => p.expectedDelivery && new Date(p.expectedDelivery) < new Date()) && (
        <div className="flex items-center gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3">
          <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0" />
          <div>
            <p className="text-sm font-medium text-amber-800">Overdue Purchase Orders</p>
            <p className="text-xs text-amber-700">
              {pendingPos.filter((p: any) => p.expectedDelivery && new Date(p.expectedDelivery) < new Date()).length} PO(s) past expected delivery date.
            </p>
          </div>
        </div>
      )}

      <Tabs defaultValue="overview">
        <TabsList>
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="pending">
            Pending
            {pendingPos.length > 0 && (
              <span className="ml-1.5 rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-700">
                {pendingPos.length}
              </span>
            )}
          </TabsTrigger>
          <TabsTrigger value="po-history">PO History</TabsTrigger>
          <TabsTrigger value="grn-history">GRN History</TabsTrigger>
          <TabsTrigger value="performance">Performance</TabsTrigger>
        </TabsList>

        {/* OVERVIEW */}
        <TabsContent value="overview" className="mt-4">
          <div className="grid gap-6 md:grid-cols-2">
            <Card>
              <CardHeader><CardTitle className="flex items-center gap-2"><Building2 className="h-4 w-4" />Contact Info</CardTitle></CardHeader>
              <CardContent className="space-y-3">
                <div className="flex justify-between items-center">
                  <span className="text-sm text-muted-foreground">Contact Person</span>
                  <span className="text-sm font-medium">{v?.contactPerson || '-'}</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-sm text-muted-foreground">Phone</span>
                  {v?.phone ? (
                    <a href={`tel:${v.phone}`} className="flex items-center gap-1.5 text-sm text-primary hover:underline">
                      <Phone className="h-3.5 w-3.5" />{v.phone}
                    </a>
                  ) : <span className="text-sm">-</span>}
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-sm text-muted-foreground">Email</span>
                  {v?.email ? (
                    <a href={`mailto:${v.email}`} className="flex items-center gap-1.5 text-sm text-primary hover:underline">
                      <Mail className="h-3.5 w-3.5" />{v.email}
                    </a>
                  ) : <span className="text-sm">-</span>}
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-sm text-muted-foreground">Address</span>
                  <span className="text-sm text-right max-w-[200px]">{v?.address || '-'}</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-sm text-muted-foreground">GST Number</span>
                  <span className="text-sm font-mono">{v?.gstNumber || '-'}</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-sm text-muted-foreground">Status</span>
                  <StatusBadge status={v?.isActive ? 'ACTIVE' : 'CLOSED'} />
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader><CardTitle className="flex items-center gap-2"><Package className="h-4 w-4" />Vendor Profile</CardTitle></CardHeader>
              <CardContent className="space-y-3">
                <div className="flex justify-between items-center">
                  <span className="text-sm text-muted-foreground">Vendor Type</span>
                  <span className="text-sm font-medium">{VENDOR_TYPE_LABELS[v?.vendorType ?? ''] ?? v?.vendorType ?? '-'}</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-sm text-muted-foreground">Rating</span>
                  <StarRating value={v?.rating} />
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-sm text-muted-foreground">Lead Time</span>
                  <span className="text-sm font-medium">{v?.leadTimeDays != null ? `${v.leadTimeDays} days` : '-'}</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-sm text-muted-foreground">Payment Terms</span>
                  <span className="text-sm font-medium">{v?.paymentTerms || '-'}</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-sm text-muted-foreground">Total POs</span>
                  <span className="text-sm font-bold">{pos.length}</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-sm text-muted-foreground">Total Spend</span>
                  <span className="text-sm font-bold">{formatCurrency(totalSpend)}</span>
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* PENDING DELIVERIES */}
        <TabsContent value="pending" className="mt-4">
          <DataTable
            columns={pendingColumns}
            data={pendingPos}
            emptyMessage="No pending purchase orders"
          />
        </TabsContent>

        {/* PO HISTORY */}
        <TabsContent value="po-history" className="mt-4">
          <DataTable
            columns={poColumns}
            data={pos}
            emptyMessage="No purchase orders found"
          />
        </TabsContent>

        {/* GRN HISTORY */}
        <TabsContent value="grn-history" className="mt-4">
          <DataTable
            columns={grnColumns}
            data={grns}
            emptyMessage="No goods receipts found"
          />
        </TabsContent>

        {/* PERFORMANCE */}
        <TabsContent value="performance" className="mt-4">
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
            <Card>
              <CardContent className="pt-6 text-center">
                <p className={`text-4xl font-bold ${onTimeDeliveryPct >= 90 ? 'text-green-600' : onTimeDeliveryPct >= 70 ? 'text-amber-600' : 'text-red-600'}`}>
                  {onTimeDeliveryPct}%
                </p>
                <p className="text-sm text-muted-foreground mt-1">On-time Delivery</p>
                <p className="text-xs text-muted-foreground">{onTimeCount}/{deliveredPos.length} orders</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="pt-6 text-center">
                <p className="text-4xl font-bold">{pos.length}</p>
                <p className="text-sm text-muted-foreground mt-1">Total Orders</p>
                <p className="text-xs text-muted-foreground">{grns.length} GRNs raised</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="pt-6 text-center">
                <p className="text-4xl font-bold text-primary">{formatCurrency(totalSpend)}</p>
                <p className="text-sm text-muted-foreground mt-1">Total Spend</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="pt-6 text-center">
                <p className="text-4xl font-bold">{v?.leadTimeDays != null ? `${v.leadTimeDays}d` : '-'}</p>
                <p className="text-sm text-muted-foreground mt-1">Promised Lead Time</p>
                <div className="mt-2">
                  <StarRating value={v?.rating} />
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Spend by status breakdown */}
          {pos.length > 0 && (
            <Card className="mt-4">
              <CardHeader><CardTitle className="text-sm">Orders by Status</CardTitle></CardHeader>
              <CardContent>
                <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
                  {['DRAFT', 'SENT', 'PARTIAL', 'RECEIVED', 'CLOSED', 'CANCELLED'].map((s) => {
                    const count = pos.filter((p: any) => p.status === s).length
                    if (count === 0) return null
                    return (
                      <div key={s} className="text-center">
                        <p className="text-2xl font-bold">{count}</p>
                        <StatusBadge status={s} />
                      </div>
                    )
                  })}
                </div>
              </CardContent>
            </Card>
          )}
        </TabsContent>
      </Tabs>

      {/* Edit Modal */}
      <Modal
        open={editOpen}
        onOpenChange={setEditOpen}
        title="Edit Vendor"
        size="lg"
        footer={
          <>
            <Button variant="outline" onClick={() => setEditOpen(false)}>Cancel</Button>
            <Button onClick={handleSubmit((d) => editMutation.mutate(d))} disabled={editMutation.isPending}>
              {editMutation.isPending ? 'Saving...' : 'Save'}
            </Button>
          </>
        }
      >
        <form className="grid grid-cols-2 gap-4">
          <FormField label="Code" required error={errors.code?.message}>
            <Input {...register('code')} />
          </FormField>
          <FormField label="Name" required error={errors.name?.message}>
            <Input {...register('name')} />
          </FormField>
          <FormField label="Vendor Type" required error={errors.vendorType?.message}>
            <Select value={watchedType} onValueChange={(v) => setValue('vendorType', v as EditForm['vendorType'])}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="MATERIAL">Material Supplier</SelectItem>
                <SelectItem value="SERVICE">Service Provider</SelectItem>
                <SelectItem value="BOTH">Material & Service</SelectItem>
              </SelectContent>
            </Select>
          </FormField>
          <FormField label="Contact Person" error={errors.contactPerson?.message}>
            <Input {...register('contactPerson')} />
          </FormField>
          <FormField label="Phone" error={errors.phone?.message}>
            <Input {...register('phone')} type="tel" />
          </FormField>
          <FormField label="Email" error={errors.email?.message}>
            <Input {...register('email')} type="email" />
          </FormField>
          <FormField label="GST Number" error={errors.gstNumber?.message}>
            <Input {...register('gstNumber')} />
          </FormField>
          <FormField label="Payment Terms" error={errors.paymentTerms?.message}>
            <Input {...register('paymentTerms')} placeholder="Net 30" />
          </FormField>
          <FormField label="Lead Time (days)" error={errors.leadTimeDays?.message}>
            <Input {...register('leadTimeDays')} type="number" min={0} />
          </FormField>
          <FormField label="Rating (1–5)" error={errors.rating?.message}>
            <Input {...register('rating')} type="number" min={1} max={5} />
          </FormField>
          <FormField label="Address" error={errors.address?.message} className="col-span-2">
            <Input {...register('address')} />
          </FormField>
        </form>
      </Modal>
    </div>
  )
}
