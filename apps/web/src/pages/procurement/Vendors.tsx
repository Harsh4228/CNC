import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import { ColumnDef } from '@tanstack/react-table'
import { Plus, Edit2, Star, Phone, Mail } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { DataTable } from '@/components/shared/DataTable'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Badge } from '@/components/ui/badge'
import { toast } from '@/components/ui/use-toast'
import { masterApi } from '@/lib/api'

type VendorForm = {
  code: string
  name: string
  vendorType: 'MATERIAL' | 'SERVICE' | 'SUBCONTRACT' | 'BOTH'
  contactPerson: string
  phone: string
  email: string
  address: string
  gstNumber: string
  paymentTerms: string
  leadTimeDays: string
}

type VendorRow = {
  id: string
  code: string
  name: string
  vendorType: string
  contactPerson: string | null
  phone: string | null
  email: string | null
  gstNumber: string | null
  paymentTerms: string | null
  leadTimeDays: number | null
  rating: number | null
  isActive: boolean
  createdAt: string
}

function StarRating({ rating }: { rating: number | null }) {
  if (!rating) return <span className="text-xs text-muted-foreground">Not rated</span>
  return (
    <div className="flex items-center gap-0.5">
      {[1, 2, 3, 4, 5].map(s => (
        <Star key={s} className={`h-3 w-3 ${s <= rating ? 'fill-yellow-400 text-yellow-400' : 'text-muted-foreground/30'}`} />
      ))}
    </div>
  )
}

export default function Vendors() {
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [modalOpen, setModalOpen] = useState(false)
  const [editVendor, setEditVendor] = useState<VendorRow | null>(null)

  const { register, handleSubmit, control, reset, formState: { errors } } = useForm<VendorForm>({
    defaultValues: {
      code: '', name: '', vendorType: 'MATERIAL', contactPerson: '',
      phone: '', email: '', address: '', gstNumber: '', paymentTerms: 'Net 30', leadTimeDays: '',
    },
  })

  const { data, isLoading } = useQuery({
    queryKey: ['vendors', page, search],
    queryFn: () => masterApi.getVendors({ page, pageSize: 20, search: search || undefined }),
    select: (d: any) => d,
  })

  const openCreate = () => {
    setEditVendor(null)
    reset({
      code: '', name: '', vendorType: 'MATERIAL', contactPerson: '',
      phone: '', email: '', address: '', gstNumber: '', paymentTerms: 'Net 30', leadTimeDays: '',
    })
    setModalOpen(true)
  }

  const openEdit = (v: VendorRow) => {
    setEditVendor(v)
    reset({
      code: v.code,
      name: v.name,
      vendorType: v.vendorType as VendorForm['vendorType'],
      contactPerson: v.contactPerson ?? '',
      phone: v.phone ?? '',
      email: v.email ?? '',
      address: '',
      gstNumber: v.gstNumber ?? '',
      paymentTerms: v.paymentTerms ?? 'Net 30',
      leadTimeDays: String(v.leadTimeDays ?? ''),
    })
    setModalOpen(true)
  }

  const saveMutation = useMutation({
    mutationFn: (form: VendorForm) => {
      const payload = {
        ...form,
        leadTimeDays: form.leadTimeDays ? Number(form.leadTimeDays) : null,
      }
      return editVendor
        ? masterApi.updateVendor(editVendor.id, payload)
        : masterApi.createVendor(payload)
    },
    onSuccess: (v: any) => {
      qc.invalidateQueries({ queryKey: ['vendors'] })
      qc.invalidateQueries({ queryKey: ['vendor', v.id] })
      qc.invalidateQueries({ queryKey: ['vendors-combo'] })
      toast({ title: editVendor ? 'Vendor updated' : 'Vendor created' })
      setModalOpen(false)
    },
    onError: (e: any) => toast({ title: 'Error', description: e?.response?.data?.message, variant: 'destructive' }),
  })

  const columns: ColumnDef<VendorRow>[] = [
    {
      id: 'vendor',
      header: 'Vendor',
      cell: ({ row: { original: v } }) => (
        <div>
          <p className="font-medium">{v.name}</p>
          <p className="text-xs text-muted-foreground font-mono">{v.code}</p>
        </div>
      ),
    },
    {
      accessorKey: 'vendorType',
      header: 'Type',
      cell: ({ getValue }) => <Badge variant="outline" className="text-xs">{getValue() as string}</Badge>,
    },
    {
      id: 'contact',
      header: 'Contact',
      cell: ({ row: { original: v } }) => (
        <div className="text-sm">
          {v.contactPerson && <p>{v.contactPerson}</p>}
          {v.phone && <p className="text-xs text-muted-foreground flex items-center gap-1"><Phone className="h-3 w-3" />{v.phone}</p>}
          {v.email && <p className="text-xs text-muted-foreground flex items-center gap-1"><Mail className="h-3 w-3" />{v.email}</p>}
        </div>
      ),
    },
    {
      id: 'gst',
      header: 'GST Number',
      cell: ({ row: { original: v } }) => (
        <span className="font-mono text-xs">{v.gstNumber || '—'}</span>
      ),
    },
    {
      id: 'terms',
      header: 'Payment / Lead',
      cell: ({ row: { original: v } }) => (
        <div className="text-xs text-muted-foreground">
          <p>{v.paymentTerms || '—'}</p>
          {v.leadTimeDays && <p>{v.leadTimeDays} day lead time</p>}
        </div>
      ),
    },
    {
      id: 'rating',
      header: 'Rating',
      cell: ({ row }) => <StarRating rating={row.original.rating} />,
    },
    {
      accessorKey: 'isActive',
      header: 'Status',
      cell: ({ getValue }) => <StatusBadge status={getValue() ? 'ACTIVE' : 'INACTIVE'} />,
    },
    {
      id: 'actions',
      header: '',
      cell: ({ row }) => (
        <Button variant="ghost" size="sm" onClick={() => openEdit(row.original)}>
          <Edit2 className="h-3.5 w-3.5" />
        </Button>
      ),
    },
  ]

  return (
    <div>
      <PageHeader
        title="Vendors"
        description="Manage your approved vendor list"
        breadcrumbs={[{ label: 'Procurement' }, { label: 'Vendors' }]}
        actions={<Button onClick={openCreate}><Plus className="mr-2 h-4 w-4" />New Vendor</Button>}
      />

      <DataTable
        columns={columns}
        data={data?.items ?? []}
        isLoading={isLoading}
        pagination={data ? { page: data.page, limit: data.pageSize, total: data.total, totalPages: data.totalPages } : undefined}
        onPageChange={setPage}
        searchable
        onSearch={setSearch}
        searchPlaceholder="Search by name or code..."
      />

      <Modal
        open={modalOpen}
        onOpenChange={(o) => { setModalOpen(o); if (!o) { setEditVendor(null); reset() } }}
        title={editVendor ? 'Edit Vendor' : 'New Vendor'}
        description={editVendor ? `Editing ${editVendor.name}` : 'Add a new vendor to your approved list'}
        footer={
          <>
            <Button variant="outline" onClick={() => { setModalOpen(false); setEditVendor(null); reset() }}>Cancel</Button>
            <Button onClick={handleSubmit((d) => saveMutation.mutate(d))} disabled={saveMutation.isPending}>
              {saveMutation.isPending ? 'Saving...' : editVendor ? 'Update' : 'Create'}
            </Button>
          </>
        }
      >
        <div className="grid grid-cols-2 gap-4">
          <FormField label="Vendor Code" required error={errors.code?.message}>
            <Input {...register('code', { required: true })} placeholder="VND-001" className="font-mono" />
          </FormField>
          <FormField label="Vendor Name" required error={errors.name?.message} className="col-span-1">
            <Input {...register('name', { required: true })} placeholder="Vendor company name" />
          </FormField>
          <FormField label="Vendor Type" required>
            <Controller
              control={control}
              name="vendorType"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="MATERIAL">Material Supplier</SelectItem>
                    <SelectItem value="SERVICE">Service Provider</SelectItem>
                    <SelectItem value="SUBCONTRACT">Subcontractor</SelectItem>
                    <SelectItem value="BOTH">Material + Service</SelectItem>
                  </SelectContent>
                </Select>
              )}
            />
          </FormField>
          <FormField label="GST Number">
            <Input {...register('gstNumber')} placeholder="22AAAAA0000A1Z5" className="font-mono" />
          </FormField>
          <FormField label="Contact Person">
            <Input {...register('contactPerson')} placeholder="Name" />
          </FormField>
          <FormField label="Phone">
            <Input {...register('phone')} placeholder="+91 98765 43210" />
          </FormField>
          <FormField label="Email" className="col-span-2">
            <Input {...register('email')} type="email" placeholder="vendor@example.com" />
          </FormField>
          <FormField label="Payment Terms">
            <Input {...register('paymentTerms')} placeholder="Net 30, Advance, etc." />
          </FormField>
          <FormField label="Lead Time (days)">
            <Input {...register('leadTimeDays')} type="number" placeholder="7" />
          </FormField>
          <FormField label="Address" className="col-span-2">
            <Textarea {...register('address')} rows={2} placeholder="Full address..." />
          </FormField>
        </div>
      </Modal>
    </div>
  )
}
