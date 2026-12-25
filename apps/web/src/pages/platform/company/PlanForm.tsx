import { useEffect, useRef, useState } from 'react'
import { Check, Lock } from 'lucide-react'
import { type FeatureDef, type ModuleDef, type TenantDetail } from '@/lib/platformApi'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { dateInputValue } from '@/lib/dates'
import { DateInput } from '@/components/ui/date-input'

// ── Plan form (approve and edit share it) ───────────────────────────────────

export interface PlanState {
  plan: string
  modules: Set<string>
  /** Features switched off inside the modules */
  disabled: Set<string>
  maxUsers: string
  maxMachines: string
  storageLimitGb: string
  /** yyyy-mm-dd, '' = no end */
  endsOn: string
  /** Approve only: trial length */
  trialDays: string
  notes: string
}

const toInput = (iso: string | null) => (iso ? dateInputValue(iso) : '')
export const limitOf = (v: string) => (v.trim() === '' ? null : Math.max(1, Math.floor(Number(v))))

const PLAN_STORAGE_DEFAULTS: Record<string, number> = {
  STARTER: 10, Starter: 10,
  PROFESSIONAL: 50, Professional: 50,
  ENTERPRISE: 200, Enterprise: 200,
  TRIAL: 5, Trial: 5,
  PILOT: 20, Pilot: 20,
}

export function PlanForm({ value, onChange, modules, features, approving }: {
  value: PlanState
  onChange: (v: PlanState) => void
  modules: ModuleDef[]
  features: FeatureDef[]
  approving: boolean
}) {
  const prevPlan = useRef(value.plan)
  const [storageAutoFilled, setStorageAutoFilled] = useState(false)

  useEffect(() => {
    if (value.plan === prevPlan.current) return
    prevPlan.current = value.plan
    const defaultGb = PLAN_STORAGE_DEFAULTS[value.plan.trim()]
    if (defaultGb !== undefined && value.storageLimitGb.trim() === '') {
      onChange({ ...value, storageLimitGb: String(defaultGb) })
      setStorageAutoFilled(true)
    } else {
      setStorageAutoFilled(false)
    }
  }, [value.plan]) // eslint-disable-line react-hooks/exhaustive-deps

  const toggleFeature = (key: string) => {
    const next = new Set(value.disabled)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    set({ disabled: next })
  }
  const set = (patch: Partial<PlanState>) => onChange({ ...value, ...patch })
  const toggle = (key: string, on: boolean) => {
    const next = new Set(value.modules)
    if (on) next.add(key)
    else next.delete(key)
    set({ modules: next })
  }
  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="space-y-1.5">
          <Label htmlFor="plan">Plan name</Label>
          <Input id="plan" value={value.plan} onChange={(e) => set({ plan: e.target.value })} placeholder="TRIAL, STANDARD…" />
        </div>
        {approving ? (
          <div className="space-y-1.5">
            <Label htmlFor="trial">Trial / period (days)</Label>
            <Input id="trial" inputMode="numeric" value={value.trialDays} onChange={(e) => set({ trialDays: e.target.value.replace(/\D/g, '') })} placeholder="Empty = no end" />
          </div>
        ) : (
          <div className="space-y-1.5">
            <Label htmlFor="ends">Access until</Label>
            <DateInput id="ends" value={value.endsOn} onChange={(e) => set({ endsOn: e.target.value })} />
            <p className="text-xs text-muted-foreground">Empty = no end. After it, the workspace is read-only.</p>
          </div>
        )}
        <div className="space-y-1.5">
          <Label htmlFor="mu">Max active users</Label>
          <Input id="mu" inputMode="numeric" value={value.maxUsers} onChange={(e) => set({ maxUsers: e.target.value.replace(/\D/g, '') })} placeholder="Unlimited" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="mm">Max machines</Label>
          <Input id="mm" inputMode="numeric" value={value.maxMachines} onChange={(e) => set({ maxMachines: e.target.value.replace(/\D/g, '') })} placeholder="Unlimited" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="sg">Storage limit (GB)</Label>
          <Input
            id="sg"
            inputMode="numeric"
            value={value.storageLimitGb}
            onChange={(e) => { set({ storageLimitGb: e.target.value.replace(/\D/g, '') }); setStorageAutoFilled(false) }}
            placeholder="Unlimited"
          />
          {storageAutoFilled && (
            <p className="text-xs text-muted-foreground">Auto-filled from plan name</p>
          )}
        </div>
      </div>

      <div>
        <p className="text-sm font-medium">Modules &amp; features</p>
        <p className="mb-2 text-xs text-muted-foreground">
          Switch a module on, then click its features to leave some out. A feature that is off disappears from the menu and cannot be changed; its existing records stay visible where other screens use them.
        </p>
        <div className="divide-y rounded-lg border">
          {modules.map((m) => {
            const on = m.core || value.modules.has(m.key)
            const own = features.filter((f) => f.module === m.key)
            const offCount = own.filter((f) => value.disabled.has(f.key)).length
            return (
              <div key={m.key} className="p-3">
                <label className="flex cursor-pointer items-start gap-3 has-[:disabled]:cursor-default">
                  <Switch checked={on} disabled={m.core} onCheckedChange={(v) => toggle(m.key, v)} aria-label={m.label} className="mt-0.5" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium">
                      {m.label}
                      {m.core && <span className="ml-1.5 text-xs font-normal text-muted-foreground">always on</span>}
                      {on && own.length > 0 && (
                        <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                          · {own.length - offCount} of {own.length} features
                        </span>
                      )}
                    </span>
                    <span className="block text-xs text-muted-foreground">{m.description}</span>
                  </span>
                </label>
                {on && own.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5 pl-12" role="group" aria-label={`${m.label} features`}>
                    {own.map((f) => {
                      const enabled = f.required || !value.disabled.has(f.key)
                      return (
                        <button
                          key={f.key}
                          type="button"
                          aria-pressed={enabled}
                          disabled={f.required}
                          title={f.required ? 'Needed by other modules — always on' : enabled ? 'Click to leave this feature out' : 'Click to include this feature'}
                          onClick={() => toggleFeature(f.key)}
                          className={cn(
                            'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs transition-colors',
                            enabled ? 'border-primary/40 bg-primary/10 text-primary' : 'border-dashed text-muted-foreground line-through',
                            f.required ? 'cursor-default opacity-80' : 'hover:border-primary',
                          )}
                        >
                          {f.required ? <Lock className="h-3 w-3" /> : enabled ? <Check className="h-3 w-3" /> : null}
                          {f.label}
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="notes">Internal notes</Label>
        <Textarea id="notes" rows={2} value={value.notes} onChange={(e) => set({ notes: e.target.value })} placeholder="Only super admins see this" />
      </div>
    </div>
  )
}

export const stateFrom = (t: TenantDetail): PlanState => ({
  plan: t.plan,
  modules: new Set(t.modules),
  disabled: new Set(t.disabledFeatures ?? []),
  maxUsers: t.maxUsers?.toString() ?? '',
  maxMachines: t.maxMachines?.toString() ?? '',
  storageLimitGb: t.storageLimitGb?.toString() ?? '',
  endsOn: toInput(t.accessEndsAt),
  trialDays: '15',
  notes: t.notes ?? '',
})
