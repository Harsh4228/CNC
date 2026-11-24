// Super admin → Platform settings. "Company defaults": the rules every company starts from (document numbering,
// salary, attendance, invoicing) — a company changes them for itself in Admin → Settings → Company rules, and what it
// has not changed follows these. "WhatsApp sender": SpindleIQ's shared WhatsApp Business number that companies with
// the WhatsApp module send from unless they connect their own. The token is write-only.
import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Checkbox } from '@/components/ui/checkbox'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { FormField } from '@/components/shared/FormField'
import { PasswordInput } from '@/components/auth/PasswordInput'
import { toast } from '@/components/ui/use-toast'
import { platformApi, type PlatformWhatsAppSender } from '@/lib/platformApi'
import {
  NumberingEditor, SalaryRulesEditor, AttendanceRulesEditor, InvoicingEditor,
  type NumberingRow, type SalaryRules, type AttendanceRules, type InvoicingRules,
} from '@/components/settings/RuleEditors'

interface Defaults {
  numberingRows: NumberingRow[]
  salary: { builtIn: SalaryRules; value: SalaryRules }
  attendance: { builtIn: AttendanceRules; value: AttendanceRules }
  invoicing: { builtIn: InvoicingRules; value: InvoicingRules }
}
type GroupKey = 'numbering' | 'salary' | 'attendance' | 'invoicing'
const errText = (e: unknown) => (e as { response?: { data?: { message?: string } } })?.response?.data?.message ?? (e instanceof Error ? e.message : 'Something went wrong')
const EVENTS = { breakdown: 'Breakdown', dispatch: 'Dispatch', paymentReminder: 'Payment reminder', dailySummary: 'Daily summary' } as const

export default function PlatformSettings() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold">Platform settings</h1>
        <p className="text-sm text-muted-foreground">Defaults for every company, and SpindleIQ's shared WhatsApp sender.</p>
      </div>
      <Tabs defaultValue="defaults">
        <TabsList>
          <TabsTrigger value="defaults">Company defaults</TabsTrigger>
          <TabsTrigger value="whatsapp">WhatsApp sender</TabsTrigger>
        </TabsList>
        <TabsContent value="defaults" className="mt-4"><CompanyDefaults /></TabsContent>
        <TabsContent value="whatsapp" className="mt-4"><WhatsAppSender /></TabsContent>
      </Tabs>
    </div>
  )
}

function CompanyDefaults() {
  const qc = useQueryClient()
  const { data, isLoading, error, refetch } = useQuery<Defaults>({ queryKey: ['platform-company-defaults'], queryFn: () => platformApi.companyDefaults<Defaults>() })
  const save = useMutation({
    mutationFn: ({ group, value }: { group: GroupKey; value: unknown }) => platformApi.saveCompanyDefault(group, value),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['platform-company-defaults'] }); toast({ title: 'Default saved', description: 'Applies to every company that has not set its own.' }) },
    onError: (e) => toast({ title: 'Not saved', description: errText(e), variant: 'destructive' }),
  })
  const reset = useMutation({
    mutationFn: (group: GroupKey) => platformApi.resetCompanyDefault(group),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['platform-company-defaults'] }); toast({ title: 'Back to the built-in default' }) },
    onError: (e) => toast({ title: 'Not reset', description: errText(e), variant: 'destructive' }),
  })
  const saving = save.isPending || reset.isPending
  if (isLoading) return <p className="text-sm text-muted-foreground">Loading…</p>
  if (error || !data) return <p role="alert" className="text-sm text-destructive">Could not load the defaults. <Button variant="link" className="h-auto p-0" onClick={() => { void refetch() }}>Try again</Button></p>
  const differs = <T,>(g: { builtIn: T; value: T }) => JSON.stringify(g.builtIn) !== JSON.stringify(g.value)
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Defaults every company starts from</CardTitle>
        <CardDescription>A company that changes a rule for itself keeps its own value; everyone else follows these.</CardDescription>
      </CardHeader>
      <CardContent>
        <Tabs defaultValue="numbering">
          <TabsList>
            <TabsTrigger value="numbering">Document numbers</TabsTrigger>
            <TabsTrigger value="salary">Salary</TabsTrigger>
            <TabsTrigger value="attendance">Attendance</TabsTrigger>
            <TabsTrigger value="invoicing">Invoicing</TabsTrigger>
          </TabsList>
          <TabsContent value="numbering" className="mt-4">
            <NumberingEditor rows={data.numberingRows} saving={saving} onSave={(value) => save.mutate({ group: 'numbering', value })}
              onReset={data.numberingRows.some(r => r.changed) ? () => reset.mutate('numbering') : undefined} />
          </TabsContent>
          <TabsContent value="salary" className="mt-4">
            <SalaryRulesEditor value={data.salary.value} saving={saving} onSave={(value) => save.mutate({ group: 'salary', value })} onReset={differs(data.salary) ? () => reset.mutate('salary') : undefined} />
          </TabsContent>
          <TabsContent value="attendance" className="mt-4">
            <AttendanceRulesEditor value={data.attendance.value} saving={saving} onSave={(value) => save.mutate({ group: 'attendance', value })} onReset={differs(data.attendance) ? () => reset.mutate('attendance') : undefined} />
          </TabsContent>
          <TabsContent value="invoicing" className="mt-4">
            <InvoicingEditor value={data.invoicing.value} saving={saving} onSave={(value) => save.mutate({ group: 'invoicing', value })} onReset={differs(data.invoicing) ? () => reset.mutate('invoicing') : undefined} />
          </TabsContent>
        </Tabs>
      </CardContent>
    </Card>
  )
}

function WhatsAppSender() {
  const qc = useQueryClient()
  const { data, isLoading, error, refetch } = useQuery<PlatformWhatsAppSender>({ queryKey: ['platform-whatsapp-sender'], queryFn: () => platformApi.whatsappSender() })
  const [form, setForm] = useState({ phoneNumberId: '', apiVersion: '', language: '', templates: {} as Record<string, string> })
  const [token, setToken] = useState('')
  const [clearToken, setClearToken] = useState(false)
  useEffect(() => {
    if (data) {
      setForm({ phoneNumberId: data.phoneNumberId ?? '', apiVersion: data.apiVersion ?? '', language: data.language ?? '', templates: { ...data.templates } as Record<string, string> })
      setToken(''); setClearToken(false)
    }
  }, [data])
  const save = useMutation({
    mutationFn: () => platformApi.saveWhatsappSender({
      phoneNumberId: form.phoneNumberId || null, apiVersion: form.apiVersion || null, language: form.language || null, templates: form.templates,
      ...(token.trim() ? { token: token.trim() } : {}), ...(clearToken ? { clearToken: true } : {}),
    }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['platform-whatsapp-sender'] }); toast({ title: 'WhatsApp sender saved' }) },
    onError: (e) => toast({ title: 'Not saved', description: errText(e), variant: 'destructive' }),
  })
  if (isLoading) return <p className="text-sm text-muted-foreground">Loading…</p>
  if (error || !data) return <p role="alert" className="text-sm text-destructive">Could not load the sender. <Button variant="link" className="h-auto p-0" onClick={() => { void refetch() }}>Try again</Button></p>
  const ready = (!!data.phoneNumberId && data.token.set) || data.envFallback
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">SpindleIQ's WhatsApp number</CardTitle>
        <CardDescription>
          Companies with the WhatsApp module send from this number unless they connect their own. Create the templates in docs/whatsapp.md on
          this Meta account first. {ready ? 'Status: ready.' : 'Status: not set up — messages are logged as not sent.'}
          {data.envFallback && !data.token.set ? ' (Using the keys from the server .env until you save them here.)' : ''}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <FormField label="Phone number ID" hint="Meta Business → WhatsApp → API setup">
            <Input value={form.phoneNumberId} inputMode="numeric" maxLength={20} onChange={(e) => setForm(f => ({ ...f, phoneNumberId: e.target.value.replace(/\D/g, '') }))} />
          </FormField>
          <FormField label="Permanent access token" hint={data.token.set ? `Saved (ends in …${data.token.last4}). Type a new one only to replace it.` : 'A system-user token with whatsapp_business_messaging'}>
            <PasswordInput value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" placeholder={data.token.set ? '••••••••' : ''} />
          </FormField>
          <FormField label="Graph API version" hint="Blank = v21.0"><Input value={form.apiVersion} maxLength={8} placeholder="v21.0" onChange={(e) => setForm(f => ({ ...f, apiVersion: e.target.value.trim() }))} /></FormField>
          <FormField label="Template language" hint="Blank = en"><Input value={form.language} maxLength={5} placeholder="en" onChange={(e) => setForm(f => ({ ...f, language: e.target.value.trim() }))} /></FormField>
          {(Object.keys(EVENTS) as (keyof typeof EVENTS)[]).map(k => (
            <FormField key={k} label={`${EVENTS[k]} template`}>
              <Input className="font-mono text-xs" value={form.templates[k] ?? ''} placeholder={data.builtInTemplates[k]} onChange={(e) => setForm(f => ({ ...f, templates: { ...f.templates, [k]: e.target.value.trim() } }))} />
            </FormField>
          ))}
        </div>
        {data.token.set && <label className="flex items-center gap-2 text-sm"><Checkbox checked={clearToken} onCheckedChange={(v) => setClearToken(v === true)} />Remove the saved token</label>}
        <div className="flex justify-end"><Button onClick={() => save.mutate()} disabled={save.isPending}>{save.isPending ? 'Saving…' : 'Save'}</Button></div>
      </CardContent>
    </Card>
  )
}
