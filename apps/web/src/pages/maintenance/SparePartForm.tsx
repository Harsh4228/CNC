import { useNavigate } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { FormPage } from '@/components/shared/FormPage'
import { FormField } from '@/components/shared/FormField'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'
import { maintenanceApi } from '@/lib/api'
import { apiMessage } from '@/lib/errors'

const schema = z.object({
  partNo: z.string().min(1, 'Required'),
  name: z.string().min(1, 'Required'),
  unit: z.string().default('PCS'),
  quantity: z.coerce.number().min(0, 'Required'),
  minQuantity: z.coerce.number().min(0, 'Required'),
  storageLocation: z.string().optional(),
  unitCost: z.coerce.number().min(0, 'Required'),
  supplier: z.string().optional(),
})

type FormData = z.infer<typeof schema>

/** New spare part (/maintenance/spare-parts/new). Stock adjustments stay a popup on the list. */
export default function SparePartForm() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { register, handleSubmit, formState: { errors } } = useForm<FormData>({ resolver: zodResolver(schema) })

  const createMutation = useMutation({
    mutationFn: maintenanceApi.createSparePart,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['spare-parts'] })
      toast({ title: 'Spare part added' })
      navigate('/maintenance/spare-parts')
    },
    onError: (error: unknown) => toast({ title: 'Error', description: apiMessage(error), variant: 'destructive' }),
  })

  return (
    <FormPage
      title="Add Spare Part"
      description="Manage maintenance spare parts inventory"
      breadcrumbs={[{ label: 'Maintenance' }, { label: 'Spare Parts', href: '/maintenance/spare-parts' }, { label: 'New' }]}
      backTo="/maintenance/spare-parts"
      onSubmit={handleSubmit((d) => createMutation.mutate(d))}
      saving={createMutation.isPending}
      submitLabel="Add"
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <FormField label="Part Number" required error={errors.partNo?.message}><Input {...register('partNo')} /></FormField>
        <FormField label="Name" required error={errors.name?.message}><Input {...register('name')} /></FormField>
        <FormField label="Unit" error={errors.unit?.message}><Input {...register('unit')} defaultValue="PCS" /></FormField>
        <FormField label="Initial Quantity" required error={errors.quantity?.message}><Input {...register('quantity')} type="number" min="0" step="0.01" /></FormField>
        <FormField label="Min Quantity" required error={errors.minQuantity?.message}><Input {...register('minQuantity')} type="number" min="0" /></FormField>
        <FormField label="Unit Cost (₹)" required error={errors.unitCost?.message}><Input {...register('unitCost')} type="number" min="0" step="0.01" /></FormField>
        <FormField label="Storage Location" error={errors.storageLocation?.message} className="md:col-span-2"><Input {...register('storageLocation')} placeholder="e.g. Cabinet B-2" /></FormField>
        <FormField label="Supplier" error={errors.supplier?.message} className="md:col-span-2"><Input {...register('supplier')} /></FormField>
      </div>
    </FormPage>
  )
}
