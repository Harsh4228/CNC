import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Circle, CircleDot, Drill, Hammer, Layers, Plus, Save, Scissors, Search, Tag, Wrench, X, type LucideIcon } from 'lucide-react'
import { FormSection } from '@/components/master/CatalogForm'
import { PhotoPanel, RecordPhotoPanel, usePendingPhotos } from '@/components/shared/PhotoPanel'
import { FormField } from '@/components/shared/FormField'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { toast } from '@/components/ui/use-toast'
import { usePermissions } from '@/hooks/usePermissions'
import { masterApi, toolroomApi } from '@/lib/api'
import { ToolingStockPanel } from '@/components/toolroom/ToolingStockPanel'
import { insertLabel, toolCostPerPiece } from '@/lib/toolCost'
import { cn, formatCurrency } from '@/lib/utils'
import type { CuttingInsert, Tool } from '@/types'

interface ToolTypeCard {
  label: string
  hint: string
  icon: LucideIcon
  /** false = lasts for years: never charged per piece on a quote */
  consumable: boolean
}

export const TOOL_TYPES: ToolTypeCard[] = [
  { label: 'Holder', hint: 'Tool holder for inserts', icon: CircleDot, consumable: false },
  { label: 'Endmill', hint: 'Side & end cutting', icon: Layers, consumable: true },
  { label: 'Drill', hint: 'Hole making', icon: Drill, consumable: true },
  { label: 'Tap', hint: 'Thread cutting', icon: Circle, consumable: true },
  { label: 'Reamer', hint: 'Finishing holes', icon: Hammer, consumable: true },
  { label: 'Boring bar', hint: 'Internal turning', icon: Scissors, consumable: false },
]
export const CUSTOM_TYPE_ICON = Wrench

/** Older tools were typed by hand ("DRILL"): they belong to the card of the same name. */
export const findToolType = (type?: string | null) => TOOL_TYPES.find((t) => t.label.toLowerCase() === type?.trim().toLowerCase())
/** A tool can be of several types: kept as "Endmill, Drill" in the one field */
export const splitToolTypes = (type?: string | null) =>
  [...new Set((type ?? '').split(',').map((t) => findToolType(t)?.label ?? t.trim()).filter(Boolean))]
export const toolTypeLabel = (type?: string | null) => splitToolTypes(type).join(', ')

const requiredPositive = z.coerce.number({ invalid_type_error: 'Required' }).positive('Required: enter more than 0')

/** A role that cannot see costs does not get the tool's cost, so it cannot be asked to fill it in when editing. */
const toolSchema = (costVisible: boolean) => z.object({
  code: z.string().trim().min(1, 'Required').max(50),
  // Only the code and the cost are needed; the rest can be filled in later
  name: z.string().trim().max(255).optional(),
  size: z.string().trim().max(50).optional(),
  make: z.string().trim().max(100).optional(),
  specification: z.string().trim().max(255).optional(),
  toolType: z.string().trim().max(100).optional(),
  costPerUnit: requiredPositive.optional(),
  totalLife: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v),
    z.coerce.number().positive('Enter more than 0').nullable()).optional(),
  /** New tool: how many are on the shelf now (booked as opening stock) */
  openingQty: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v),
    z.coerce.number().int('Whole number').min(0).nullable()).optional(),
  isConsumable: z.boolean(),
  insertPockets: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v),
    z.coerce.number().int('Whole number').min(1, 'At least 1').max(99).nullable()).optional(),
  /** Inserts this tool takes */
  insertIds: z.array(z.string()).optional(),
  isActive: z.boolean(),
}).superRefine((d, ctx) => {
  if (costVisible && d.costPerUnit === undefined) ctx.addIssue({ code: 'custom', path: ['costPerUnit'], message: 'Required' })
})
type ToolFormData = z.infer<ReturnType<typeof toolSchema>>

const positiveOrUndefined = (v: unknown) => (Number(v) > 0 ? Number(v) : undefined)

export function ToolForm({ editing, typesInUse, typeUsers = {} }: { editing: Tool | null; typesInUse: string[]; typeUsers?: Record<string, { id: string; code: string }[]> }) {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { can, canEdit } = usePermissions()
  const editable = canEdit('master/tools')
  // Creating always asks for the cost; editing shows it only to roles that are sent it
  const costVisible = !editing || can('costing.view')
  const [adding, setAdding] = useState(false)
  const [newType, setNewType] = useState('')
  const [extraTypes, setExtraTypes] = useState<string[]>([])
  // Own types removed here (gone from the list once this tool is saved without them)
  const [removedTypes, setRemovedTypes] = useState<string[]>([])

  const { register, handleSubmit, watch, setValue, formState: { errors } } = useForm<ToolFormData>({
    resolver: zodResolver(toolSchema(costVisible)),
    defaultValues: editing ? {
      code: editing.code,
      name: editing.name,
      size: editing.size ?? '',
      make: editing.make ?? '',
      specification: editing.specification ?? '',
      toolType: toolTypeLabel(editing.toolType),
      costPerUnit: positiveOrUndefined(editing.costPerUnit),
      totalLife: positiveOrUndefined(editing.totalLife),
      isConsumable: editing.isConsumable ?? true,
      insertPockets: editing.insertPockets ?? null,
      insertIds: editing.insertIds ?? [],
      isActive: editing.isActive,
    } : { isConsumable: true, isActive: true, insertIds: [] },
  })
  const v = watch()
  const perPiece = v.isConsumable ? toolCostPerPiece(v.costPerUnit, v.totalLife) : null

  const refresh = () => qc.invalidateQueries({ queryKey: ['tools'] })

  const pending = usePendingPhotos()
  const mutation = useMutation({
    mutationFn: (d: ToolFormData): Promise<Tool> => {
      const { openingQty, ...rest } = d
      const body = { ...rest, lifeUnit: 'PIECES' as const }
      if (editing) return masterApi.updateTool(editing.id, body)
      return masterApi.createTool(body).then(async (t: Tool) => {
        // Stock already on the shelf goes in as the opening stock
        if (openingQty && openingQty > 0) {
          await toolroomApi.receiveTooling('tool', t.id, { qty: openingQty, notes: 'Opening stock', unitPrice: rest.costPerUnit ?? null })
            .catch(() => toast({ title: 'Opening stock not saved', description: 'Add it under Stock on the tool page.', variant: 'destructive' }))
        }
        return t
      })
    },
    onSuccess: async (saved) => {
      // Photos chosen before saving go up now that the tool exists
      const failed = !editing && pending.count ? await pending.uploadTo('tool', saved.id) : 0
      refresh()
      toast(failed
        ? { title: 'Tool created', description: `${failed} photo${failed === 1 ? '' : 's'} could not be uploaded — add again on this page.`, variant: 'destructive' }
        : { title: editing ? 'Tool saved' : 'Tool created' })
      // Saved: back to the list (photos and opening stock were already saved with it)
      navigate('/master/tools')
    },
    onError: (error: { response?: { data?: { message?: string } } }) =>
      toast({ title: 'Tool not saved', description: error?.response?.data?.message, variant: 'destructive' }),
  })

  const selected = splitToolTypes(v.toolType)
  const setTypes = (list: string[]) => {
    setValue('toolType', list.join(', '), { shouldDirty: true, shouldValidate: true })
    // Wears out when any built-in type picked wears out (holder + endmill = charged); own types keep the tick box
    const builtIns = list.map(findToolType).filter(Boolean)
    if (builtIns.length) setValue('isConsumable', builtIns.some((t) => t!.consumable), { shouldDirty: true })
  }
  /** Tick / untick one type — several can be ticked */
  const toggleType = (label: string) =>
    setTypes(selected.includes(label) ? selected.filter((t) => t !== label) : [...selected, label])

  const addType = () => {
    const label = toolTypeLabel(newType.replace(/,/g, ' '))
    if (!label) return
    if (!findToolType(label)) setExtraTypes((x) => (x.includes(label) ? x : [...x, label]))
    setRemovedTypes((x) => x.filter((t) => t !== label))
    if (!selected.includes(label)) setTypes([...selected, label])
    setNewType('')
    setAdding(false)
  }

  const customTypes = [...new Set([...typesInUse.flatMap(splitToolTypes), ...extraTypes, ...selected])]
    .filter((t) => !findToolType(t) && !removedTypes.includes(t))
    .sort()
  /** Other tools using an own type: while any does, it cannot be removed */
  const usedElsewhere = (label: string) => (typeUsers[label] ?? []).filter((u) => u.id !== editing?.id)
  const removeType = (label: string) => {
    if (usedElsewhere(label).length) return
    if (selected.includes(label)) setTypes(selected.filter((t) => t !== label))
    setExtraTypes((x) => x.filter((t) => t !== label))
    setRemovedTypes((x) => [...x, label])
    toast({ title: `Type "${label}" removed`, description: editing && (typeUsers[label] ?? []).some((u) => u.id === editing.id) ? 'Save this tool to finish.' : undefined })
  }
  const isCustom = selected.length > 0 && selected.every((t) => !findToolType(t))

  return (
    <form onSubmit={handleSubmit((d) => mutation.mutate(d))} className="space-y-4" noValidate>
      {/* Fields beside the photos (photos on top on a phone) */}
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <fieldset disabled={!editable} className="min-w-0 space-y-4">
        <FormSection icon={Wrench} title="Identity" description="A short code, plus a name people can read.">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <FormField label="Tool code" required hint="Short ID, e.g. Acpl-0026" error={errors.code?.message}>
              <Input {...register('code')} className="font-mono" autoFocus={!editing} />
            </FormField>
            <FormField label="Tool name" hint="e.g. Turning Tool. Blank = the code" error={errors.name?.message}>
              <Input {...register('name')} />
            </FormField>
            <FormField label="Size" hint="As written: 2525, 3232, Ø10" error={errors.size?.message}>
              <Input {...register('size')} className="font-mono" />
            </FormField>
            <FormField label="Make / Brand" hint="e.g. Sandvik, Kennametal" error={errors.make?.message}>
              <Input {...register('make')} />
            </FormField>
            <FormField label="Description" hint="e.g. TNMG 25×25 shank" error={errors.specification?.message}>
              <Input {...register('specification')} />
            </FormField>
            {costVisible && (
              <FormField
                label="Cost (₹ per tool)"
                required
                hint={v.isConsumable ? 'What one tool costs.' : 'What one costs. Holders are not charged per piece on quotes.'}
                error={errors.costPerUnit?.message}
              >
                <Input {...register('costPerUnit')} type="number" min="0" step="0.01" />
              </FormField>
            )}
            <FormField
              label="Life (pieces)"
              hint={[
                'How many parts one tool makes before it is changed. Blank = not tracked.',
                perPiece !== null && costVisible ? `That is ${formatCurrency(perPiece)} per piece.` : '',
                editing?.currentLifeRemaining != null ? `${Number(editing.currentLifeRemaining)} left on the current one.` : '',
              ].filter(Boolean).join(' ')}
              error={errors.totalLife?.message}
            >
              <Input {...register('totalLife')} type="number" min="1" step="1" />
            </FormField>
            <FormField
              label="Insert pockets"
              hint="How many inserts the tool holds at once (face mill = 6). Leave empty for a solid tool or one insert. A routing line with an insert is costed for this many."
              error={errors.insertPockets?.message}
            >
              <Input {...register('insertPockets')} type="number" min="1" max="99" step="1" placeholder="1" />
            </FormField>
            {!editing && (
              <FormField label="Opening stock (pcs)" hint="How many are on the shelf now. Blank = none; receive more later on this page." error={errors.openingQty?.message}>
                <Input {...register('openingQty')} type="number" min="0" step="1" placeholder="0" />
              </FormField>
            )}
          </div>
        </FormSection>

        <FormSection icon={CircleDot} title="Inserts it takes" description="Tick the inserts this tool takes. In a setup, picking this tool offers these inserts first (in green).">
          <ToolInserts value={v.insertIds ?? []} disabled={!editable} onChange={(ids) => setValue('insertIds', ids, { shouldDirty: true })} />
        </FormSection>

        <FormSection icon={Layers} title="Type" description="Optional — tick one or more types (a tool can be several).">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {TOOL_TYPES.map((t) => (
              <TypeCard key={t.label} icon={t.icon} label={t.label} hint={t.hint} selected={selected.includes(t.label)} onClick={() => toggleType(t.label)} />
            ))}
            {customTypes.map((label) => {
              const users = usedElsewhere(label)
              return (
                <div key={label} className="relative">
                  <TypeCard
                    icon={Tag}
                    label={label}
                    hint={users.length ? `Your own type · used by ${users.length} tool${users.length === 1 ? '' : 's'}` : 'Your own type · not used'}
                    selected={selected.includes(label)}
                    onClick={() => toggleType(label)}
                  />
                  {editable && (
                    <button type="button" aria-label={`Remove type ${label}`} disabled={users.length > 0}
                      title={users.length ? `In use by ${users.map((u) => u.code).slice(0, 5).join(', ')}${users.length > 5 ? '…' : ''} — change those tools first` : 'Remove this type'}
                      onClick={() => removeType(label)}
                      className="absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:bg-destructive/10 hover:text-destructive disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-muted-foreground">
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              )
            })}
            {editable && !adding && (
              <button
                type="button"
                onClick={() => setAdding(true)}
                className="flex cursor-pointer items-center gap-3 rounded-lg border border-dashed p-3 text-left transition-colors hover:bg-muted/60"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-muted"><Plus className="h-4 w-4" /></span>
                <span><span className="block text-sm font-medium">Add type</span><span className="block text-xs text-muted-foreground">Create your own</span></span>
              </button>
            )}
          </div>
          {adding && (
            <div className="mt-3 flex flex-col gap-2 sm:flex-row">
              <Input
                autoFocus
                value={newType}
                onChange={(e) => setNewType(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addType() } }}
                maxLength={100}
                placeholder="Type name, e.g. Grooving tool"
                aria-label="New type name"
              />
              <Button type="button" onClick={addType}>Add</Button>
              <Button type="button" variant="outline" onClick={() => { setAdding(false); setNewType('') }}>Cancel</Button>
            </div>
          )}
          {errors.toolType?.message && <p className="mt-2 text-xs text-destructive">{errors.toolType.message}</p>}
          {isCustom && (
            <label className="mt-3 flex cursor-pointer items-center gap-2 text-sm">
              <Checkbox checked={v.isConsumable} onCheckedChange={(c) => setValue('isConsumable', !!c, { shouldDirty: true })} />
              Wears out: charge it per piece on quotes
            </label>
          )}
        </FormSection>
      </fieldset>
      <div className="order-first space-y-4 lg:order-last lg:sticky lg:top-20">
        {/* What is on the shelf: receive, count, min / max and history right here */}
        {editing && <ToolingStockPanel kind="tool" id={editing.id} />}
        {editing
          ? <RecordPhotoPanel entity="tool" id={editing.id} canEdit={editable} onChanged={refresh} />
          // New tool: photos are chosen now and uploaded right after Save
          : <PhotoPanel title="Photos" canEdit={editable} {...pending.panelProps} />}
      </div>
      </div>

      {editable && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          {editing ? (
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <Switch checked={v.isActive} onCheckedChange={(c) => setValue('isActive', c, { shouldDirty: true })} />
              Active
            </label>
          ) : <span />}
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={() => navigate('/master/tools')}>Cancel</Button>
            <Button type="submit" disabled={mutation.isPending}><Save className="mr-2 h-4 w-4" />{mutation.isPending ? 'Saving…' : 'Save'}</Button>
          </div>
        </div>
      )}
    </form>
  )
}

function TypeCard({ icon: Icon, label, hint, selected, onClick }: { icon: LucideIcon; label: string; hint: string; selected: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={selected}
      onClick={onClick}
      className={cn(
        'flex min-w-0 cursor-pointer items-center gap-3 rounded-lg border p-3 text-left transition-colors hover:bg-muted/60 disabled:cursor-default',
        selected && 'border-primary bg-primary/5 ring-1 ring-primary',
      )}
    >
      <Checkbox checked={selected} tabIndex={-1} aria-hidden className="pointer-events-none shrink-0" />
      <span className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-muted', selected && 'bg-primary/10 text-primary')}><Icon className="h-4 w-4" /></span>
      <span className="min-w-0">
        <span className="block truncate text-sm font-medium">{label}</span>
        <span className="block truncate text-xs text-muted-foreground">{hint}</span>
      </span>
    </button>
  )
}

/** Tick the inserts the tool takes: search by name, size, company or code; the ticked ones stay on top */
function ToolInserts({ value, onChange, disabled }: { value: string[]; onChange: (ids: string[]) => void; disabled: boolean }) {
  const [q, setQ] = useState('')
  const { data, isLoading } = useQuery({ queryKey: ['cutting-inserts', 'catalog'], queryFn: () => masterApi.getCuttingInserts({ page: 1, limit: 500 }) })
  const inserts = ((data?.items ?? []) as CuttingInsert[]).filter((i) => i.isActive !== false || value.includes(i.id))
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const match = (i: CuttingInsert) => words.every((w) => `${i.name} ${i.size ?? ''} ${i.material ?? ''} ${i.make ?? ''} ${i.code}`.toLowerCase().includes(w))
  const shown = inserts
    .filter((i) => (words.length ? match(i) : true))
    .sort((a, b) => Number(value.includes(b.id)) - Number(value.includes(a.id)) || insertLabel(a).localeCompare(insertLabel(b)))
    .slice(0, 80)
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id])
  if (isLoading) return <p className="text-sm text-muted-foreground">Loading inserts…</p>
  if (!inserts.length) return <p className="text-sm text-muted-foreground">No inserts yet — add them under Master → Cutting Inserts.</p>
  return (
    <div className="space-y-2">
      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search inserts — name, size, company, code…" className="h-9 pl-8" aria-label="Search inserts" />
      </div>
      <p className="text-xs text-muted-foreground">{value.length ? `${value.length} insert${value.length === 1 ? '' : 's'} ticked` : 'None ticked yet'}{words.length ? ` · ${shown.length} match${shown.length === 1 ? '' : 'es'}` : ''}</p>
      <div className="grid max-h-64 grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2">
        {!shown.length && <p className="col-span-full py-4 text-center text-sm text-muted-foreground">No insert matches “{q}”.</p>}
        {shown.map((i) => {
          const on = value.includes(i.id)
          return (
            <label key={i.id} className={cn('flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-1.5 text-sm', on ? 'border-primary bg-primary/5' : 'hover:bg-muted/60')}>
              <Checkbox checked={on} disabled={disabled} onCheckedChange={() => toggle(i.id)} />
              <span className="min-w-0"><span className="font-medium">{insertLabel(i)}</span>
                <span className="block truncate text-xs text-muted-foreground">{[i.material, i.make, i.code].filter(Boolean).join(' · ')}</span></span>
            </label>
          )
        })}
      </div>
    </div>
  )
}
