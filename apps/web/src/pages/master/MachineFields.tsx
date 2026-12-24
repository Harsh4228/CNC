/**
 * The machine's fields — one source of truth for "New machine" (MachineForm) and the machine page's edit mode
 * (MachineDetail). Schema, form ↔ API mapping and the field layout live here; the pages own the form and the save.
 */
import { useState, type ReactElement } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Controller, useFieldArray, useWatch, type UseFormReturn } from 'react-hook-form'
import { z } from 'zod'
import { Plus, Trash2 } from 'lucide-react'
import { FormField } from '@/components/shared/FormField'
import { useEditMode, EDITABLE } from '@/components/shared/EditMode'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { AddMachineTypeDialog } from './MachineTypesDialog'
import { masterApi } from '@/lib/api'
import { formatCurrency } from '@/lib/utils'
import { useDebounce } from '@/hooks/useDebounce'
import { COST_BASIS_LABEL, enumLabel } from '@/lib/machineCost'
import { useMachineTypes } from '@/hooks/useMachineTypes'
import type { CostHead, CostBasis, Machine, MachineRatePreview, MachineStatus } from '@/types'
import { SearchPicker } from '@/components/production/board/pickers'
import { SuggestInput } from '@/components/shared/SuggestInput'
import { DateInput } from '@/components/ui/date-input'

/** The dropdown entry that opens "add a machine type" (never stored) */
const ADD_NEW = '__add_new_type__'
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
export const machineSchema = z.object({
  code: z.string().trim().min(1, 'Required'),
  name: z.string().trim().min(1, 'Required'),
  machineType: z.string().min(1, 'Required'),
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
  setupHourlyRate: z.string(),
  /** Carries a share of Finance → Shop costs in its hour rate (off for compressors, welding sets…) */
  carriesShopCost: z.boolean(),
  notes: z.string(),
  costs: z.array(costLineSchema),
})

export type MachineFormData = z.infer<typeof machineSchema>

const str = (v: unknown) => (v === null || v === undefined ? '' : String(v))
const dateStr = (v: unknown) => (v ? String(v).slice(0, 10) : '')

export const EMPTY_MACHINE: MachineFormData = {
  code: '', name: '', machineType: '', currentStatus: 'IDLE',
  controllerMake: '', manufacturer: '', model: '', serialNo: '', yearOfManufacture: '', location: '',
  numberOfAxes: '', spindleMaxRpm: '', spindlePowerKw: '', energyRatingKw: '', toolMagazineCapacity: '',
  xTravelMm: '', yTravelMm: '', zTravelMm: '', tableSize: '', maxJobWeightKg: '', maxTurningDiaMm: '',
  shiftCapacityHours: '', shiftsPerDay: '', workingDaysPerMonth: '',
  purchaseCost: '0', installationCost: '0', salvageValue: '0', usefulLifeYears: '', depreciationRate: '',
  purchaseDate: '', installationDate: '', warrantyExpiry: '', amcExpiry: '',
  hourlyRate: '', setupHourlyRate: '', carriesShopCost: true, notes: '', costs: [],
}

export function machineToForm(m: Machine): MachineFormData {
  return {
    code: m.code, name: m.name, machineType: m.machineType,
    currentStatus: m.currentStatus, controllerMake: str(m.controllerMake), manufacturer: str(m.manufacturer),
    model: str(m.model), serialNo: str(m.serialNo), yearOfManufacture: str(m.yearOfManufacture), location: str(m.location),
    numberOfAxes: str(m.numberOfAxes), spindleMaxRpm: str(m.spindleMaxRpm), spindlePowerKw: str(m.spindlePowerKw),
    energyRatingKw: str(m.energyRatingKw), toolMagazineCapacity: str(m.toolMagazineCapacity),
    xTravelMm: str(m.xTravelMm), yTravelMm: str(m.yTravelMm), zTravelMm: str(m.zTravelMm), tableSize: str(m.tableSize),
    maxJobWeightKg: str(m.maxJobWeightKg), maxTurningDiaMm: str(m.maxTurningDiaMm),
    shiftCapacityHours: str(m.shiftCapacityHours), shiftsPerDay: str(m.shiftsPerDay),
    workingDaysPerMonth: str(m.workingDaysPerMonth),
    purchaseCost: str(m.purchaseCost ?? 0), installationCost: str(m.installationCost ?? 0), salvageValue: str(m.salvageValue ?? 0),
    usefulLifeYears: str(m.usefulLifeYears), depreciationRate: str(m.depreciationRate),
    purchaseDate: dateStr(m.purchaseDate), installationDate: dateStr(m.installationDate),
    warrantyExpiry: dateStr(m.warrantyExpiry), amcExpiry: dateStr(m.amcExpiry),
    hourlyRate: str(m.hourlyRate), setupHourlyRate: str(m.setupHourlyRate), carriesShopCost: m.carriesShopCost !== false, notes: str(m.notes),
    costs: (m.costs ?? []).map((c) => ({
      costHeadId: c.costHeadId, name: c.costHeadName, category: c.category, basis: c.basis,
      amount: str(c.amount), notes: str(c.notes),
    })),
  }
}

export function machinePayload(d: MachineFormData, withCosts: boolean) {
  const { costs, ...fields } = d
  if (!withCosts) {
    // Cost fields were never loaded for this role — leave them untouched on the server
    const {
      purchaseCost: _pc, installationCost: _ic, salvageValue: _sv, usefulLifeYears: _ul,
      depreciationRate: _dr, hourlyRate: _hr, setupHourlyRate: _sh, carriesShopCost: _cs, ...rest
    } = fields
    return rest
  }
  return {
    ...fields,
    costs: costs.map((c) => ({ costHeadId: c.costHeadId, amount: c.amount, notes: c.notes })),
  }
}

/** The API's validation errors as one line ("code: already exists, …"), else its message */
export function machineErrorMessage(error: any): string | undefined {
  const fieldErrors = error?.response?.data?.errors as { field: string; message: string }[] | undefined
  return fieldErrors?.length
    ? fieldErrors.map((e) => `${e.field}: ${e.message}`).join(', ')
    : error?.response?.data?.message ?? error?.message
}

/** Only the inputs of the machine hour rate — the preview query is keyed on these. */
const RATE_FIELDS = [
  'shiftCapacityHours', 'shiftsPerDay', 'workingDaysPerMonth', 'energyRatingKw',
  'purchaseCost', 'installationCost', 'salvageValue', 'usefulLifeYears', 'depreciationRate',
] as const

type Form = UseFormReturn<MachineFormData>

/**
 * The machine's field cards. part = 'all' (New machine: everything in one page), 'details' (the Details tab in
 * edit mode) or 'costs' (the Costs tab in edit mode: asset cost, cost heads, rate). Cost fields only with showCosts.
 */
export function MachineFields({ form, showCosts, part = 'all' }: { form: Form; showCosts: boolean; part?: 'all' | 'details' | 'costs' }) {
  const { register, control, formState: { errors } } = form
  // Inside the machine page's edit mode: inputs marked as editable (same as the other detail pages)
  const { scoped } = useEditMode()
  const cls = scoped ? EDITABLE : undefined
  const details = part !== 'costs'
  const costs = showCosts && part !== 'details'

  // The company's own machine types (Master → Machines → Machine types); a new one is added from the dropdown
  const { types: machineTypes } = useMachineTypes()
  const [addingType, setAddingType] = useState(false)
  const selectField = (name: 'machineType' | 'currentStatus', options: { value: string; label: string }[], placeholder: string, addNew?: () => void) => (
    <Controller name={name} control={control} render={({ field }) => (
      <Select value={field.value || ''} onValueChange={(v) => (v === ADD_NEW ? addNew?.() : field.onChange(v))}>
        <SelectTrigger className={cls}><SelectValue placeholder={placeholder} /></SelectTrigger>
        <SelectContent>
          {options.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
          {addNew && <SelectItem value={ADD_NEW} className="font-medium text-primary">+ Add new type…</SelectItem>}
        </SelectContent>
      </Select>
    )} />
  )

  const numInput = (name: keyof MachineFormData, placeholder?: string, step = 'any') => (
    <Input type="number" min={0} step={step} {...register(name)} placeholder={placeholder} className={cls} />
  )

  return (
    <>
      {/* ── Basic ─────────────────────────────────────────── */}
      {details && <Card>
        <CardHeader><CardTitle>Basic information</CardTitle></CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
          <FormField label="Code" required error={errors.code?.message}><Input {...register('code')} placeholder="VMC-001" className={cls} /></FormField>
          <FormField label="Name" required error={errors.name?.message}><Input {...register('name')} placeholder="Makino V56i" className={cls} /></FormField>
          <FormField label="Machine Type" required error={errors.machineType?.message}>{selectField('machineType', machineTypes.map(t => ({ value: t.code, label: t.name })), 'Select type...', () => setAddingType(true))}
            <AddMachineTypeDialog open={addingType} onOpenChange={setAddingType}
              onAdded={(t) => form.setValue('machineType', t.code, { shouldDirty: true, shouldValidate: true })} />
          </FormField>
          <FormField label="Controller Make">
            <SuggestInput value={form.watch('controllerMake')} onChange={(v) => form.setValue('controllerMake', v, { shouldDirty: true })} suggestions={CONTROLLER_MAKES}
              placeholder="Fanuc 0i-MF" className={`h-10 text-sm ${cls}`} />
          </FormField>
          <FormField label="Manufacturer"><Input {...register('manufacturer')} placeholder="Makino" className={cls} /></FormField>
          <FormField label="Model"><Input {...register('model')} placeholder="V56i" className={cls} /></FormField>
          <FormField label="Serial No."><Input {...register('serialNo')} className={cls} /></FormField>
          <FormField label="Year of Manufacture">{numInput('yearOfManufacture', '2022', '1')}</FormField>
          <FormField label="Location"><Input {...register('location')} placeholder="Bay A" className={cls} /></FormField>
          <FormField label="Status">{selectField('currentStatus', MACHINE_STATUSES.map(s => ({ value: s, label: enumLabel(s) })), 'Select...')}</FormField>
        </CardContent>
      </Card>}

      {/* ── Technical ─────────────────────────────────────── */}
      {details && <Card>
        <CardHeader>
          <CardTitle>Technical Specification</CardTitle>
          <CardDescription>All optional. Fill what applies to this machine type.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
          <FormField label="No. of Axes">{numInput('numberOfAxes', '3', '1')}</FormField>
          <FormField label="Spindle Max RPM">{numInput('spindleMaxRpm', '12000', '1')}</FormField>
          <FormField label="Spindle Power (kW)">{numInput('spindlePowerKw')}</FormField>
          <FormField label="Connected Load (kW)" hint="Total rated power; used for electricity cost">{numInput('energyRatingKw')}</FormField>
          <FormField label="Tool pockets (turret / magazine)" hint="Routing pockets go up to this, and a batch setup needing more pockets can't be put on this machine">{numInput('toolMagazineCapacity', '12', '1')}</FormField>
          <FormField label="X Travel (mm)">{numInput('xTravelMm')}</FormField>
          <FormField label="Y Travel (mm)">{numInput('yTravelMm')}</FormField>
          <FormField label="Z Travel (mm)">{numInput('zTravelMm')}</FormField>
          <FormField label="Table Size"><Input {...register('tableSize')} placeholder="1000 × 500 mm" className={cls} /></FormField>
          <FormField label="Max Job Weight (kg)">{numInput('maxJobWeightKg')}</FormField>
          <FormField label="Max Turning Dia (mm)" hint="Lathes / turning centers">{numInput('maxTurningDiaMm')}</FormField>
        </CardContent>
      </Card>}

      {/* ── Capacity ──────────────────────────────────────── */}
      {details && <Card>
        <CardHeader>
          <CardTitle>Working hours</CardTitle>
          <CardDescription>Used to convert monthly/yearly costs into a per-hour rate. Blank = 8 h × 1 shift × 26 days.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
          <FormField label="Hours per Shift">{numInput('shiftCapacityHours', '8')}</FormField>
          <FormField label="Shifts per Day">{numInput('shiftsPerDay', '1', '1')}</FormField>
          <FormField label="Working Days / Month">{numInput('workingDaysPerMonth', '26', '1')}</FormField>
        </CardContent>
      </Card>}

      {/* ── Asset (cost part on the Costs tab, dates on the Details tab) ── */}
      {(details || costs) && <Card>
        <CardHeader><CardTitle>{costs ? 'Asset & Depreciation' : 'Asset Dates'}</CardTitle></CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
          {costs && <>
            <FormField label="Purchase Cost (₹)">{numInput('purchaseCost')}</FormField>
            <FormField label="Installation Cost (₹)" hint="Foundation, transport, commissioning">{numInput('installationCost')}</FormField>
            <FormField label="Salvage Value (₹)">{numInput('salvageValue')}</FormField>
            <FormField label="Useful Life (years)" hint="Straight-line depreciation">{numInput('usefulLifeYears', '10', '1')}</FormField>
            <FormField label="Depreciation Rate (%/yr)" hint="Used only if useful life is blank">{numInput('depreciationRate')}</FormField>
          </>}
          {details && <>
            <FormField label="Purchase Date"><DateInput {...register('purchaseDate')} className={cls} /></FormField>
            <FormField label="Installation Date"><DateInput {...register('installationDate')} className={cls} /></FormField>
            <FormField label="Warranty Expiry"><DateInput {...register('warrantyExpiry')} className={cls} /></FormField>
            <FormField label="AMC Expiry"><DateInput {...register('amcExpiry')} className={cls} /></FormField>
          </>}
        </CardContent>
      </Card>}

      {/* ── Costs ─────────────────────────────────────────── */}
      {costs && <RunningCostsCard form={form} cls={cls} numInput={numInput} />}

      {details && <Card>
        <CardHeader><CardTitle>Notes</CardTitle></CardHeader>
        <CardContent><Textarea rows={3} {...register('notes')} className={cls} /></CardContent>
      </Card>}
    </>
  )
}

/** Cost heads of the machine + the live machine hour rate. Owns the cost lines' field array (mounted once). */
function RunningCostsCard({ form, cls, numInput }: {
  form: Form
  cls?: string
  numInput: (name: keyof MachineFormData, placeholder?: string, step?: string) => ReactElement
}) {
  const { register, control } = form
  const [headToAdd, setHeadToAdd] = useState('')
  const { fields, append, remove } = useFieldArray({ control, name: 'costs', keyName: 'key' })

  const { data: costHeadData, isLoading: costHeadsLoading } = useQuery({
    queryKey: ['cost-heads', 'active'],
    queryFn: () => masterApi.getCostHeads({ pageSize: 500, isActive: true }),
  })
  const costHeads: CostHead[] = costHeadData?.items ?? []

  const values = useWatch({ control })

  // Live rate preview: the API computes it; debounce so typing doesn't fire a request per keystroke
  // (serialised so the debounced value is compared by content, not object identity)
  const rateInput = useDebounce(JSON.stringify({
    ...Object.fromEntries(RATE_FIELDS.map((k) => [k, values[k] ?? ''])),
    carriesShopCost: values.carriesShopCost !== false,
    costs: (values.costs ?? []).map((c) => ({ costHeadId: c?.costHeadId ?? '', amount: c?.amount ?? '' })),
  }), 300)
  const { data: preview } = useQuery<MachineRatePreview>({
    queryKey: ['machine-rate-preview', rateInput],
    queryFn: () => masterApi.calculateMachineRate(JSON.parse(rateInput)),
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

  return (
    <Card>
      <CardHeader>
        <CardTitle>Running Costs</CardTitle>
        <CardDescription>Pick the cost heads that apply to this machine. Manage the list under Master Data → Machines → Shop costs.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="w-72">
            <SearchPicker value={headToAdd} onChange={setHeadToAdd} loading={costHeadsLoading} createEntity="costHead" addButtonSize="default"
              placeholder={availableHeads.length ? 'Select cost head...' : 'All cost heads added'} emptyText="No cost head matches" className={`h-9 ${cls ?? ''}`}
              options={availableHeads.map((h) => ({ value: h.id, label: h.name, sub: COST_BASIS_LABEL[h.basis] }))}
              // A head added here goes straight onto the machine
              onCreated={(h) => { addHead(h as unknown as CostHead); setHeadToAdd('') }} />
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
                          <Input type="number" min={0} step="any" className={`h-8 ${cls ?? ''}`} {...register(`costs.${i}.amount`)} />
                          <span className="whitespace-nowrap text-xs text-muted-foreground">{COST_BASIS_LABEL[f.basis as CostBasis]}</span>
                        </div>
                      </td>
                      <td className="px-3 py-2"><Input className={`h-8 ${cls ?? ''}`} {...register(`costs.${i}.notes`)} /></td>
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

        <div className="grid gap-4 rounded-md bg-muted/40 p-4 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <p className="text-xs text-muted-foreground">Running cost / hr</p>
            <p className="font-mono text-lg">{rate ? formatCurrency(rate.running) : '—'}</p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Depreciation / hr</p>
            <p className="font-mono text-lg">{rate ? formatCurrency(rate.depreciation) : '—'}</p>
            {!!rate?.shopOverhead && <p className="text-xs text-muted-foreground">+ shop overhead {formatCurrency(rate.shopOverhead)} / hr</p>}
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Machine hour rate (computed)</p>
            <p className="font-mono text-lg font-semibold">{rate ? formatCurrency(rate.total) : '—'}</p>
            <p className="text-xs text-muted-foreground">on {rate?.hoursPerMonth ?? '—'} hrs / month</p>
          </div>
          <FormField label="Fixed Hourly Rate (₹)" hint="Optional; overrides the computed rate for quoting (shop cost included or not, as you type it)">
            {numInput('hourlyRate', rate?.total.toFixed(2))}
          </FormField>
          <FormField label="Setup Rate (₹/h)" hint="Optional; this machine's rate for setup time. Blank = the machine type's setup rate, else the run rate">
            {numInput('setupHourlyRate', 'run rate')}
          </FormField>
        </div>

        {/* Shop cost (Finance → Shop costs) is earned through machine time: this machine carries its share or not */}
        <Controller name="carriesShopCost" control={control} render={({ field }) => (
          <label className="flex items-start gap-3 rounded-md border p-3">
            <Switch checked={field.value !== false} onCheckedChange={field.onChange} className="mt-0.5" />
            <span className="text-sm">
              <span className="font-medium">Carries shop cost</span>
              <span className="block text-xs text-muted-foreground">
                {field.value !== false
                  ? <>Its hour rate includes a share of Finance → Shop costs{rate?.shopOverhead ? <> — {formatCurrency(rate.shopOverhead)} / hr</> : null}. Quotes charge it through this machine&apos;s time.</>
                  : 'Off: no shop cost in its rate (compressor, welding set…) — the other machines carry it.'}
              </span>
            </span>
          </label>
        )} />
      </CardContent>
    </Card>
  )
}
