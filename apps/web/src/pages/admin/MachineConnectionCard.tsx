// Admin → Settings: the company's machine connection limits (docs/machine-connection.md) — how long a machine may
// stand with no reason before the operator is asked, how long an alarm lasts before a breakdown ticket, and when a
// silent connector shows as "Not reporting".
import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { PlugZap, Save } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { toast } from '@/components/ui/use-toast'
import { machineConnectApi } from '@/lib/api'
import type { ConnectionSettings } from '@/types/machineConnect'

const FIELDS: { key: keyof ConnectionSettings; label: string; help: string; max: number }[] = [
  { key: 'stopWithoutReasonMin', label: 'Ask for a reason after', help: 'A machine stopped this long with no reason recorded: downtime "Reason not given", and the tablet at the machine asks the operator.', max: 240 },
  { key: 'alarmTicketMin', label: 'Raise a breakdown ticket after', help: 'A machine in alarm this long: a breakdown ticket is raised for maintenance.', max: 480 },
  { key: 'offlineAfterMin', label: 'Show "Not reporting" after', help: 'No report from the machine for this long: its connector or network is down.', max: 120 },
]

export function MachineConnectionCard() {
  const qc = useQueryClient()
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ['machine-connect-settings'], queryFn: machineConnectApi.getSettings })
  const [form, setForm] = useState<Record<keyof ConnectionSettings, string>>({ stopWithoutReasonMin: '', alarmTicketMin: '', offlineAfterMin: '' })
  useEffect(() => {
    if (data) setForm({ stopWithoutReasonMin: String(data.stopWithoutReasonMin), alarmTicketMin: String(data.alarmTicketMin), offlineAfterMin: String(data.offlineAfterMin) })
  }, [data])

  const values = Object.fromEntries(FIELDS.map((f) => [f.key, Number(form[f.key])])) as unknown as ConnectionSettings
  const bad = FIELDS.filter((f) => !Number.isInteger(values[f.key]) || values[f.key] < 1 || values[f.key] > f.max)
  const save = useMutation({
    mutationFn: () => machineConnectApi.saveSettings(values),
    onSuccess: (saved) => { qc.setQueryData(['machine-connect-settings'], saved); toast({ title: 'Machine connection settings saved', description: 'They apply from the next check (within a minute).' }) },
    onError: (e: { response?: { data?: { message?: string } } }) => toast({ title: 'Not saved', description: e?.response?.data?.message, variant: 'destructive' }),
  })

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><PlugZap className="h-5 w-5" aria-hidden />Machine connection</CardTitle>
        <CardDescription>
          What happens when a connected machine stops or shows an alarm. All times in minutes. The machines are checked once a
          minute, so each action comes within about a minute after its limit.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {isLoading ? <MachineLoader label="Loading settings..." size="sm" /> : error ? (
          <div className="text-sm"><p className="text-destructive">Settings could not be loaded.</p>
            <Button variant="outline" size="sm" className="mt-2" onClick={() => void refetch()}>Try again</Button></div>
        ) : (
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (!bad.length) save.mutate() }}>
            <div className="grid gap-4 md:grid-cols-3">
              {FIELDS.map((f) => {
                const invalid = bad.some((b) => b.key === f.key)
                return (
                  <div key={f.key} className="space-y-1.5">
                    <Label htmlFor={`mc-${f.key}`}>{f.label}</Label>
                    <div className="flex items-center gap-2">
                      <Input id={`mc-${f.key}`} type="number" inputMode="numeric" min={1} max={f.max} step={1} value={form[f.key]}
                        aria-invalid={invalid} aria-describedby={`mc-${f.key}-help`}
                        onChange={(e) => setForm((s) => ({ ...s, [f.key]: e.target.value }))} className="w-28" />
                      <span className="text-sm text-muted-foreground">min</span>
                    </div>
                    <p id={`mc-${f.key}-help`} className={invalid ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}>
                      {invalid ? `Enter whole minutes from 1 to ${f.max}.` : f.help}
                    </p>
                  </div>
                )
              })}
            </div>
            <Button type="submit" disabled={!!bad.length || save.isPending}>
              <Save className="mr-2 h-4 w-4" />{save.isPending ? 'Saving…' : 'Save'}
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  )
}
