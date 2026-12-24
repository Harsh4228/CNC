/**
 * Machine connection (Master Data → machine → Machine connection): the key the SpindleIQ Connector on a shop PC uses
 * to report this machine's state, program, part count and alarms (apps/connector), the live state it reports, and
 * the last changes. The key is shown once, when it is made; replacing it stops the old one at once.
 */
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Copy, KeyRound, PlugZap, Power } from 'lucide-react'
import api from '@/lib/api'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { FormField } from '@/components/shared/FormField'
import { DataTable } from '@/components/shared/DataTable'
import { toast } from '@/components/ui/use-toast'
import { usePermissions } from '@/hooks/usePermissions'
import { useAuthStore } from '@/stores/auth.store'
import { useLiveEvents } from '@/lib/live'
import { formatDateTime } from '@/lib/utils'
import { apiMessage } from '@/lib/errors'
import { confirmAction } from '@/lib/confirmAction'

type Source = 'FANUC' | 'MTCONNECT' | 'OPCUA' | 'SIMULATOR'
interface Connection {
  source: Source; address: string | null; keyHint: string; isActive: boolean; lastSeenAt: string | null
  liveState: string; lastProgram: string | null; lastPartCount: number | null; lastSpindleRpm: number | null; lastAlarm: string | null
  connectorVersion: string | null
}
interface Signal { at: string; state: string; program: string | null; partCount: number | null; spindleRpm: number | null; alarm: string | null }

const SOURCES: { value: Source; label: string; address: string }[] = [
  { value: 'FANUC', label: 'Fanuc (FOCAS over Ethernet)', address: 'Control IP, e.g. 192.168.1.50' },
  { value: 'MTCONNECT', label: 'MTConnect agent (Haas, Mazak, Okuma, DMG…)', address: 'Agent URL, e.g. http://192.168.1.60:8082' },
  { value: 'SIMULATOR', label: 'Simulator (test without a machine)', address: '' },
]
const STATE_TONE: Record<string, 'success' | 'info' | 'warning' | 'error' | 'outline'> = {
  RUNNING: 'success', IDLE: 'info', STOPPED: 'warning', ALARM: 'error', OFFLINE: 'outline', OFF: 'outline',
}
const STATE_TEXT: Record<string, string> = { RUNNING: 'Running', IDLE: 'Idle', STOPPED: 'Stopped', ALARM: 'Alarm', OFFLINE: 'Not reporting', OFF: 'Switched off' }

export function MachineConnectionPanel({ machineId, machineCode }: { machineId: string; machineCode: string }) {
  const qc = useQueryClient()
  const canEdit = usePermissions().can('machines.edit')
  const company = (useAuthStore((s) => s.user) as { company?: { code?: string } } | null)?.company?.code ?? 'your-company-code'
  const [source, setSource] = useState<Source>('FANUC')
  const [address, setAddress] = useState('')
  const [newKey, setNewKey] = useState<string | null>(null)

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['machine-connection', machineId],
    queryFn: () => api.get<{ connection: Connection | null; history: Signal[] }>(`/machine-connect/machines/${machineId}`).then(r => r.data),
    refetchInterval: 15_000,
  })
  // The connector reported a new state for this machine: show it at once
  useLiveEvents(['machine-status-changed'], (_e, d) => { if (d.machineId === machineId) void qc.invalidateQueries({ queryKey: ['machine-connection', machineId] }) })
  const c = data?.connection ?? null

  const issue = useMutation({
    mutationFn: () => api.post<{ key: string }>(`/machine-connect/machines/${machineId}`, { source: c?.source ?? source, address: (c ? c.address : address) || null }).then(r => r.data),
    onSuccess: (r) => { setNewKey(r.key); void refetch() },
    onError: (e: unknown) => toast({ title: 'Could not make the key', description: apiMessage(e), variant: 'destructive' }),
  })
  const toggle = useMutation({
    mutationFn: (isActive: boolean) => api.patch(`/machine-connect/machines/${machineId}`, { isActive }),
    onSuccess: () => void refetch(),
    onError: (e: unknown) => toast({ title: 'Could not change the connection', description: apiMessage(e), variant: 'destructive' }),
  })

  const configLine = newKey && JSON.stringify({
    name: machineCode, key: newKey, source: (c?.source ?? source).toLowerCase(),
    ...((c?.address ?? address) ? { address: c?.address ?? address } : {}), ...((c?.source ?? source) === 'FANUC' ? { port: 8193 } : {}),
  })
  const copy = (text: string) => { void navigator.clipboard?.writeText(text).then(() => toast({ title: 'Copied' })) }

  if (isLoading) return <p className="text-sm text-muted-foreground">Loading…</p>
  if (isError) return <p className="text-sm text-destructive">Could not load the connection. <button className="underline" onClick={() => refetch()}>Try again</button></p>

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-base"><PlugZap className="h-4 w-4" />Machine connection</CardTitle>
          <p className="text-sm text-muted-foreground">
            The <b>SpindleIQ Connector</b> on a shop PC reads this machine&apos;s control and reports whether it is running, idle or in alarm,
            the program and the part count — from the machine itself, not only from the operator&apos;s taps.
          </p>
        </CardHeader>
        <CardContent className="space-y-4">
          {c ? (
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
              <div>
                <Badge variant={STATE_TONE[c.liveState] ?? 'outline'} className="text-sm">{STATE_TEXT[c.liveState] ?? c.liveState}</Badge>
                <p className="mt-1 text-xs text-muted-foreground">{c.lastSeenAt ? `Last report ${formatDateTime(c.lastSeenAt)}` : 'No report yet — start the connector'}</p>
              </div>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-0.5 text-sm sm:grid-cols-4">
                <dt className="text-muted-foreground">Program</dt><dd className="font-mono">{c.lastProgram ?? '—'}</dd>
                <dt className="text-muted-foreground">Part count</dt><dd className="tabular-nums">{c.lastPartCount ?? '—'}</dd>
                <dt className="text-muted-foreground">Spindle</dt><dd className="tabular-nums">{c.lastSpindleRpm != null ? `${c.lastSpindleRpm} rpm` : '—'}</dd>
                <dt className="text-muted-foreground">Source</dt><dd>{SOURCES.find(s => s.value === c.source)?.label.split(' (')[0] ?? c.source}{c.address ? ` · ${c.address}` : ''}</dd>
              </dl>
              {c.lastAlarm && <p className="basis-full text-sm text-red-700">Alarm: {c.lastAlarm}</p>}
              {canEdit && (
                <div className="ml-auto flex gap-2">
                  <Button variant="outline" size="sm" disabled={issue.isPending}
                    onClick={() => void confirmAction(`Make a new key for ${machineCode}? The connector stops reporting until it has the new key.`).then((ok) => ok && issue.mutate())}>
                    <KeyRound className="mr-1.5 h-4 w-4" />New key
                  </Button>
                  <Button variant="outline" size="sm" disabled={toggle.isPending} onClick={() => toggle.mutate(!c.isActive)}>
                    <Power className="mr-1.5 h-4 w-4" />{c.isActive ? 'Switch off' : 'Switch on'}
                  </Button>
                </div>
              )}
            </div>
          ) : canEdit ? (
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
              <FormField label="What the connector reads">
                <select value={source} onChange={e => setSource(e.target.value as Source)} className="h-9 w-full rounded-md border bg-background px-2 text-sm">
                  {SOURCES.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
                </select>
              </FormField>
              <FormField label="Address (for your notes)" hint={SOURCES.find(s => s.value === source)?.address}>
                <Input value={address} onChange={e => setAddress(e.target.value)} disabled={source === 'SIMULATOR'} />
              </FormField>
              <Button disabled={issue.isPending} onClick={() => issue.mutate()}><KeyRound className="mr-1.5 h-4 w-4" />Make connector key</Button>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">This machine is not connected yet. Someone with the machines edit permission can make its connector key.</p>
          )}

          {newKey && (
            <div className="space-y-2 rounded-md border-2 border-amber-300 bg-amber-50 p-3 text-sm">
              <p className="font-semibold">Copy the key now — it is shown only this once.</p>
              <div className="flex items-center gap-2">
                <code className="min-w-0 flex-1 truncate rounded bg-white px-2 py-1 font-mono text-xs">{newKey}</code>
                <Button size="sm" variant="outline" onClick={() => copy(newKey)}><Copy className="mr-1 h-3.5 w-3.5" />Copy</Button>
              </div>
              <p className="text-xs">Add this machine to the connector&apos;s <code>config.json</code> (server <code>{window.location.origin}</code>, company <code>{company}</code>):</p>
              <div className="flex items-start gap-2">
                <code className="min-w-0 flex-1 break-all rounded bg-white px-2 py-1 font-mono text-2xs">{configLine}</code>
                <Button size="sm" variant="outline" onClick={() => copy(configLine!)}><Copy className="mr-1 h-3.5 w-3.5" />Copy</Button>
              </div>
              <p className="text-xs text-muted-foreground">Then run <code>bun spindleiq-connector.ts --test</code> on the shop PC (see the connector&apos;s README).</p>
            </div>
          )}
        </CardContent>
      </Card>

      {c && (
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm">Last changes reported by the machine</CardTitle></CardHeader>
          <CardContent>
            <DataTable<Signal, unknown> tableId="machine-signals" data={data?.history ?? []} searchable={false} emptyMessage="No changes yet." columns={[
              { id: 'at', header: 'When', accessorFn: s => s.at, cell: ({ row }) => formatDateTime(row.original.at) },
              { id: 'state', header: 'State', accessorFn: s => s.state, cell: ({ row }) => <Badge variant={STATE_TONE[row.original.state] ?? 'outline'}>{STATE_TEXT[row.original.state] ?? row.original.state}</Badge> },
              { id: 'program', header: 'Program', accessorFn: s => s.program, cell: ({ row }) => <span className="font-mono">{row.original.program ?? '—'}</span> },
              { id: 'parts', header: 'Part count', accessorFn: s => s.partCount, cell: ({ row }) => row.original.partCount ?? '—' },
              { id: 'alarm', header: 'Alarm', accessorFn: s => s.alarm, cell: ({ row }) => <span className="text-red-700">{row.original.alarm ?? ''}</span> },
            ]} />
          </CardContent>
        </Card>
      )}
    </div>
  )
}
