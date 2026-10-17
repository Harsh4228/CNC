import { useNavigate } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { FormPage } from '@/components/shared/FormPage'
import { FormField } from '@/components/shared/FormField'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { salesApi } from '@/lib/api'

const schema = z.object({
  customerId: z.string().min(1, 'Customer ID is required'),
  soId: z.string().optional(),
  severity: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']),
  description: z.string().min(5, 'Description required'),
})

type FormData = z.infer<typeof schema>

/** Report a customer complaint. */
export default function ComplaintForm() {
  const navigate = useNavigate()
  const qc = useQueryClient()

  const { register, handleSubmit, setValue, formState: { errors } } = useForm<FormData>({ resolver: zodResolver(schema) })

  const mutation = useMutation({
    mutationFn: salesApi.createComplaint,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['complaints'] })
      toast({ title: 'Complaint logged' })
      navigate('/sales/complaints')
    },
    onError: (error: any) => toast({ title: 'Error', description: error?.response?.data?.message, variant: 'destructive' }),
  })

  return (
    <FormPage
      title="Report Customer Complaint"
      description="Log a complaint raised by a customer"
      breadcrumbs={[{ label: 'Sales' }, { label: 'Complaints', href: '/sales/complaints' }, { label: 'New' }]}
      backTo="/sales/complaints"
      onSubmit={handleSubmit((d) => mutation.mutate(d))}
      saving={mutation.isPending}
      submitLabel="Submit"
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <FormField label="Customer ID" required error={errors.customerId?.message}>
          <Input {...register('customerId')} placeholder="Customer UUID..." />
        </FormField>
        <FormField label="Sales Order ID (optional)" error={errors.soId?.message}>
          <Input {...register('soId')} placeholder="Sales order UUID..." />
        </FormField>
        <FormField label="Severity" required error={errors.severity?.message}>
          <Select onValueChange={(v) => setValue('severity', v as any)}>
            <SelectTrigger><SelectValue placeholder="Select severity" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="LOW">Low</SelectItem>
              <SelectItem value="MEDIUM">Medium</SelectItem>
              <SelectItem value="HIGH">High</SelectItem>
              <SelectItem value="CRITICAL">Critical</SelectItem>
            </SelectContent>
          </Select>
        </FormField>
        <FormField label="Description" required error={errors.description?.message} className="md:col-span-2">
          <Textarea {...register('description')} rows={3} placeholder="Describe the complaint in detail..." />
        </FormField>
      </div>
    </FormPage>
  )
}
