import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { FormPage } from '@/components/shared/FormPage'
import { FormSection } from './ui/FormSection'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { FormField } from '@/components/shared/FormField'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'
import { masterApi } from '@/lib/api'
import type { Gauge } from '@/types'
import { apiMessage } from '@/lib/errors'
import { dateInputValue, toLocalDay } from '@/lib/dates'
import { DateInput } from '@/components/ui/date-input'

const optNumber = z.preprocess((v) => (v === '' || v === null || v === undefined ? undefined : v), z.coerce.number().optional())
// Only the instrument ID and the price are needed; the rest can be filled in later
const schema = z.object({
  code: z.string().trim().min(1, 'Required'),
  name: z.string().optional(),
  gaugeType: z.string().optional(),
  serialNo: z.string().optional(),
  category: z.string().optional(),
  make: z.string().optional(),
  rangeText: z.string().optional(),
  leastCount: optNumber,
  price: z.preprocess((v) => (v === '' || v === null || v === undefined ? undefined : v),
    z.coerce.number({ required_error: 'Required', invalid_type_error: 'Required' }).positive('Required: more than 0')),
  storageLocation: z.string().optional(),
  certificateNo: z.string().optional(),
  calibrationFrequencyDays: optNumber,
  lastCalibratedAt: z.string().optional(),
  nextCalibrationDue: z.string().optional(),
})
const FREQ = [['6 months', 182], ['1 year', 365], ['2 years', 730]] as const
const dateOnly = (v?: string | null) => (v ? dateInputValue(v) : '')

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
  // Type: Instrument / Gauge, plus the company's own kinds already used
  const categories = [...new Set(['Instrument', 'Gauge', ...((listData?.items as Gauge[] | undefined) ?? []).map((g) => g.category?.trim() ?? '').filter(Boolean)])]
  const [newCategory, setNewCategory] = useState<string | null>(null)
  const editing: Gauge | null = id ? ((listData?.items as Gauge[] | undefined)?.find((g) => g.id === id) ?? null) : null

  const { register, handleSubmit, reset, setValue, watch, formState: { errors } } = useForm<FormData>({ resolver: zodResolver(schema) })
  const gaugeType = watch('gaugeType') ?? ''

  useEffect(() => {
    if (!editing) return
    reset({
      code: editing.code,
      name: editing.name,
      gaugeType: editing.gaugeType ? typeKey(editing.gaugeType) : '',
      serialNo: editing.serialNo ?? '',
      category: editing.category ?? '',
      make: editing.make ?? '',
      rangeText: editing.rangeText ?? '',
      leastCount: editing.leastCount != null ? Number(editing.leastCount) : undefined,
      price: editing.price != null ? Number(editing.price) : (undefined as unknown as number),
      storageLocation: editing.storageLocation || '',
      certificateNo: editing.certificateNo ?? '',
      calibrationFrequencyDays: editing.calibrationFrequencyDays,
      lastCalibratedAt: dateOnly(editing.lastCalibratedAt),
      nextCalibrationDue: dateOnly(editing.nextCalibrationDue),
    })
  }, [editing, reset])

  const mutation = useMutation({
    mutationFn: (d: FormData) => id ? masterApi.updateGauge(id, d) : masterApi.createGauge(d),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['gauges'] }); toast({ title: 'Instrument saved' }); navigate('/master/gauges') },
    onError: (error: unknown) => toast({ title: 'Error', description: apiMessage(error), variant: 'destructive' }),
  })

  if (id && isLoading) return <MachineLoader label="Loading instrument..." />
  if (id && !editing) return <div className="p-6 text-sm text-muted-foreground">Instrument not found.</div>

  // Due date from the calibration date + how often (when the due date is still empty or was worked out before)
  const freq = watch('calibrationFrequencyDays')
  const last = watch('lastCalibratedAt')
  const fillDue = (lastDate?: string, days?: number) => {
    if (!lastDate || !days) return
    const d = new Date(lastDate); d.setDate(d.getDate() + Number(days))
    setValue('nextCalibrationDue', toLocalDay(d), { shouldDirty: true })
  }

  return (
    <FormPage
      title={id ? 'Edit instrument' : 'New instrument'}
      description="Measuring instrument / gauge and its calibration. Only the ID and the price are needed."
      breadcrumbs={[{ label: 'Master Data' }, { label: 'Instruments & Gauges', href: '/master/gauges' }, { label: id ? 'Edit' : 'New' }]}
      backTo="/master/gauges"
      onSubmit={handleSubmit((d) => mutation.mutate(d))}
      saving={mutation.isPending}
      card={false}
    >
      <div className="space-y-4">
      <FormSection title="Instrument" hint="What it is and what it cost.">
        <FormField label="Instrument ID" required error={errors.code?.message}><Input {...register('code')} className="font-mono" placeholder="e.g. GO/VC-01" /></FormField>
        <FormField label="Name" hint="Blank = the description"><Input {...register('name')} /></FormField>
        <FormField label="Type" hint="Instrument, Gauge, or add your own">
          <select className="h-9 w-full rounded-md border border-input bg-card px-2 text-sm"
            value={newCategory !== null ? NEW_TYPE : (watch('category') ?? '')}
            onChange={(e) => {
              if (e.target.value === NEW_TYPE) { setNewCategory(''); setValue('category', '', { shouldDirty: true }) }
              else { setNewCategory(null); setValue('category', e.target.value, { shouldDirty: true }) }
            }}>
            <option value="">— Choose —</option>
            {categories.map((c) => <option key={c} value={c}>{c}</option>)}
            <option value={NEW_TYPE}>+ Add new type…</option>
          </select>
          {newCategory !== null && (
            <Input autoFocus className="mt-1" maxLength={50} value={newCategory} placeholder="e.g. Equipment, Fixture gauge"
              onChange={(e) => { setNewCategory(e.target.value); setValue('category', e.target.value.trim(), { shouldDirty: true }) }} />
          )}
        </FormField>
        <FormField label="Description" hint="What it is" error={errors.gaugeType?.message}>
          <select className="h-9 w-full rounded-md border border-input bg-card px-2 text-sm"
            value={newType !== null ? NEW_TYPE : gaugeType}
            onChange={(e) => {
              if (e.target.value === NEW_TYPE) { setNewType(''); setValue('gaugeType', '', { shouldValidate: false }) }
              else { setNewType(null); setValue('gaugeType', e.target.value, { shouldValidate: true, shouldDirty: true }) }
            }}>
            <option value="">— Choose —</option>
            {types.map((t) => <option key={t} value={t}>{t}</option>)}
            {gaugeType && !types.includes(gaugeType) && newType === null && <option value={gaugeType}>{gaugeType}</option>}
            <option value={NEW_TYPE}>+ Add new type…</option>
          </select>
          {newType !== null && (
            <Input autoFocus className="mt-1" maxLength={50} value={newType} placeholder="e.g. DIAL TEST INDICATOR"
              onChange={(e) => { setNewType(e.target.value); setValue('gaugeType', typeKey(e.target.value), { shouldValidate: true, shouldDirty: true }) }} />
          )}
        </FormField>
        <FormField label="Price (₹)" required error={errors.price?.message}><Input {...register('price')} type="number" min="0" step="0.01" /></FormField>
      </FormSection>
      <FormSection title="Make and range" hint="As printed on the instrument.">
        <FormField label="Serial no."><Input {...register('serialNo')} className="font-mono" /></FormField>
        <FormField label="Make"><Input {...register('make')} placeholder="e.g. Mitutoyo, Insize" /></FormField>
        <FormField label="Range" hint="As written, e.g. 0-300 or 1600 X 1000"><Input {...register('rangeText')} /></FormField>
        <FormField label="Least count (mm)" error={errors.leastCount?.message}><Input {...register('leastCount')} type="number" min="0" step="any" placeholder="e.g. 0.01" /></FormField>
        <FormField label="Location"><Input {...register('storageLocation')} placeholder="e.g. QC room, Cabinet A" /></FormField>
      </FormSection>
      <FormSection title="Calibration" hint="The due date is worked out for you from the calibration date.">
        <FormField label="Calibration every (days)" error={errors.calibrationFrequencyDays?.message}>
          <div className="flex flex-wrap items-center gap-1.5">
            <Input {...register('calibrationFrequencyDays')} type="number" min="1" className="w-24" />
            {FREQ.map(([l, d]) => (
              <button key={l} type="button" onClick={() => { setValue('calibrationFrequencyDays', d, { shouldDirty: true }); fillDue(last, d) }}
                className={`h-8 rounded-md border px-2 text-xs ${Number(freq) === d ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-muted'}`}>{l}</button>
            ))}
          </div>
        </FormField>
        <FormField label="Date of calibration">
          <Input {...register('lastCalibratedAt', { onChange: (e) => fillDue(e.target.value, freq) })} type="date" />
        </FormField>
        <FormField label="Due date" hint="Filled from the calibration date + how often; change if needed" error={errors.nextCalibrationDue?.message}>
          <DateInput {...register('nextCalibrationDue')} />
        </FormField>
        <FormField label="Certificate no."><Input {...register('certificateNo')} /></FormField>
      </FormSection>
      </div>
    </FormPage>
  )
}
