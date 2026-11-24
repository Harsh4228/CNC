import { useEffect } from 'react'
import { useParams, useNavigate, useLocation } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { FormPage } from '@/components/shared/FormPage'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { FormField } from '@/components/shared/FormField'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { toolroomApi } from '@/lib/api'
import { apiMessage } from '@/lib/errors'

const schema = z.object({
  code: z.string().min(1, 'Required'),
  name: z.string().min(1, 'Required'),
  assetType: z.string().min(1, 'Required'),
  notes: z.string().optional(),
  currentLocation: z.string().optional(),
  status: z.string().default('AVAILABLE'),
  ownership: z.string().default('INTERNAL'),
})

type FormData = z.infer<typeof schema>

/** New fixture (/toolroom/fixtures/new) or edit (/toolroom/fixtures/:id/edit). */
export default function FixtureForm() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const stateRow = (useLocation().state as { row?: any } | null)?.row

  // No single-get endpoint: use the row handed over by the list, else find it in the list endpoint
  const { data: listData, isLoading } = useQuery({
    queryKey: ['fixtures', 'for-edit'],
    queryFn: () => toolroomApi.getFixtures({ page: 1, limit: 500 }),
    enabled: !!id && !stateRow,
  })
  const editing: any = id ? (stateRow ?? (listData?.items as any[] | undefined)?.find((f) => f.id === id) ?? null) : null

  const { register, handleSubmit, reset, setValue, formState: { errors } } = useForm<FormData>({
    resolver: zodResolver(schema),
    defaultValues: { status: 'AVAILABLE', ownership: 'INTERNAL' },
  })

  useEffect(() => {
    if (!editing) return
    reset({
      code: editing.code,
      name: editing.name,
      assetType: editing.assetType,
      notes: editing.notes || '',
      currentLocation: editing.currentLocation || '',
      status: editing.status,
      ownership: editing.ownership || 'INTERNAL',
    })
  }, [editing?.id, reset]) // eslint-disable-line react-hooks/exhaustive-deps

  const mutation = useMutation({
    mutationFn: (d: FormData) => id ? toolroomApi.updateFixture(id, d) : toolroomApi.createFixture(d),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['fixtures'] })
      toast({ title: id ? 'Fixture updated' : 'Fixture created' })
      navigate('/toolroom/fixtures')
    },
    onError: (error: unknown) => toast({ title: 'Error', description: apiMessage(error), variant: 'destructive' }),
  })

  if (id && !editing) {
    return isLoading ? <MachineLoader label="Loading fixture..." /> : <p className="p-6 text-sm text-muted-foreground">Fixture not found.</p>
  }

  return (
    <FormPage
      title={id ? 'Edit Fixture' : 'New Fixture'}
      description="Track jigs, fixtures, and production assets"
      breadcrumbs={[{ label: 'Tool Room' }, { label: 'Fixtures & Assets', href: '/toolroom/fixtures' }, { label: id ? 'Edit' : 'New' }]}
      backTo="/toolroom/fixtures"
      onSubmit={handleSubmit((d) => mutation.mutate(d))}
      saving={mutation.isPending}
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <FormField label="Code" required error={errors.code?.message}><Input {...register('code')} /></FormField>
        <FormField label="Name" required error={errors.name?.message}><Input {...register('name')} /></FormField>
        <FormField label="Type" required error={errors.assetType?.message}>
          <Select onValueChange={(v) => setValue('assetType', v)} defaultValue={editing?.assetType}>
            <SelectTrigger><SelectValue placeholder="Select type" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="JIG">Jig</SelectItem>
              <SelectItem value="FIXTURE">Fixture</SelectItem>
              <SelectItem value="DIE">Die</SelectItem>
              <SelectItem value="MOLD">Mold</SelectItem>
              <SelectItem value="TEMPLATE">Template</SelectItem>
            </SelectContent>
          </Select>
        </FormField>
        <FormField label="Location" error={errors.currentLocation?.message}><Input {...register('currentLocation')} placeholder="e.g. Shelf A-3" /></FormField>
        <FormField label="Ownership" error={errors.ownership?.message}>
          <Select onValueChange={(v) => setValue('ownership', v)} defaultValue={editing?.ownership || 'INTERNAL'}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="INTERNAL">Internal</SelectItem>
              <SelectItem value="CUSTOMER">Customer</SelectItem>
            </SelectContent>
          </Select>
        </FormField>
        <FormField label="Status" error={errors.status?.message}>
          <Select onValueChange={(v) => setValue('status', v)} defaultValue={editing?.status || 'AVAILABLE'}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="AVAILABLE">Available</SelectItem>
              <SelectItem value="IN_USE">In Use</SelectItem>
              <SelectItem value="MAINTENANCE">Maintenance</SelectItem>
              <SelectItem value="RETIRED">Retired</SelectItem>
            </SelectContent>
          </Select>
        </FormField>
        <FormField label="Notes" error={errors.notes?.message} className="md:col-span-2">
          <Input {...register('notes')} placeholder="Optional notes" />
        </FormField>
      </div>
    </FormPage>
  )
}
