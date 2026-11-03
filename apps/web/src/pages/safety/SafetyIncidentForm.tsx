import { useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { FormPage } from '@/components/shared/FormPage'
import { FormField } from '@/components/shared/FormField'
import { WithAdd } from '@/components/shared/AddNewButton'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { safetyApi, masterApi } from '@/lib/api'
import { useToast } from '@/components/ui/use-toast'

const schema = z.object({
  incidentType: z.string().min(1, 'Type required'),
  severity: z.string().min(1, 'Severity required'),
  description: z.string().min(10, 'Provide at least 10 characters'),
  occurredAt: z.string().min(1, 'Date/time required'),
  machineId: z.string().optional(),
  employeeId: z.string().optional(),
  correctiveAction: z.string().optional(),
})
type FormData = z.infer<typeof schema>

const INCIDENT_TYPES = ['INJURY', 'NEAR_MISS', 'PROPERTY_DAMAGE', 'FIRE', 'CHEMICAL']
const SEVERITY_LEVELS = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']

/** Report a safety incident (/safety/incidents/new). */
export default function SafetyIncidentForm() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { toast } = useToast()

  const { data: machines, isLoading: machinesLoading } = useQuery({
    queryKey: ['machines-list'],
    queryFn: () => masterApi.getMachines({ pageSize: 100 }),
  })

  const { data: employees, isLoading: employeesLoading } = useQuery({
    queryKey: ['employees-list'],
    queryFn: () => masterApi.getEmployees({ pageSize: 200 }),
  })

  const form = useForm<FormData>({ resolver: zodResolver(schema) })

  const createMutation = useMutation({
    mutationFn: (data: FormData) => safetyApi.createIncident(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['safety-incidents'] })
      toast({ title: 'Incident reported successfully' })
      navigate('/safety/incidents')
    },
    onError: () => toast({ title: 'Failed to report incident', variant: 'destructive' }),
  })

  return (
    <FormPage
      title="Report Safety Incident"
      description="Log an incident, near-miss, or unsafe condition"
      breadcrumbs={[{ label: 'Safety' }, { label: 'Incidents', href: '/safety/incidents' }, { label: 'New' }]}
      backTo="/safety/incidents"
      onSubmit={form.handleSubmit((d) => createMutation.mutate(d))}
      saving={createMutation.isPending}
      submitLabel="Submit Report"
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <FormField label="Incident Type" required error={form.formState.errors.incidentType?.message}>
            <Select onValueChange={(v) => form.setValue('incidentType', v)}>
              <SelectTrigger><SelectValue placeholder="Select type" /></SelectTrigger>
              <SelectContent>
                {INCIDENT_TYPES.map((t) => (
                  <SelectItem key={t} value={t}>{t.replace('_', ' ')}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
          <FormField label="Severity" required error={form.formState.errors.severity?.message}>
            <Select onValueChange={(v) => form.setValue('severity', v)}>
              <SelectTrigger><SelectValue placeholder="Select severity" /></SelectTrigger>
              <SelectContent>
                {SEVERITY_LEVELS.map((s) => (
                  <SelectItem key={s} value={s}>{s}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
        </div>
        <FormField label="Date & Time of Incident" required error={form.formState.errors.occurredAt?.message}>
          <Input type="datetime-local" {...form.register('occurredAt')} />
        </FormField>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <FormField label="Machine Involved">
            <WithAdd entity="machine">
            <Select onValueChange={(v) => form.setValue('machineId', v)} disabled={machinesLoading}>
              <SelectTrigger><SelectValue placeholder={machinesLoading ? 'Loading machines…' : 'Select machine (optional)'} /></SelectTrigger>
              <SelectContent>
                <SelectItem value="">None</SelectItem>
                {(machines?.items || []).map((m: any) => (
                  <SelectItem key={m.id} value={m.id}>{m.code} — {m.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            </WithAdd>
          </FormField>
          <FormField label="Employee Involved">
            <WithAdd entity="employee">
            <Select onValueChange={(v) => form.setValue('employeeId', v)} disabled={employeesLoading}>
              <SelectTrigger><SelectValue placeholder={employeesLoading ? 'Loading employees…' : 'Select employee (optional)'} /></SelectTrigger>
              <SelectContent>
                <SelectItem value="">None</SelectItem>
                {(employees?.items || []).map((e: any) => (
                  <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            </WithAdd>
          </FormField>
        </div>
        <FormField label="Description" required error={form.formState.errors.description?.message}>
          <Textarea {...form.register('description')} placeholder="Describe what happened in detail..." rows={4} />
        </FormField>
        <FormField label="Immediate Corrective Action Taken">
          <Textarea {...form.register('correctiveAction')} placeholder="What immediate action was taken?" rows={2} />
        </FormField>
      </div>
    </FormPage>
  )
}
