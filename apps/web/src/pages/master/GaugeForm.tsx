import { useEffect } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { FormPage } from '@/components/shared/FormPage'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { FormField } from '@/components/shared/FormField'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'
import { masterApi } from '@/lib/api'
import type { Gauge } from '@/types'
import { apiMessage } from '@/lib/errors'

const schema = z.object({
  code: z.string().min(1, 'Required'),
  name: z.string().min(1, 'Required'),
  gaugeType: z.string().min(1, 'Required'),
  storageLocation: z.string().optional(),
  calibrationFrequencyDays: z.coerce.number().optional(),
  nextCalibrationDue: z.string().optional(),
})

type FormData = z.infer<typeof schema>

/** New gauge (/master/gauges/new) or edit gauge (/master/gauges/:id/edit). */
export default function GaugeForm() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const qc = useQueryClient()

  // No single-get endpoint for gauges: the gauge is found in the list
  const { data: listData, isLoading } = useQuery({
    queryKey: ['gauges', 'form-source'],
    queryFn: () => masterApi.getGauges({ page: 1, limit: 500 }),
    enabled: !!id,
  })
  const editing: Gauge | null = id ? ((listData?.items as Gauge[] | undefined)?.find((g) => g.id === id) ?? null) : null

  const { register, handleSubmit, reset, formState: { errors } } = useForm<FormData>({ resolver: zodResolver(schema) })

  useEffect(() => {
    if (!editing) return
    reset({
      code: editing.code,
      name: editing.name,
      gaugeType: editing.gaugeType || '',
      storageLocation: editing.storageLocation || '',
      calibrationFrequencyDays: editing.calibrationFrequencyDays,
      nextCalibrationDue: editing.nextCalibrationDue
        ? new Date(editing.nextCalibrationDue).toISOString().split('T')[0]
        : '',
    })
  }, [editing, reset])

  const mutation = useMutation({
    mutationFn: (d: FormData) => id ? masterApi.updateGauge(id, d) : masterApi.createGauge(d),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['gauges'] }); toast({ title: 'Gauge saved' }); navigate('/master/gauges') },
    onError: (error: unknown) => toast({ title: 'Error', description: apiMessage(error), variant: 'destructive' }),
  })

  if (id && isLoading) return <MachineLoader label="Loading gauge..." />
  if (id && !editing) return <div className="p-6 text-sm text-muted-foreground">Gauge not found.</div>

  return (
    <FormPage
      title={id ? 'Edit Gauge' : 'New Gauge'}
      description="Measuring instrument and calibration schedule"
      breadcrumbs={[{ label: 'Master Data' }, { label: 'Gauges', href: '/master/gauges' }, { label: id ? 'Edit' : 'New' }]}
      backTo="/master/gauges"
      onSubmit={handleSubmit((d) => mutation.mutate(d))}
      saving={mutation.isPending}
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <FormField label="Code" required error={errors.code?.message}><Input {...register('code')} placeholder="GAUGE-001" /></FormField>
        <FormField label="Name" required error={errors.name?.message}><Input {...register('name')} /></FormField>
        <FormField label="Type" required error={errors.gaugeType?.message}><Input {...register('gaugeType')} placeholder="VERNIER / MICROMETER / CMM" /></FormField>
        <FormField label="Storage Location" error={errors.storageLocation?.message}><Input {...register('storageLocation')} placeholder="e.g. Cabinet A" /></FormField>
        <FormField label="Calibration Frequency (days)" error={errors.calibrationFrequencyDays?.message}>
          <Input {...register('calibrationFrequencyDays')} type="number" min="1" />
        </FormField>
        <FormField label="Next Calibration Due" error={errors.nextCalibrationDue?.message}>
          <Input {...register('nextCalibrationDue')} type="date" />
        </FormField>
      </div>
    </FormPage>
  )
}
