// "Add new …" from any picker: a small popup with only the required fields; Enter saves, the new record is chosen in
// the picker the person came from, and every list of that kind refreshes. See docs/quick-create.md.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ExternalLink, Loader2, Plus } from 'lucide-react'
import { Modal } from '@/components/shared/Modal'
import { FormField } from '@/components/shared/FormField'
import { CustomerCombobox } from '@/components/shared/CustomerCombobox'
import { PasswordInput } from '@/components/auth/PasswordInput'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { usePermissions } from '@/hooks/usePermissions'
import { QUICK_ENTITIES, nextCode, type QuickEntity, type QuickEntityKey, type QuickOption, type QuickRecord } from './entities'

type Open = (key: QuickEntityKey, typedName?: string) => Promise<QuickRecord | null>
const Ctx = createContext<Open | null>(null)

interface Request { id: number; key: QuickEntityKey; typedName: string; resolve: (r: QuickRecord | null) => void }

/** Mounted once around the signed-in app; pickers reach it through useQuickCreate(). Popups stack (an item's customer). */
export function QuickCreateProvider({ children }: { children: React.ReactNode }) {
  const [stack, setStack] = useState<Request[]>([])
  const seq = useRef(0)
  const open = useCallback<Open>((key, typedName = '') => new Promise((resolve) => {
    setStack((s) => [...s, { id: ++seq.current, key, typedName, resolve }])
  }), [])
  const close = (req: Request, record: QuickRecord | null) => {
    req.resolve(record)
    setStack((s) => s.filter((r) => r.id !== req.id))
  }
  return (
    <Ctx.Provider value={open}>
      {children}
      {stack.map((req) => <QuickCreateDialog key={req.id} entity={QUICK_ENTITIES[req.key]} typedName={req.typedName} onDone={(r) => close(req, r)} />)}
    </Ctx.Provider>
  )
}

/**
 * For a picker of one kind of record: may this person add one here, and the function that opens the popup.
 * `create()` resolves with the new record, or null when the person cancels.
 */
export function useQuickCreate(key?: QuickEntityKey | null) {
  const open = useContext(Ctx)
  const { can } = usePermissions()
  const entity = key ? QUICK_ENTITIES[key] : undefined
  const canCreate = !!open && !!entity && can(entity.permission)
  return useMemo(() => ({
    canCreate,
    label: entity?.label ?? '',
    create: (typedName?: string) => (canCreate && key ? open!(key, typedName) : Promise.resolve(null)),
  }), [canCreate, entity, open, key])
}

const errorOf = (e: unknown) => {
  const data = (e as { response?: { data?: { message?: string; errors?: { field?: string; message: string }[] } } })?.response?.data
  const fields: Record<string, string> = {}
  for (const f of data?.errors ?? []) if (f.field) fields[f.field.split('.')[0]] ??= f.message
  return { message: data?.message ?? (e as Error)?.message ?? 'Could not save', fields }
}

function QuickCreateDialog({ entity, typedName, onDone }: { entity: QuickEntity; typedName: string; onDone: (r: QuickRecord | null) => void }) {
  const qc = useQueryClient()
  const [values, setValues] = useState<Record<string, string>>(() => ({ ...entity.defaults, [entity.nameField]: typedName }))
  const [options, setOptions] = useState<Record<string, QuickOption[]>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)
  const set = (name: string, v: string) => { setValues((s) => ({ ...s, [name]: v })); setErrors((e) => ({ ...e, [name]: '' })) }

  // Options that come from the server (roles) and a suggested next code
  useEffect(() => {
    let live = true
    for (const f of entity.fields) {
      if (f.loadOptions) f.loadOptions().then((o) => live && setOptions((s) => ({ ...s, [f.name]: o }))).catch(() => { /* field shows empty */ })
    }
    const sc = entity.suggestCode
    if (sc) sc.list().then((rows) => live && setValues((s) => (s[sc.field] ? s : { ...s, [sc.field]: nextCode(sc.prefix, rows.map((r) => r.code)) }))).catch(() => { /* typed by hand */ })
    return () => { live = false }
  }, [entity])

  const visible = entity.fields.filter((f) => !f.showIf || f.showIf(values))

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault()
    e?.stopPropagation()
    if (saving) return
    const missing: Record<string, string> = {}
    for (const f of visible) if (f.required && !String(values[f.name] ?? '').trim()) missing[f.name] = 'Required'
    setErrors(missing)
    if (Object.keys(missing).length) return
    const shown = Object.fromEntries(visible.map((f) => [f.name, typeof values[f.name] === 'string' ? values[f.name].trim() : values[f.name]]))
    const body = entity.toBody ? entity.toBody(shown) : shown
    setSaving(true)
    setFormError('')
    try {
      const record = await entity.create(Object.fromEntries(Object.entries(body).filter(([, v]) => v !== '' && v !== undefined)))
      void qc.invalidateQueries({ predicate: (q) => q.queryKey.some((k) => typeof k === 'string' && entity.queryStems.some((s) => k.toLowerCase().includes(s))) })
      const login = (record as { login?: { username?: string } })?.login?.username
      toast({ title: `${entity.label[0].toUpperCase()}${entity.label.slice(1)} added`, description: login ? `${entity.display(record)} — sign-in: ${login}` : entity.display(record) })
      onDone(record)
    } catch (err) {
      const { message, fields } = errorOf(err)
      setErrors(fields)
      setFormError(message)
    } finally { setSaving(false) }
  }

  return (
    <Modal
      open
      onOpenChange={(o) => { if (!o && !saving) onDone(null) }}
      title={`Add new ${entity.label}`}
      description="Only what is needed now — add the rest later from its page. Enter saves."
      size="sm"
      footer={<>
        <Button type="button" variant="ghost" className="mr-auto" asChild>
          <a href={entity.fullFormPath} target="_blank" rel="noopener"><ExternalLink className="mr-2 h-4 w-4" />Full form</a>
        </Button>
        <Button type="button" variant="outline" onClick={() => onDone(null)} disabled={saving}>Cancel</Button>
        <Button type="submit" form={`quick-${entity.key}`} disabled={saving}>
          {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plus className="mr-2 h-4 w-4" />}Add {entity.label}
        </Button>
      </>}
    >
      <form id={`quick-${entity.key}`} onSubmit={submit} className="space-y-3" noValidate>
        {visible.map((f, i) => (
          <FormField key={f.name} label={f.label} required={f.required} hint={f.hint} error={errors[f.name] || undefined}>
            {f.type === 'select' ? (
              <Select value={values[f.name] ?? ''} onValueChange={(v) => set(f.name, v)}>
                <SelectTrigger><SelectValue placeholder="Choose…" /></SelectTrigger>
                <SelectContent>
                  {(f.options ?? options[f.name] ?? []).map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
                </SelectContent>
              </Select>
            ) : f.type === 'customer' ? (
              <CustomerCombobox value={values[f.name] ?? ''} onChange={(v) => set(f.name, v)} addNew />
            ) : f.type === 'secret' ? (
              <PasswordInput value={values[f.name] ?? ''} onChange={(e) => set(f.name, e.target.value)} inputMode={f.inputMode}
                autoComplete="new-password" placeholder={f.placeholder} />
            ) : (
              <Input
                autoFocus={i === 0}
                type={f.type === 'time' ? 'time' : 'text'}
                inputMode={f.type === 'number' ? (f.inputMode ?? 'decimal') : f.inputMode}
                value={values[f.name] ?? ''}
                placeholder={f.placeholder}
                onChange={(e) => set(f.name, e.target.value)}
              />
            )}
          </FormField>
        ))}
        {formError && <p role="alert" className="text-sm text-destructive">{formError}</p>}
        {/* Enter in any field saves (the footer button is outside the form element in the dialog layout) */}
        <button type="submit" hidden aria-hidden tabIndex={-1} />
      </form>
    </Modal>
  )
}
