import { useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { FormPage } from '@/components/shared/FormPage'
import { FormField } from '@/components/shared/FormField'
import { WithAdd } from '@/components/shared/AddNewButton'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { maintenanceApi, masterApi } from '@/lib/api'

const schema = z.object({
  machineId: z.string().min(1, 'Machine is required'),
  ticketType: z.enum(['BREAKDOWN', 'PREVENTIVE', 'PREDICTIVE', 'MODIFICATION']),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).default('MEDIUM'),
  description: z.string().min(5, 'Description must be at least 5 characters'),
})

type FormData = z.infer<typeof schema>

/** New maintenance ticket (/maintenance/tickets/new). */
export default function MaintenanceTicketForm() {
  const navigate = useNavigate()
  const qc = useQueryClient()

  const { data: machinesData, isLoading: machinesLoading } = useQuery({
    queryKey: ['machines-list'],
    queryFn: () => masterApi.getMachines({ page: 1, limit: 100 }),
  })

  const { register, handleSubmit, control, formState: { errors } } = useForm<FormData>({
    resolver: zodResolver(schema),
    defaultValues: { priority: 'MEDIUM' },
  })

  const createMutation = useMutation({
    mutationFn: maintenanceApi.createTicket,
    onSuccess: (saved: { id?: string } | undefined) => {
      qc.invalidateQueries({ queryKey: ['maintenance-tickets'] })
      toast({ title: 'Ticket created' })
      navigate(saved?.id ? `/maintenance/tickets/${saved.id}` : '/maintenance/tickets')
    },
    onError: (error: any) => toast({ title: 'Error', description: error?.response?.data?.message, variant: 'destructive' }),
  })

  return (
    <FormPage
      title="New Maintenance Ticket"
      description="Track and manage machine maintenance requests"
      breadcrumbs={[{ label: 'Maintenance' }, { label: 'Tickets', href: '/maintenance/tickets' }, { label: 'New' }]}
      backTo="/maintenance/tickets"
      onSubmit={handleSubmit((d) => createMutation.mutate(d))}
      saving={createMutation.isPending}
      submitLabel="Create"
    >
      <div className="space-y-4">
        <FormField label="Machine" required error={errors.machineId?.message}>
          <Controller
            control={control}
            name="machineId"
            render={({ field }) => (
              <WithAdd entity="machine">
              <Select value={field.value} onValueChange={field.onChange} disabled={machinesLoading}>
                <SelectTrigger><SelectValue placeholder={machinesLoading ? 'Loading machines…' : 'Select machine'} /></SelectTrigger>
                <SelectContent>
                  {(machinesData?.items ?? []).map((m: any) => (
                    <SelectItem key={m.id} value={m.id}>{m.code} — {m.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              </WithAdd>
            )}
          />
        </FormField>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <FormField label="Type" required error={errors.ticketType?.message}>
            <Controller
              control={control}
              name="ticketType"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger><SelectValue placeholder="Select type" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="BREAKDOWN">Breakdown</SelectItem>
                    <SelectItem value="PREVENTIVE">Preventive (PM)</SelectItem>
                    <SelectItem value="PREDICTIVE">Predictive / Corrective</SelectItem>
                    <SelectItem value="MODIFICATION">Modification</SelectItem>
                  </SelectContent>
                </Select>
              )}
            />
          </FormField>
          <FormField label="Priority" error={errors.priority?.message}>
            <Controller
              control={control}
              name="priority"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="LOW">Low</SelectItem>
                    <SelectItem value="MEDIUM">Medium</SelectItem>
                    <SelectItem value="HIGH">High</SelectItem>
                    <SelectItem value="CRITICAL">Critical</SelectItem>
                  </SelectContent>
                </Select>
              )}
            />
          </FormField>
        </div>
        <FormField label="Description" required error={errors.description?.message}>
          <Textarea {...register('description')} placeholder="Describe the issue in detail..." rows={3} />
        </FormField>
      </div>
    </FormPage>
  )
}
