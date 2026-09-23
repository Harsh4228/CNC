import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm, useFieldArray, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { ArrowLeft, Plus, Save, Trash2 } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { FormField } from '@/components/shared/FormField'
import { LoadingSpinner } from '@/components/shared/LoadingSpinner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { masterApi } from '@/lib/api'
import { formatCurrency } from '@/lib/utils'
import { useAuth } from '@/hooks/useAuth'
import { useDebounce } from '@/hooks/useDebounce'
import {
  MACHINE_TYPES, MACHINE_CONTROL_TYPES, COST_BASIS_LABEL, COST_ROLES, enumLabel,
} from '@/lib/machineCost'
import type { CostHead, CostBasis, Machine, MachineRatePreview, MachineStatus } from '@/types'

const MACHINE_STATUSES: MachineStatus[] = ['IDLE', 'RUNNING', 'BREAKDOWN', 'MAINTENANCE', 'OFFLINE']
const CONTROLLER_MAKES = ['Fanuc', 'Siemens', 'Mitsubishi', 'Heidenhain', 'Haas', 'Mazatrol', 'Fagor', 'GSK', 'Syntec']

const costLineSchema = z.object({
  costHeadId: z.string(),
  name: z.string(),
  category: z.string(),
  basis: z.string(),
  amount: z.string(),
  notes: z.string(),
})

// Only identity fields are required; blanks are sent as-is and the API turns them into null / 0
const schema = z.object({
  code: z.string().trim().min(1, 'Required'),
  name: z.string().trim().min(1, 'Required'),
  machineType: z.string().min(1, 'Required'),
  controlType: z.string().min(1, 'Required'),
  currentStatus: z.string(),
  controllerMake: z.string(),
  manufacturer: z.string(),
  model: z.string(),
  serialNo: z.string(),
  yearOfManufacture: z.string(),
  location: z.string(),

  numberOfAxes: z.string(),
  spindleMaxRpm: z.string(),
  spindlePowerKw: z.string(),
  energyRatingKw: z.string(),
  toolMagazineCapacity: z.string(),
  xTravelMm: z.string(),
  yTravelMm: z.string(),
  zTravelMm: z.string(),
  tableSize: z.string(),
  maxJobWeightKg: z.string(),
  maxTurningDiaMm: z.string(),

  shiftCapacityHours: z.string(),
  shiftsPerDay: z.string(),
  workingDaysPerMonth: z.string(),
  avgLoadPercent: z.string(),

  purchaseCost: z.string(),
  installationCost: z.string(),
  salvageValue: z.string(),
  usefulLifeYears: z.string(),
  depreciationRate: z.string(),
  purchaseDate: z.string(),
  installationDate: z.string(),
  warrantyExpiry: z.string(),
  amcExpiry: z.string(),

  hourlyRate: z.string(),
  notes: z.string(),
  costs: z.array(costLineSchema),
})

type FormData = z.infer<typeof schema>

const str = (v: unknown) => (v === null || v === undefined ? '' : String(v))
const dateStr = (v: unknown) => (v ? String(v).slice(0, 10) : '')

const EMPTY: FormData = {
  code: '', name: '', machineType: '', controlType: 'CNC', currentStatus: 'IDLE',
  controllerMake: '', manufacturer: '', model: '', serialNo: '', yearOfManufacture: '', location: '',
  numberOfAxes: '', spindleMaxRpm: '', spindlePowerKw: '', energyRatingKw: '', toolMagazineCapacity: '',
  xTravelMm: '', yTravelMm: '', zTravelMm: '', tableSize: '', maxJobWeightKg: '', maxTurningDiaMm: '',
  shiftCapacityHours: '', shiftsPerDay: '', workingDaysPerMonth: '', avgLoadPercent: '',
  purchaseCost: '0', installationCost: '0', salvageValue: '0', usefulLifeYears: '', depreciationRate: '',
  purchaseDate: '', installationDate: '', warrantyExpiry: '', amcExpiry: '',
  hourlyRate: '', notes: '', costs: [],
}

function toForm(m: Machine): FormData {
  return {
    code: m.code, name: m.name, machineType: m.machineType, controlType: m.controlType ?? 'CNC',
    currentStatus: m.currentStatus, controllerMake: str(m.controllerMake), manufacturer: str(m.manufacturer),
    model: str(m.model), serialNo: str(m.serialNo), yearOfManufacture: str(m.yearOfManufacture), location: str(m.location),
    numberOfAxes: str(m.numberOfAxes), spindleMaxRpm: str(m.spindleMaxRpm), spindlePowerKw: str(m.spindlePowerKw),
    energyRatingKw: str(m.energyRatingKw), toolMagazineCapacity: str(m.toolMagazineCapacity),
    xTravelMm: str(m.xTravelMm), yTravelMm: str(m.yTravelMm), zTravelMm: str(m.zTravelMm), tableSize: str(m.tableSize),
    maxJobWeightKg: str(m.maxJobWeightKg), maxTurningDiaMm: str(m.maxTurningDiaMm),
    shiftCapacityHours: str(m.shiftCapacityHours), shiftsPerDay: str(m.shiftsPerDay),
    workingDaysPerMonth: str(m.workingDaysPerMonth), avgLoadPercent: str(m.avgLoadPercent),
    purchaseCost: str(m.purchaseCost ?? 0), installationCost: str(m.installationCost ?? 0), salvageValue: str(m.salvageValue ?? 0),
    usefulLifeYears: str(m.usefulLifeYears), depreciationRate: str(m.depreciationRate),
    purchaseDate: dateStr(m.purchaseDate), installationDate: dateStr(m.installationDate),
    warrantyExpiry: dateStr(m.warrantyExpiry), amcExpiry: dateStr(m.amcExpiry),
    hourlyRate: str(m.hourlyRate), notes: str(m.notes),
    costs: (m.costs ?? []).map((c) => ({
      costHeadId: c.costHeadId, name: c.costHeadName, category: c.category, basis: c.basis,
      amount: str(c.amount), notes: str(c.notes),
    })),
  }
}

function toPayload(d: FormData, withCosts: boolean) {
  const { costs, ...fields } = d
  if (!withCosts) {
    // Cost fields were never loaded for this role — leave them untouched on the server
    const {
      purchaseCost: _pc, installationCost: _ic, salvageValue: _sv, usefulLifeYears: _ul,
      depreciationRate: _dr, hourlyRate: _hr, avgLoadPercent: _al, ...rest
    } = fields
    return rest
  }
  return {
    ...fields,
    costs: costs.map((c) => ({ costHeadId: c.costHeadId, amount: c.amount, notes: c.notes })),
  }
}

/** Only the inputs of the machine hour rate — the preview query is keyed on these. */
const RATE_FIELDS = [
  'shiftCapacityHours', 'shiftsPerDay', 'workingDaysPerMonth', 'energyRatingKw', 'avgLoadPercent',
  'purchaseCost', 'installationCost', 'salvageValue', 'usefulLifeYears', 'depreciationRate',
] as const

export default function MachineForm() {
  const { id } = useParams<{ id: string }>()
  const isEdit = !!id
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [headToAdd, setHeadToAdd] = useState('')
  const { hasAnyRole } = useAuth()
  const showCosts = hasAnyRole(...COST_ROLES)

  const { data: machine, isLoading } = useQuery<Machine>({
    queryKey: ['machine', id],
    queryFn: () => masterApi.getMachine(id!),
    enabled: isEdit,
  })

  const { data: costHeadData } = useQuery({
    queryKey: ['cost-heads', 'active'],
    queryFn: () => masterApi.getCostHeads({ pageSize: 500, isActive: true }),
    enabled: showCosts,
  })
  const costHeads: CostHead[] = costHeadData?.items ?? []

  const { register, handleSubmit, reset, setValue, control, formState: { errors } } = useForm<FormData>({
    resolver: zodResolver(schema),
    defaultValues: EMPTY,
  })
  const { fields, append, remove } = useFieldArray({ control, name: 'costs', keyName: 'key' })

  useEffect(() => { if (machine) reset(toForm(machine)) }, [machine, reset])

  const values = useWatch({ control })

  // Live rate preview: the API computes it; debounce so typing doesn't fire a request per keystroke
  // (serialised so the debounced value is compared by content, not object identity)
  const rateInput = useDebounce(JSON.stringify({
    ...Object.fromEntries(RATE_FIELDS.map((k) => [k, values[k] ?? ''])),
    costs: (values.costs ?? []).map((c) => ({ costHeadId: c?.costHeadId ?? '', amount: c?.amount ?? '' })),
  }), 300)
  const { data: preview } = useQuery<MachineRatePreview>({
    queryKey: ['machine-rate-preview', rateInput],
    queryFn: () => masterApi.calculateMachineRate(JSON.parse(rateInput)),
    enabled: showCosts,
    placeholderData: (prev) => prev,
    staleTime: 60_000,
  })
  const rate = preview?.rate
  const perHourByHead = new Map((preview?.costs ?? []).map((c) => [c.costHeadId, c.perHour]))

  const addedIds = new Set((values.costs ?? []).map((c) => c?.costHeadId))
  const availableHeads = costHeads.filter((h) => !addedIds.has(h.id))

  function addHead(head: CostHead) {
    append({
      costHeadId: head.id, name: head.name, category: head.category, basis: head.basis,
      amount: str(head.defaultAmount ?? 0), notes: '',
    })
  }

  const mutation = useMutation({
    mutationFn: (d: FormData) => isEdit ? masterApi.updateMachine(id!, toPayload(d, showCosts)) : masterApi.createMachine(toPayload(d, showCosts)),
    onSuccess: (saved: Machine) => {
      qc.invalidateQueries({ queryKey: ['machines'] })
      qc.invalidateQueries({ queryKey: ['machine', saved?.id ?? id] })
      toast({ title: isEdit ? 'Machine updated' : 'Machine created' })
      navigate(`/master/machines/${saved?.id ?? id}`)
    },
    onError: (error: any) => {
      const fieldErrors = error?.response?.data?.errors as { field: string; message: string }[] | undefined
      toast({
        title: 'Error',
        description: fieldErrors?.length
          ? fieldErrors.map((e) => `${e.field}: ${e.message}`).join(', ')
          : error?.response?.data?.message,
        variant: 'destructive',
      })
    },
  })

  if (isEdit && isLoading) return <LoadingSpinner />

  const selectField = (name: 'machineType' | 'controlType' | 'currentStatus', options: string[], placeholder: string) => (
    <Select value={values[name] || ''} onValueChange={(v) => setValue(name, v, { shouldValidate: true })}>
      <SelectTrigger><SelectValue placeholder={placeholder} /></SelectTrigger>
      <SelectContent>
        {options.map((o) => <SelectItem key={o} value={o}>{enumLabel(o)}</SelectItem>)}
      </SelectContent>
    </Select>
  )

  const numInput = (name: keyof FormData, placeholder?: string, step = 'any') => (
    <Input type="number" min={0} step={step} {...register(name)} placeholder={placeholder} />
  )

  const backTo = isEdit ? `/master/machines/${id}` : '/master/machines'

  return (
    <form onSubmit={handleSubmit((d) => mutation.mutate(d))} className="space-y-6">
      <PageHeader
        title={isEdit ? `Edit ${machine?.name ?? 'Machine'}` : 'New Machine'}
        description="Machine details, specification and cost heads"
        breadcrumbs={[
          { label: 'Master Data' },
          { label: 'Machines', href: '/master/machines' },
          { label: isEdit ? machine?.code ?? 'Edit' : 'New' },
        ]}
        actions={<>
          <Button type="button" variant="outline" onClick={() => navigate(backTo)}><ArrowLeft className="mr-2 h-4 w-4" />Cancel</Button>
          <Button type="submit" disabled={mutation.isPending}><Save className="mr-2 h-4 w-4" />{mutation.isPending ? 'Saving...' : 'Save Machine'}</Button>
        </>}
      />

      {/* ── Basic ─────────────────────────────────────────── */}
      <Card>
        <CardHeader><CardTitle>Basic Information</CardTitle></CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <FormField label="Code" required error={errors.code?.message}><Input {...register('code')} placeholder="VMC-001" /></FormField>
          <FormField label="Name" required error={errors.name?.message}><Input {...register('name')} placeholder="Makino V56i" /></FormField>
          <FormField label="Control Type" required error={errors.controlType?.message}>{selectField('controlType', MACHINE_CONTROL_TYPES, 'Select...')}</FormField>
          <FormField label="Machine Type" required error={errors.machineType?.message}>{selectField('machineType', MACHINE_TYPES, 'Select type...')}</FormField>
          <FormField label="Controller Make">
            <Input {...register('controllerMake')} list="controller-makes" placeholder="Fanuc 0i-MF" />
            <datalist id="controller-makes">{CONTROLLER_MAKES.map((c) => <option key={c} value={c} />)}</datalist>
          </FormField>
          <FormField label="Manufacturer"><Input {...register('manufacturer')} placeholder="Makino" /></FormField>
          <FormField label="Model"><Input {...register('model')} placeholder="V56i" /></FormField>
          <FormField label="Serial No."><Input {...register('serialNo')} /></FormField>
          <FormField label="Year of Manufacture">{numInput('yearOfManufacture', '2022', '1')}</FormField>
          <FormField label="Location"><Input {...register('location')} placeholder="Bay A" /></FormField>
          <FormField label="Status">{selectField('currentStatus', MACHINE_STATUSES, 'Select...')}</FormField>
        </CardContent>
      </Card>

      {/* ── Technical ─────────────────────────────────────── */}
      <Card>
        <CardHeader>
          <CardTitle>Technical Specification</CardTitle>
          <CardDescription>All optional. Fill what applies to this machine type.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <FormField label="No. of Axes">{numInput('numberOfAxes', '3', '1')}</FormField>
          <FormField label="Spindle Max RPM">{numInput('spindleMaxRpm', '12000', '1')}</FormField>
          <FormField label="Spindle Power (kW)">{numInput('spindlePowerKw')}</FormField>
          <FormField label="Connected Load (kW)" hint="Total rated power; used for electricity cost">{numInput('energyRatingKw')}</FormField>
          <FormField label="Tool Magazine (pockets)">{numInput('toolMagazineCapacity', '24', '1')}</FormField>
          <FormField label="X Travel (mm)">{numInput('xTravelMm')}</FormField>
          <FormField label="Y Travel (mm)">{numInput('yTravelMm')}</FormField>
          <FormField label="Z Travel (mm)">{numInput('zTravelMm')}</FormField>
          <FormField label="Table Size"><Input {...register('tableSize')} placeholder="1000 × 500 mm" /></FormField>
          <FormField label="Max Job Weight (kg)">{numInput('maxJobWeightKg')}</FormField>
          <FormField label="Max Turning Dia (mm)" hint="Lathes / turning centers">{numInput('maxTurningDiaMm')}</FormField>
        </CardContent>
      </Card>

      {/* ── Capacity ──────────────────────────────────────── */}
      <Card>
        <CardHeader>
          <CardTitle>Capacity &amp; Utilisation</CardTitle>
          <CardDescription>Used to convert monthly/yearly costs into a per-hour rate. Blank = 8 h × 1 shift × 26 days.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <FormField label="Hours per Shift">{numInput('shiftCapacityHours', '8')}</FormField>
          <FormField label="Shifts per Day">{numInput('shiftsPerDay', '1', '1')}</FormField>
          <FormField label="Working Days / Month">{numInput('workingDaysPerMonth', '26', '1')}</FormField>
          {showCosts && <FormField label="Avg Power Load (%)" hint="Blank = 100%">{numInput('avgLoadPercent', '70')}</FormField>}
        </CardContent>
      </Card>

      {/* ── Asset ─────────────────────────────────────────── */}
      <Card>
        <CardHeader><CardTitle>Asset &amp; Depreciation</CardTitle></CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {showCosts && <>
            <FormField label="Purchase Cost (₹)">{numInput('purchaseCost')}</FormField>
            <FormField label="Installation Cost (₹)" hint="Foundation, transport, commissioning">{numInput('installationCost')}</FormField>
            <FormField label="Salvage Value (₹)">{numInput('salvageValue')}</FormField>
            <FormField label="Useful Life (years)" hint="Straight-line depreciation">{numInput('usefulLifeYears', '10', '1')}</FormField>
            <FormField label="Depreciation Rate (%/yr)" hint="Used only if useful life is blank">{numInput('depreciationRate')}</FormField>
          </>}
          <FormField label="Purchase Date"><Input type="date" {...register('purchaseDate')} /></FormField>
          <FormField label="Installation Date"><Input type="date" {...register('installationDate')} /></FormField>
          <FormField label="Warranty Expiry"><Input type="date" {...register('warrantyExpiry')} /></FormField>
          <FormField label="AMC Expiry"><Input type="date" {...register('amcExpiry')} /></FormField>
        </CardContent>
      </Card>

      {/* ── Costs ─────────────────────────────────────────── */}
      {showCosts && <Card>
        <CardHeader>
          <CardTitle>Running Costs</CardTitle>
          <CardDescription>Pick the cost heads that apply to this machine. Manage the list under Master Data → Cost Heads.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <div className="w-72">
              <Select value={headToAdd} onValueChange={setHeadToAdd}>
                <SelectTrigger><SelectValue placeholder={availableHeads.length ? 'Select cost head...' : 'All cost heads added'} /></SelectTrigger>
                <SelectContent>
                  {availableHeads.map((h) => (
                    <SelectItem key={h.id} value={h.id}>{h.name} <span className="text-muted-foreground">({COST_BASIS_LABEL[h.basis]})</span></SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button type="button" variant="outline" disabled={!headToAdd}
              onClick={() => { const h = costHeads.find((c) => c.id === headToAdd); if (h) addHead(h); setHeadToAdd('') }}>
              <Plus className="mr-2 h-4 w-4" />Add
            </Button>
            <Button type="button" variant="ghost" disabled={!availableHeads.length} onClick={() => availableHeads.forEach(addHead)}>
              Add all
            </Button>
          </div>

          {fields.length === 0 ? (
            <p className="rounded-md border border-dashed py-6 text-center text-sm text-muted-foreground">No cost heads added yet.</p>
          ) : (
            <div className="overflow-x-auto rounded-md border">
              <table className="w-full text-sm">
                <thead className="bg-muted/50">
                  <tr>
                    <th className="px-3 py-2 text-left font-medium">Cost Head</th>
                    <th className="px-3 py-2 text-left font-medium">Category</th>
                    <th className="px-3 py-2 text-left font-medium w-40">Amount</th>
                    <th className="px-3 py-2 text-left font-medium">Notes</th>
                    <th className="px-3 py-2 text-right font-medium">₹ / hour</th>
                    <th className="w-10" />
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {fields.map((f, i) => {
                    return (
                      <tr key={f.key}>
                        <td className="px-3 py-2 font-medium">{f.name}</td>
                        <td className="px-3 py-2 text-muted-foreground">{enumLabel(f.category)}</td>
                        <td className="px-3 py-2">
                          <div className="flex items-center gap-2">
                            <Input type="number" min={0} step="any" className="h-8" {...register(`costs.${i}.amount`)} />
                            <span className="whitespace-nowrap text-xs text-muted-foreground">{COST_BASIS_LABEL[f.basis as CostBasis]}</span>
                          </div>
                        </td>
                        <td className="px-3 py-2"><Input className="h-8" {...register(`costs.${i}.notes`)} /></td>
                        <td className="px-3 py-2 text-right font-mono">
                          {perHourByHead.has(f.costHeadId) ? formatCurrency(perHourByHead.get(f.costHeadId)!) : '—'}
                        </td>
                        <td className="px-2 py-2">
                          <Button type="button" variant="ghost" size="icon" onClick={() => remove(i)}><Trash2 className="h-4 w-4 text-destructive" /></Button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}

          <div className="grid gap-4 rounded-md bg-muted/40 p-4 sm:grid-cols-4">
            <div>
              <p className="text-xs text-muted-foreground">Running cost / hr</p>
              <p className="font-mono text-lg">{rate ? formatCurrency(rate.running) : '—'}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Depreciation / hr</p>
              <p className="font-mono text-lg">{rate ? formatCurrency(rate.depreciation) : '—'}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Machine hour rate (computed)</p>
              <p className="font-mono text-lg font-semibold">{rate ? formatCurrency(rate.total) : '—'}</p>
              <p className="text-xs text-muted-foreground">on {rate?.hoursPerMonth ?? '—'} hrs / month</p>
            </div>
            <FormField label="Fixed Hourly Rate (₹)" hint="Optional; overrides the computed rate for quoting">
              {numInput('hourlyRate', rate?.total.toFixed(2))}
            </FormField>
          </div>
        </CardContent>
      </Card>}

      <Card>
        <CardHeader><CardTitle>Notes</CardTitle></CardHeader>
        <CardContent><Textarea rows={3} {...register('notes')} /></CardContent>
      </Card>

      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={() => navigate(backTo)}>Cancel</Button>
        <Button type="submit" disabled={mutation.isPending}><Save className="mr-2 h-4 w-4" />{mutation.isPending ? 'Saving...' : 'Save Machine'}</Button>
      </div>
    </form>
  )
}
