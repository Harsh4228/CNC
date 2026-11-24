// Admin → Settings → WhatsApp (companies with the WhatsApp alerts module): which alerts go out, to which numbers,
// a test message and the recent message log. Rules and templates: docs/whatsapp.md.
import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { MessageCircle } from 'lucide-react'
import { FormField } from '@/components/shared/FormField'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Checkbox } from '@/components/ui/checkbox'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { toast } from '@/components/ui/use-toast'
import { useAuth } from '@/hooks/useAuth'
import { adminApi } from '@/lib/api'
import { formatDateTime } from '@/lib/utils'
import { serverMessage } from '@/lib/gstNotes'

type EventKey = 'breakdown' | 'dispatch' | 'paymentReminder' | 'dailySummary'
interface Settings { enabled: boolean; events: Record<EventKey, boolean>; ownerPhones: string[]; maintenancePhones: string[]; reminderAfterDays: number; summaryHour: number }
interface Message { id: string; event: string; toPhone: string; status: string; error: string | null; createdAt: string }
const EVENTS: Record<EventKey, string> = {
  breakdown: 'Machine breakdown → maintenance (else owners)',
  dispatch: 'Goods dispatched → the customer',
  paymentReminder: 'Overdue payment reminder → the customer (weekly)',
  dailySummary: 'Daily summary → owners',
}
/** Message log status → badge ("Sent", "Failed", "Sending", "Not sent") */
const STATUS_BADGE: Record<string, string> = { SENT: 'SENT', FAILED: 'FAILED', QUEUED: 'SENDING', SKIPPED: 'NOT_SENT' }
const phonesText = (p: string[]) => p.map(x => x.replace(/^91/, '')).join(', ')
const phonesOf = (t: string) => t.split(/[,\s]+/).map(s => s.trim()).filter(Boolean)

export function WhatsAppCard() {
  const { user } = useAuth()
  if (!user?.company?.modules.includes('whatsapp')) return null
  return <WhatsAppSettingsCard />
}

function WhatsAppSettingsCard() {
  const qc = useQueryClient()
  const { data, isLoading, error, refetch } = useQuery<{ settings: Settings; serverReady: boolean }>({ queryKey: ['whatsapp-settings'], queryFn: () => adminApi.getWhatsApp() })
  const log = useQuery<Message[]>({ queryKey: ['whatsapp-messages'], queryFn: () => adminApi.getWhatsAppMessages() })
  const [form, setForm] = useState<Settings | null>(null)
  const [owners, setOwners] = useState('')
  const [maint, setMaint] = useState('')
  const [testPhone, setTestPhone] = useState('')
  useEffect(() => {
    if (data && !form) { setForm(data.settings); setOwners(phonesText(data.settings.ownerPhones)); setMaint(phonesText(data.settings.maintenancePhones)) }
  }, [data, form])

  const save = useMutation({
    mutationFn: () => adminApi.saveWhatsApp({ ...form, ownerPhones: phonesOf(owners), maintenancePhones: phonesOf(maint) }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['whatsapp-settings'] }); toast({ title: 'WhatsApp settings saved' }) },
    onError: (e) => toast({ title: 'Not saved', description: serverMessage(e), variant: 'destructive' }),
  })
  const test = useMutation({
    mutationFn: () => adminApi.testWhatsApp(testPhone),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['whatsapp-messages'] }); toast({ title: 'Test message sent', description: 'It should arrive in a few seconds.' }) },
    onError: (e) => { qc.invalidateQueries({ queryKey: ['whatsapp-messages'] }); toast({ title: 'Test not sent', description: serverMessage(e), variant: 'destructive' }) },
  })

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base"><MessageCircle className="h-4 w-4" />WhatsApp alerts</CardTitle>
        <CardDescription>Messages are sent from SpindleIQ's WhatsApp number. Each alert goes once per number; WhatsApp charges per conversation.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {isLoading && <MachineLoader label="Loading…" size="sm" />}
        {error && <p role="alert" className="text-sm text-destructive">Could not load the WhatsApp settings. <Button variant="link" className="h-auto p-0" onClick={() => { void refetch() }}>Try again</Button></p>}
        {data && !data.serverReady && <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">WhatsApp is not set up on the server yet: messages are logged but not sent. Ask SpindleIQ support.</p>}
        {form && (
          <>
            <label className="flex items-center gap-2 text-sm font-medium"><Checkbox checked={form.enabled} onCheckedChange={(v) => setForm(f => (f ? { ...f, enabled: v === true } : f))} />Send WhatsApp alerts</label>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {(Object.keys(EVENTS) as EventKey[]).map(k => (
                <label key={k} className="flex items-center gap-2 text-sm">
                  <Checkbox checked={form.events[k]} disabled={!form.enabled} onCheckedChange={(v) => setForm(f => (f ? { ...f, events: { ...f.events, [k]: v === true } } : f))} />{EVENTS[k]}
                </label>
              ))}
            </div>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <FormField label="Owner numbers" hint="10-digit mobiles, separated by commas"><Input value={owners} onChange={(e) => setOwners(e.target.value)} placeholder="98250 11111, 99099 22222" /></FormField>
              <FormField label="Maintenance numbers" hint="Who is called out for a breakdown"><Input value={maint} onChange={(e) => setMaint(e.target.value)} /></FormField>
              <FormField label="First payment reminder (days after the due date)"><Input type="number" min={0} max={90} value={form.reminderAfterDays} onChange={(e) => setForm(f => (f ? { ...f, reminderAfterDays: Number(e.target.value) } : f))} /></FormField>
              <FormField label="Daily summary after (hour, 0–23)"><Input type="number" min={0} max={23} value={form.summaryHour} onChange={(e) => setForm(f => (f ? { ...f, summaryHour: Number(e.target.value) } : f))} /></FormField>
            </div>
            <p className="text-xs text-muted-foreground">Customers get messages on the phone number in their customer record.</p>
            <div className="flex justify-end"><Button onClick={() => save.mutate()} disabled={save.isPending}>{save.isPending ? 'Saving…' : 'Save WhatsApp settings'}</Button></div>
            <div className="flex flex-wrap items-end gap-2 border-t pt-4">
              <FormField label="Send a test message to"><Input value={testPhone} onChange={(e) => setTestPhone(e.target.value)} className="w-48" placeholder="98250 11111" /></FormField>
              <Button variant="outline" onClick={() => test.mutate()} disabled={!testPhone.trim() || test.isPending}>{test.isPending ? 'Sending…' : 'Send test'}</Button>
            </div>
          </>
        )}
        <div className="space-y-2 border-t pt-4">
          <p className="text-sm font-medium">Recent messages</p>
          {log.isLoading && <MachineLoader label="Loading…" size="sm" />}
          {!log.isLoading && !log.data?.length && <p className="text-sm text-muted-foreground">No messages yet.</p>}
          {!!log.data?.length && (
            <div className="max-h-64 overflow-auto rounded-md border">
              <table className="w-full min-w-[520px] text-xs">
                <thead className="sticky top-0 bg-background"><tr className="border-b text-left text-muted-foreground"><th className="p-2">When</th><th className="p-2">Alert</th><th className="p-2">To</th><th className="p-2">Result</th></tr></thead>
                <tbody className="divide-y">
                  {log.data.map(m => (
                    <tr key={m.id}>
                      <td className="p-2">{formatDateTime(m.createdAt)}</td>
                      <td className="p-2">{m.event}</td>
                      <td className="p-2 font-mono">+{m.toPhone}</td>
                      <td className="p-2"><StatusBadge status={STATUS_BADGE[m.status] ?? m.status} />{m.error && <span className="block text-muted-foreground">{m.error}</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  )
}
