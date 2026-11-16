import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Check, Copy, KeyRound, Loader2, Lock, Pencil } from 'lucide-react'
import { platformApi, errorMessage, type FeatureDef, type ModuleDef, type TenantDetail } from '@/lib/platformApi'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Skeleton } from '@/components/ui/skeleton'
import { toast } from '@/components/ui/use-toast'
import { cn } from '@/lib/utils'
import { StatusBadge, fmtDate, periodText, ACTION_LABELS } from './shared'

// ── Plan form (approve and edit share it) ───────────────────────────────────

interface PlanState {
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

const toInput = (iso: string | null) => (iso ? new Date(iso).toISOString().slice(0, 10) : '')
const limitOf = (v: string) => (v.trim() === '' ? null : Math.max(1, Math.floor(Number(v))))

const PLAN_STORAGE_DEFAULTS: Record<string, number> = {
  STARTER: 10, Starter: 10,
  PROFESSIONAL: 50, Professional: 50,
  ENTERPRISE: 200, Enterprise: 200,
  TRIAL: 5, Trial: 5,
  PILOT: 20, Pilot: 20,
}

function PlanForm({ value, onChange, modules, features, approving }: {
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
            <Input id="ends" type="date" value={value.endsOn} onChange={(e) => set({ endsOn: e.target.value })} />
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

const stateFrom = (t: TenantDetail): PlanState => ({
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

// ── Page ─────────────────────────────────────────────────────────────────────

type Pending = 'reject' | 'suspend' | 'delete' | null

interface DetailsForm {
  name: string; contactName: string; contactEmail: string; contactPhone: string
  gstNumber: string; address: string; city: string; state: string
}

export default function CompanyDetail() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const detail = useQuery({
    queryKey: ['platform', 'tenant', id],
    queryFn: () => platformApi.tenant(id),
    refetchInterval: (q) => (q.state.data?.status === 'PROVISIONING' ? 3000 : false),
  })
  const modules = useQuery({ queryKey: ['platform', 'modules'], queryFn: platformApi.modules, staleTime: Infinity })
  const features = useQuery({ queryKey: ['platform', 'features'], queryFn: platformApi.features, staleTime: Infinity })
  const t = detail.data
  const live = t?.status === 'ACTIVE' || t?.status === 'SUSPENDED'
  const admins = useQuery({ queryKey: ['platform', 'tenant', id, 'admins'], queryFn: () => platformApi.companyAdmins(id), enabled: !!live })

  const [plan, setPlan] = useState<PlanState | null>(null)
  useEffect(() => { if (t) setPlan(stateFrom(t)) }, [t])
  const dirty = useMemo(() => {
    if (!t || !plan) return false
    const base = stateFrom(t)
    return base.plan !== plan.plan || base.maxUsers !== plan.maxUsers || base.maxMachines !== plan.maxMachines || base.storageLimitGb !== plan.storageLimitGb
      || base.endsOn !== plan.endsOn || base.notes !== plan.notes
      || [...base.modules].sort().join() !== [...plan.modules].sort().join()
      || [...base.disabled].sort().join() !== [...plan.disabled].sort().join()
  }, [t, plan])

  const [dialog, setDialog] = useState<Pending>(null)
  const [reason, setReason] = useState('')
  const [tempPassword, setTempPassword] = useState<{ login: string; name: string; password: string } | null>(null)
  /** Which admin the one-time password is for — asked before anything is generated */
  const [otpFor, setOtpFor] = useState<{ id: string; login: string; name: string } | null>(null)
  const [details, setDetails] = useState<DetailsForm | null>(null)

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['platform'] })
  }
  const onError = (err: unknown) => toast({ title: 'Not done', description: errorMessage(err), variant: 'destructive' })

  const planPayload = () => ({
    plan: plan!.plan.trim() || 'TRIAL',
    modules: [...plan!.modules],
    disabledFeatures: [...plan!.disabled],
    maxUsers: limitOf(plan!.maxUsers),
    maxMachines: limitOf(plan!.maxMachines),
    storageLimitGb: limitOf(plan!.storageLimitGb),
  })

  const approve = useMutation({
    mutationFn: () => platformApi.approve(id, { ...planPayload(), trialDays: plan!.trialDays ? Number(plan!.trialDays) : null }),
    onSuccess: () => { toast({ title: 'Approved', description: 'Setting up the workspace — this takes up to a minute.' }); refresh() },
    onError,
  })
  const save = useMutation({
    mutationFn: () => platformApi.update(id, {
      ...planPayload(),
      accessEndsAt: plan!.endsOn ? new Date(`${plan!.endsOn}T23:59:59`).toISOString() : null,
      notes: plan!.notes.trim() || null,
    }),
    onSuccess: () => { toast({ title: 'Saved', description: 'The company sees the change within a few seconds.' }); refresh() },
    onError,
  })
  const statusAction = useMutation({
    mutationFn: async (kind: 'reject' | 'suspend' | 'reactivate' | 'delete') => {
      if (kind === 'reject') return platformApi.reject(id, reason.trim())
      if (kind === 'suspend') return platformApi.suspend(id, reason.trim())
      if (kind === 'reactivate') return platformApi.reactivate(id)
      return platformApi.remove(id, reason.trim())
    },
    onSuccess: (_r, kind) => {
      setDialog(null)
      setReason('')
      if (kind === 'delete') {
        toast({ title: 'Company deleted' })
        void qc.invalidateQueries({ queryKey: ['platform'] })
        navigate('/platform/companies', { replace: true })
        return
      }
      toast({ title: { reject: 'Request rejected', suspend: 'Company suspended — its users are signed out', reactivate: 'Company re-activated' }[kind] })
      refresh()
    },
    onError,
  })
  const saveDetails = useMutation({
    mutationFn: (v: DetailsForm) => platformApi.update(id, {
      name: v.name.trim(),
      contactName: v.contactName.trim(),
      contactEmail: v.contactEmail.trim(),
      contactPhone: v.contactPhone.trim() || null,
      gstNumber: v.gstNumber.trim() || null,
      address: v.address.trim() || null,
      city: v.city.trim() || null,
      state: v.state.trim() || null,
    }),
    onSuccess: () => { setDetails(null); toast({ title: 'Company details saved' }); refresh() },
    onError,
  })
  const resetMfa = useMutation({
    mutationFn: (userId: string) => platformApi.resetCompanyAdminMfa(id, userId),
    onSuccess: () => { toast({ title: 'Two-step sign-in reset', description: 'They sign in with the password and can set it up again.' }); void qc.invalidateQueries({ queryKey: ['platform', 'tenant', id, 'admins'] }) },
    onError,
  })
  const reset = useMutation({
    mutationFn: (u: { id: string; login: string; name: string }) =>
      platformApi.resetAdminPassword(id, u.id).then((r) => ({ login: u.login, name: u.name, password: r.temporaryPassword })),
    onSuccess: (r) => { setOtpFor(null); setTempPassword(r) },
    onError,
  })

  if (detail.isLoading || !plan || !modules.data || !features.data) {
    return <div className="space-y-4"><Skeleton className="h-10 w-64" /><Skeleton className="h-64 w-full" /></div>
  }
  if (!t) return <p className="text-muted-foreground">Company not found. <Link to="/platform/companies" className="text-primary">Back to companies</Link></p>

  const waiting = t.status === 'PENDING' || t.status === 'FAILED'
  const deletable = !['ACTIVE', 'PROVISIONING'].includes(t.status)

  return (
    <div className="space-y-6">
      <div>
        <Link to="/platform/companies" className="mb-2 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-4 w-4" /> Companies
        </Link>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-xl font-semibold">{t.name}</h1>
          <span className="font-mono text-sm text-muted-foreground">{t.slug}</span>
          <StatusBadge status={t.status} />
          <div className="ml-auto flex flex-wrap gap-2">
            {t.status === 'ACTIVE' && <Button variant="outline" onClick={() => setDialog('suspend')}>Suspend</Button>}
            {t.status === 'SUSPENDED' && (
              <Button variant="outline" disabled={statusAction.isPending} onClick={() => statusAction.mutate('reactivate')}>Re-activate</Button>
            )}
            {waiting && <Button variant="outline" onClick={() => setDialog('reject')}>Reject</Button>}
            {deletable && <Button variant="ghost" className="text-destructive hover:text-destructive" onClick={() => setDialog('delete')}>Delete</Button>}
          </div>
        </div>
        {t.statusReason && <p className="mt-1 text-sm text-muted-foreground">Reason: {t.statusReason}</p>}
      </div>

      {t.status === 'PROVISIONING' && (
        <div className="flex items-center gap-2 rounded-lg border bg-blue-50 p-3 text-sm text-blue-800 dark:bg-blue-950/40 dark:text-blue-200">
          <Loader2 className="h-4 w-4 animate-spin" /> Creating the database, running migrations and adding the first admin…
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <CardHeader className="flex-row items-center justify-between space-y-0">
            <CardTitle className="text-base">Company</CardTitle>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setDetails({
                name: t.name, contactName: t.contactName, contactEmail: t.contactEmail, contactPhone: t.contactPhone ?? '',
                gstNumber: t.gstNumber ?? '', address: t.address ?? '', city: t.city ?? '', state: t.state ?? '',
              })}
            >
              <Pencil className="mr-1.5 h-3.5 w-3.5" /> Edit
            </Button>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <Row label="Contact">{t.contactName}</Row>
            <Row label="E-mail"><a className="text-primary hover:underline" href={`mailto:${t.contactEmail}`}>{t.contactEmail}</a></Row>
            <Row label="Phone">{t.contactPhone ?? '—'}</Row>
            <Row label="GST">{t.gstNumber ?? '—'}</Row>
            <Row label="Location">{[t.address, t.city, t.state, t.country].filter(Boolean).join(', ') || '—'}</Row>
            <Row label="Signed up">{fmtDate(t.createdAt, true)}</Row>
            {t.approvedAt && <Row label="Approved">{fmtDate(t.approvedAt, true)}</Row>}
            {t.pendingAdmin && <Row label="First admin">{t.pendingAdmin.name} · {t.pendingAdmin.email}</Row>}
            {t.message && <Row label="Their message"><span className="whitespace-pre-wrap">{t.message}</span></Row>}
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-base">{waiting ? 'Approve with this plan' : 'Plan, limits & modules'}</CardTitle>
            <CardDescription>
              {waiting
                ? 'Approving creates the company\'s own database and its first Admin login, then e-mails them how to sign in.'
                : live && t.usage
                  ? (() => {
                      const usedGb = (t.storageUsedBytes / (1024 * 1024 * 1024)).toFixed(2)
                      const storageStr = t.storageLimitGb ? `${usedGb} GB of ${t.storageLimitGb} GB` : `${usedGb} GB`
                      return `${t.usage.activeUsers} active user${t.usage.activeUsers === 1 ? '' : 's'}${t.maxUsers ? ` of ${t.maxUsers}` : ''} · ${t.usage.activeMachines} machine${t.usage.activeMachines === 1 ? '' : 's'}${t.maxMachines ? ` of ${t.maxMachines}` : ''} · ${storageStr} storage · ${periodText(t.accessEndsAt)} · last used ${fmtDate(t.usage.lastActivityAt, true)}`
                    })()
                  : 'Changes apply to the company within a few seconds.'}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <PlanForm value={plan} onChange={setPlan} modules={modules.data} features={features.data} approving={waiting} />
            {(waiting || live) && (
              <div className="flex justify-end">
                {waiting ? (
                  <Button disabled={approve.isPending} onClick={() => approve.mutate()}>
                    {approve.isPending ? 'Approving…' : t.status === 'FAILED' ? 'Retry set-up' : 'Approve and create workspace'}
                  </Button>
                ) : (
                  <Button disabled={!dirty || save.isPending} onClick={() => save.mutate()}>{save.isPending ? 'Saving…' : 'Save changes'}</Button>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {live && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Company admins</CardTitle>
            <CardDescription>When an admin is locked out, give them a one-time password; they choose a new one at sign-in.</CardDescription>
          </CardHeader>
          <CardContent>
            {admins.isLoading ? <Skeleton className="h-10 w-full" /> : (
              <ul className="divide-y">
                {admins.data?.map((a) => {
                  const login = a.email ?? a.username ?? a.id
                  return (
                    <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                      <span>
                        <span className="font-medium">{a.name ?? login}</span>{' '}
                        <span className="text-muted-foreground">{a.username}{a.email ? ` · ${a.email}` : ''}{!a.isActive ? ' · inactive' : ''}</span>
                      </span>
                      <span className="flex flex-wrap gap-2">
                        {a.mfaEnabledAt && (
                          <Button size="sm" variant="ghost" disabled={resetMfa.isPending} onClick={() => resetMfa.mutate(a.id)}>
                            Reset 2-step
                          </Button>
                        )}
                        <Button size="sm" variant="outline" onClick={() => setOtpFor({ id: a.id, login: a.username ?? login, name: a.name ?? login })}>
                          <KeyRound className="mr-1.5 h-3.5 w-3.5" /> One-time password
                        </Button>
                      </span>
                    </li>
                  )
                })}
              </ul>
            )}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader><CardTitle className="text-base">History</CardTitle></CardHeader>
        <CardContent>
          <ol className="space-y-2 text-sm">
            {t.history.map((h) => (
              <li key={h.id} className="flex flex-wrap gap-x-3">
                <span className="w-40 shrink-0 text-muted-foreground">{fmtDate(h.createdAt, true)}</span>
                <span className="font-medium">{ACTION_LABELS[h.action] ?? h.action}</span>
                {typeof h.details?.reason === 'string' && h.details.reason && <span className="text-muted-foreground">— {h.details.reason}</span>}
              </li>
            ))}
          </ol>
        </CardContent>
      </Card>

      {/* Reason / confirmation for reject, suspend and delete */}
      <Dialog open={dialog !== null} onOpenChange={(o) => { if (!o) { setDialog(null); setReason('') } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {dialog === 'reject' && `Reject ${t.name}?`}
              {dialog === 'suspend' && `Suspend ${t.name}?`}
              {dialog === 'delete' && `Delete ${t.name} for good?`}
            </DialogTitle>
            <DialogDescription>
              {dialog === 'reject' && 'They get an e-mail with this reason. Nothing is created.'}
              {dialog === 'suspend' && 'Everyone of this company is signed out at once and cannot sign in until you re-activate it. Their data stays.'}
              {dialog === 'delete' && `This drops the company's database and files. It cannot be undone. Type the company code "${t.slug}" to confirm.`}
            </DialogDescription>
          </DialogHeader>
          {dialog === 'delete'
            ? <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t.slug} className="font-mono" aria-label="Company code" />
            : <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} placeholder="Reason" aria-label="Reason" />}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialog(null)}>Cancel</Button>
            <Button
              variant="destructive"
              disabled={statusAction.isPending || (dialog === 'delete' ? reason.trim().toLowerCase() !== t.slug : dialog === 'suspend' && !reason.trim())}
              onClick={() => dialog && statusAction.mutate(dialog)}
            >
              {dialog === 'reject' ? 'Reject' : dialog === 'suspend' ? 'Suspend' : 'Delete company'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!details} onOpenChange={(o) => { if (!o) setDetails(null) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Company details</DialogTitle>
            <DialogDescription>
              What you and the platform e-mails use. The company code ({t.slug}) cannot change. The company's own letterhead is set by its admin in Admin → Company settings.
            </DialogDescription>
          </DialogHeader>
          {details && (
            <form
              id="company-details"
              className="grid gap-3 sm:grid-cols-2"
              onSubmit={(e) => { e.preventDefault(); saveDetails.mutate(details) }}
            >
              {([
                ['name', 'Company name', 'organization', true],
                ['contactName', 'Contact person', 'name', true],
                ['contactEmail', 'Contact e-mail', 'email', true],
                ['contactPhone', 'Phone', 'tel', false],
                ['gstNumber', 'GST number', 'off', false],
                ['city', 'City', 'address-level2', false],
                ['state', 'State', 'address-level1', false],
                ['address', 'Address', 'street-address', false],
              ] as const).map(([key, label, autoComplete, required]) => (
                <div key={key} className={cn('space-y-1.5', key === 'address' && 'sm:col-span-2')}>
                  <Label htmlFor={`d-${key}`}>{label}{required && <span className="text-destructive"> *</span>}</Label>
                  <Input
                    id={`d-${key}`}
                    type={key === 'contactEmail' ? 'email' : 'text'}
                    autoComplete={autoComplete}
                    required={required}
                    value={details[key]}
                    onChange={(e) => setDetails({ ...details, [key]: e.target.value })}
                  />
                </div>
              ))}
            </form>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDetails(null)}>Cancel</Button>
            <Button
              type="submit"
              form="company-details"
              disabled={saveDetails.isPending || !details?.name.trim() || !details?.contactName.trim() || !details?.contactEmail.trim()}
            >
              {saveDetails.isPending ? 'Saving…' : 'Save'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Confirm WHO before generating — a click on the wrong row must not replace someone else's password */}
      <Dialog open={!!otpFor} onOpenChange={(o) => { if (!o && !reset.isPending) setOtpFor(null) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>One-time password for {otpFor?.name}?</DialogTitle>
            <DialogDescription>
              Sign-in name <b className="font-mono text-foreground">{otpFor?.login}</b>. Their current password stops working and
              they are signed out everywhere; with the new one they sign in once and choose their own.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOtpFor(null)} disabled={reset.isPending}>Cancel</Button>
            <Button onClick={() => otpFor && reset.mutate(otpFor)} disabled={reset.isPending}>
              {reset.isPending ? 'Creating…' : `Create for ${otpFor?.login}`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!tempPassword} onOpenChange={(o) => { if (!o) setTempPassword(null) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>One-time password</DialogTitle>
            <DialogDescription>
              For <b className="text-foreground">{tempPassword?.name}</b>. Give it to them directly (not by e-mail). It works once: they choose their own password at sign-in. It is not shown again.
            </DialogDescription>
          </DialogHeader>
          <div className="flex items-center gap-2">
            <div className="flex-1 space-y-2">
              <p className="text-sm">Sign in as <code className="rounded bg-muted px-2 py-1 font-mono text-base font-semibold">{tempPassword?.login}</code></p>
              <p className="text-sm">with <code className="rounded bg-muted px-2 py-1 font-mono text-base font-semibold">{tempPassword?.password}</code></p>
            </div>
            <Button
              variant="outline"
              size="icon"
              aria-label="Copy password"
              onClick={() => { void navigator.clipboard?.writeText(tempPassword?.password ?? ''); toast({ title: 'Copied' }) }}
            >
              <Copy className="h-4 w-4" />
            </Button>
          </div>
          <DialogFooter><Button onClick={() => setTempPassword(null)}>Done</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[6.5rem_1fr] gap-2">
      <span className="text-muted-foreground">{label}</span>
      <span className="min-w-0 break-words">{children}</span>
    </div>
  )
}
