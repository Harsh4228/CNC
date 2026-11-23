import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { ColumnDef } from '@tanstack/react-table'
import {
  Building2, Package,
  TrendingUp, Clock, ShoppingCart, Truck, AlertTriangle,
} from 'lucide-react'
import { StatusBadge, StarRating, PhoneLink, EmailLink } from '@/components/shared/StatusBadge'
import { DataTable } from '@/components/shared/DataTable'
import { FormField } from '@/components/shared/FormField'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { Tabs, TabsContent } from '@/components/ui/tabs'
import { masterApi } from '@/lib/api'
import { formatDate, formatCurrency } from '@/lib/utils'
import { useEditMode, useEditSection, EDITABLE } from '@/components/shared/EditMode'
import { DetailPage, DetailHeader } from '@/components/shared/DetailPage'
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
          <div className="rounded-lg bg-muted p-2">
            <Icon className="h-5 w-5 text-muted-foreground" />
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

/**
 * Vendor page: opens in VIEW mode. "Edit" in the sticky top bar turns the Overview cards into the vendor's
 * fields; the one "Save" at the top saves them.
 */
export default function VendorDetail() {
  return (
    <DetailPage>
      <VendorDetailPage />
    </DetailPage>
  )
}

const vendorValues = (v: Vendor): EditForm => ({
  code: v.code,
  name: v.name,
  contactPerson: v.contactPerson ?? '',
  phone: v.phone ?? '',
  email: v.email ?? '',
  address: v.address ?? '',
  gstNumber: v.gstNumber ?? '',
  vendorType: v.vendorType as EditForm['vendorType'],
  rating: v.rating ?? undefined,
  leadTimeDays: v.leadTimeDays ?? undefined,
  paymentTerms: v.paymentTerms ?? '',
})

function VendorDetailPage() {
  const { id = '' } = useParams<{ id: string }>()
  const qc = useQueryClient()
  const { editing } = useEditMode()
  const [tab, setTab] = useState('overview')

  const { data: vendor, isLoading } = useQuery({
    queryKey: ['vendor', id],
    queryFn: () => masterApi.getVendor(id),
    enabled: !!id,
  })

  const { data: poData , error: tableReadError0, refetch: retryReadTable0 } = useQuery({
    queryKey: ['vendor-pos', id],
    queryFn: () => masterApi.getVendorPOs(id),
    enabled: !!id,
  })

  const { data: grnData , error: tableReadError1, refetch: retryReadTable1 } = useQuery({
    queryKey: ['vendor-grns', id],
    queryFn: () => masterApi.getVendorGRNs(id),
    enabled: !!id,
  })

  const pos: any[] = Array.isArray(poData) ? poData : (poData?.items ?? [])
  const grns: any[] = Array.isArray(grnData) ? grnData : (grnData?.items ?? [])

  // Performance metrics — computed by the API (spend/value fields absent for roles without cost access)
  const { data: summary } = useQuery({
    queryKey: ['vendor-summary', id],
    queryFn: () => masterApi.getVendorSummary(id),
    enabled: !!id,
  })
  const pendingPos = pos.filter((p: any) => p.isPending)
  const deliveredCount = Number(summary?.deliveredCount ?? 0)
  const onTimeCount = Number(summary?.onTimeCount ?? 0)
  const onTimeDeliveryPct = Number(summary?.onTimeDeliveryPct ?? 0)
  const overdueCount = Number(summary?.overdueCount ?? 0)
  const statusCounts: Record<string, number> = summary?.statusCounts ?? {}
  const money = (v: unknown) => (v === undefined || v === null ? '—' : formatCurrency(Number(v)))
  const totalSpend = summary?.totalSpend
  const pendingValue = summary?.pendingValue

  // ── Details: edited in place on the Overview tab (edit mode), saved with the page's Save ─────
  const { register, handleSubmit, reset, setValue, watch, formState: { errors, isDirty } } = useForm<EditForm>({
    resolver: zodResolver(editSchema),
  })

  // The form follows the saved vendor; fields changed and not saved yet are kept
  useEffect(() => {
    if (vendor) reset(vendorValues(vendor as Vendor), isDirty ? { keepDirtyValues: true } : undefined)
  }, [vendor, editing]) // eslint-disable-line react-hooks/exhaustive-deps

  const editMutation = useMutation({
    mutationFn: (d: EditForm) => masterApi.updateVendor(id, d),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['vendor', id] })
      qc.invalidateQueries({ queryKey: ['vendors'] })
    },
  })

  useEditSection('details', isDirty, {
    save: () => new Promise<void>((resolve, reject) => {
      handleSubmit(
        async d => {
          try { await editMutation.mutateAsync(d); reset(d); resolve() } catch (e) { reject(e) }
        },
        () => { setTab('overview'); reject(new Error('Check the highlighted fields on the Overview tab')) },
      )()
    }),
    discard: () => { if (vendor) reset(vendorValues(vendor as Vendor)) },
  })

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
      cell: ({ getValue }) => formatDate(getValue() as string), meta: { filterType: 'date' }},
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
      cell: ({ getValue }) => <span className="text-xs">{getValue() as string}</span>, meta: { filterType: 'select' }},
    {
      accessorKey: 'totalAmount',
      header: 'Amount',
      cell: ({ getValue }) => money(getValue()), meta: { filterType: 'number' }},
    {
      accessorKey: 'status',
      header: 'Status',
      cell: ({ getValue }) => <StatusBadge status={getValue() as string} />, meta: { filterType: 'select' }},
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
      cell: ({ getValue }) => formatDate(getValue() as string), meta: { filterType: 'date' }},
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
      cell: ({ getValue }) => formatDate(getValue() as string), meta: { filterType: 'date' }},
    {
      accessorKey: 'expectedDelivery',
      header: 'Expected',
      cell: ({ getValue, row }) => {
        const v = getValue() as string
        if (!v) return <span className="text-muted-foreground">-</span>
        const daysLeft = Number(row.original.daysToDelivery ?? 0)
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
      cell: ({ getValue }) => money(getValue()), meta: { filterType: 'number' }},
    {
      accessorKey: 'status',
      header: 'Status',
      cell: ({ getValue }) => <StatusBadge status={getValue() as string} />, meta: { filterType: 'select' }},
  ]

  const v = vendor as Vendor | undefined

  if (isLoading) return <MachineLoader label="Loading vendor..." />

  return (
    <div className="space-y-6">
      <Tabs value={tab} onValueChange={setTab}>
        <DetailHeader
          breadcrumbs={[
            { label: 'Master Data' },
            { label: 'Vendors', href: '/master/vendors' },
            { label: v?.name || '' },
          ]}
          title={v?.name || ''}
          badges={v && <StatusBadge status={v.isActive ? 'ACTIVE' : 'CLOSED'} />}
          subtitle={v && <>
            Vendor code <span className="font-mono text-foreground">{v.code}</span>
            {' · '}{VENDOR_TYPE_LABELS[v.vendorType] ?? v.vendorType}
            {v.gstNumber && <> · GST <span className="font-mono text-foreground">{v.gstNumber}</span></>}
          </>}
          backTo="/master/vendors"
          tabs={[
            { value: 'overview', label: 'Overview' },
            {
              value: 'pending',
              label: <>
                Pending
                {pendingPos.length > 0 && (
                  <span className="ml-1.5 rounded-full bg-amber-100 px-1.5 py-0.5 text-2xs font-bold text-amber-700">
                    {pendingPos.length}
                  </span>
                )}
              </>,
            },
            { value: 'po-history', label: 'PO History' },
            { value: 'grn-history', label: 'GRN History' },
            { value: 'performance', label: 'Performance' },
          ]}
        />

      {/* KPI row */}
      <div className="mt-4 grid gap-4 md:grid-cols-4">
        <KpiCard label="Total Orders" value={pos.length} icon={ShoppingCart} />
        <KpiCard label="Total Spend" value={money(totalSpend)} icon={TrendingUp} />
        <KpiCard label="Pending Value" value={money(pendingValue)} sub={`${pendingPos.length} open POs`} icon={Clock} color={Number(pendingValue ?? 0) > 0 ? 'text-amber-600' : undefined} />
        <KpiCard label="On-time Delivery" value={`${onTimeDeliveryPct}%`} sub={`${deliveredCount} completed`} icon={Truck} color={onTimeDeliveryPct >= 90 ? 'text-green-600' : onTimeDeliveryPct >= 70 ? 'text-amber-600' : 'text-red-600'} />
      </div>

      {/* Pending deliveries alert */}
      {overdueCount > 0 && (
        <div className="mt-4 flex items-center gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3">
          <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0" />
          <div>
            <p className="text-sm font-medium text-amber-800">Overdue Purchase Orders</p>
            <p className="text-xs text-amber-700">
              {overdueCount} PO(s) past expected delivery date.
            </p>
          </div>
        </div>
      )}

        {/* OVERVIEW: read-only in view mode, the vendor's fields themselves in edit mode */}
        {/* Kept mounted (hidden) so unsaved changes survive switching tabs */}
        <TabsContent value="overview" forceMount className="mt-4 data-[state=inactive]:hidden">
          {editing ? (
            <Card>
              <CardHeader className="flex flex-row items-center justify-between">
                <CardTitle className="flex items-center gap-2"><Building2 className="h-4 w-4" />Vendor Details</CardTitle>
                <span className="text-xs text-indigo-700">Edit the fields below · saved with <b>Save</b> at the top</span>
              </CardHeader>
              <CardContent>
                <form className="grid grid-cols-2 gap-4" onSubmit={e => e.preventDefault()}>
                  <FormField label="Code" required error={errors.code?.message}>
                    <Input {...register('code')} className={EDITABLE} />
                  </FormField>
                  <FormField label="Name" required error={errors.name?.message}>
                    <Input {...register('name')} className={EDITABLE} />
                  </FormField>
                  <FormField label="Vendor Type" required error={errors.vendorType?.message}>
                    <Select value={watchedType} onValueChange={(t) => setValue('vendorType', t as EditForm['vendorType'], { shouldDirty: true })}>
                      <SelectTrigger className={EDITABLE}><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="MATERIAL">Material Supplier</SelectItem>
                        <SelectItem value="SERVICE">Service Provider</SelectItem>
                        <SelectItem value="BOTH">Material & Service</SelectItem>
                      </SelectContent>
                    </Select>
                  </FormField>
                  <FormField label="Contact Person" error={errors.contactPerson?.message}>
                    <Input {...register('contactPerson')} className={EDITABLE} />
                  </FormField>
                  <FormField label="Phone" error={errors.phone?.message}>
                    <Input {...register('phone')} type="tel" className={EDITABLE} />
                  </FormField>
                  <FormField label="Email" error={errors.email?.message}>
                    <Input {...register('email')} type="email" className={EDITABLE} />
                  </FormField>
                  <FormField label="GST Number" error={errors.gstNumber?.message}>
                    <Input {...register('gstNumber')} className={EDITABLE} />
                  </FormField>
                  <FormField label="Payment Terms" error={errors.paymentTerms?.message}>
                    <Input {...register('paymentTerms')} placeholder="Net 30" className={EDITABLE} />
                  </FormField>
                  <FormField label="Lead Time (days)" error={errors.leadTimeDays?.message}>
                    <Input {...register('leadTimeDays')} type="number" min={0} className={EDITABLE} />
                  </FormField>
                  <FormField label="Rating (1–5)" error={errors.rating?.message}>
                    <Input {...register('rating')} type="number" min={1} max={5} className={EDITABLE} />
                  </FormField>
                  <FormField label="Address" error={errors.address?.message} className="col-span-2">
                    <Input {...register('address')} className={EDITABLE} />
                  </FormField>
                </form>
              </CardContent>
            </Card>
          ) : (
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
                  <PhoneLink phone={v?.phone} />
                </div>
                <div className="flex justify-between items-center gap-3">
                  <span className="shrink-0 text-sm text-muted-foreground">Email</span>
                  <EmailLink email={v?.email} />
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
                  <span className="text-sm font-bold">{money(totalSpend)}</span>
                </div>
              </CardContent>
            </Card>
          </div>
          )}
        </TabsContent>

        {/* PENDING DELIVERIES */}
        <TabsContent value="pending" className="mt-4">
          <DataTable<NonNullable<typeof pendingPos>[number], unknown> error={tableReadError0 ? String(tableReadError0) : undefined} onRetry={() => { void retryReadTable0() }} tableId="pages-master-vendor-detail-1"
            columns={pendingColumns}
            data={pendingPos}
            emptyMessage="No pending purchase orders"
          />
        </TabsContent>

        {/* PO HISTORY */}
        <TabsContent value="po-history" className="mt-4">
          <DataTable<NonNullable<typeof pos>[number], unknown> error={tableReadError0 ? String(tableReadError0) : undefined} onRetry={() => { void retryReadTable0() }} tableId="pages-master-vendor-detail-2"
            columns={poColumns}
            data={pos}
            emptyMessage="No purchase orders found"
          />
        </TabsContent>

        {/* GRN HISTORY */}
        <TabsContent value="grn-history" className="mt-4">
          <DataTable<NonNullable<typeof grns>[number], unknown> error={tableReadError1 ? String(tableReadError1) : undefined} onRetry={() => { void retryReadTable1() }} tableId="pages-master-vendor-detail-3"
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
                <p className="text-xs text-muted-foreground">{onTimeCount}/{deliveredCount} orders</p>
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
                <p className="text-4xl font-bold text-primary">{money(totalSpend)}</p>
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
                    const count = statusCounts[s] ?? 0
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
    </div>
  )
}
