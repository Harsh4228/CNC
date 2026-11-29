import { useEffect, useState } from 'react'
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
/** Usual measuring instruments; the company's own types (already on a gauge) are added to the list */
const STANDARD_TYPES = [
  'VERNIER', 'MICROMETER', 'BORE GAUGE', 'DIAL INDICATOR', 'HEIGHT GAUGE', 'DEPTH GAUGE', 'PLUG GAUGE', 'RING GAUGE',
  'THREAD PLUG GAUGE', 'THREAD RING GAUGE', 'SNAP GAUGE', 'PIN GAUGE', 'SLIP GAUGE', 'FEELER GAUGE', 'RADIUS GAUGE',
  'BEVEL PROTRACTOR', 'SURFACE ROUGHNESS TESTER', 'PROFILE PROJECTOR', 'CMM',
]
/** One spelling per type: "vernier  caliper" → "VERNIER CALIPER" */
const typeKey = (t: string) => t.trim().replace(/\s+/g, ' ').toUpperCase()
const NEW_TYPE = '__new__'

export default function GaugeForm() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const qc = useQueryClient()

  // No single-get endpoint for gauges: the gauge is found in the list
  const { data: listData, isLoading } = useQuery({
    queryKey: ['gauges', 'form-source'],
    queryFn: () => masterApi.getGauges({ page: 1, limit: 500 }),
  })
  // Pick from the list (one spelling per type), or add a new one
  const types = [...new Set([...STANDARD_TYPES, ...((listData?.items as Gauge[] | undefined) ?? []).map((g) => typeKey(g.gaugeType ?? '')).filter(Boolean)])].sort()
  const [newType, setNewType] = useState<string | null>(null)
  const editing: Gauge | null = id ? ((listData?.items as Gauge[] | undefined)?.find((g) => g.id === id) ?? null) : null

  const { register, handleSubmit, reset, setValue, watch, formState: { errors } } = useForm<FormData>({ resolver: zodResolver(schema) })
  const gaugeType = watch('gaugeType') ?? ''

  useEffect(() => {
    if (!editing) return
    reset({
      code: editing.code,
      name: editing.name,
      gaugeType: editing.gaugeType ? typeKey(editing.gaugeType) : '',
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
        <FormField label="Type" required error={errors.gaugeType?.message}>
          <select className="h-9 w-full rounded-md border border-input bg-card px-2 text-sm"
            value={newType !== null ? NEW_TYPE : gaugeType}
            onChange={(e) => {
              if (e.target.value === NEW_TYPE) { setNewType(''); setValue('gaugeType', '', { shouldValidate: false }) }
              else { setNewType(null); setValue('gaugeType', e.target.value, { shouldValidate: true, shouldDirty: true }) }
            }}>
            <option value="">— Choose the type —</option>
            {types.map((t) => <option key={t} value={t}>{t}</option>)}
            {gaugeType && !types.includes(gaugeType) && newType === null && <option value={gaugeType}>{gaugeType}</option>}
            <option value={NEW_TYPE}>+ Add new type…</option>
          </select>
          {newType !== null && (
            <Input autoFocus className="mt-1" maxLength={50} value={newType} placeholder="New type, e.g. AIR GAUGE"
              onChange={(e) => { setNewType(e.target.value); setValue('gaugeType', typeKey(e.target.value), { shouldValidate: true, shouldDirty: true }) }} />
          )}
        </FormField>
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
