// Machine page → "Machine connection" tab (docs/machine-connection.md): what the machine reports now, the last 24 h
// by state, the machine's part counter against the pieces recorded on the tablet, the state history, and the
// connector key the machine-side program uses (shown once).
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ColumnDef } from '@tanstack/react-table'
import { Copy, KeyRound, PlugZap } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Modal } from '@/components/shared/Modal'
import { DataTable } from '@/components/shared/DataTable'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { toast } from '@/components/ui/use-toast'
import { machineConnectApi } from '@/lib/api'
import { useLiveEvents } from '@/lib/live'
import { cn } from '@/lib/utils'
import { MachineSignalBadge } from '@/components/machineConnect/MachineSignalBadge'
import { SIGNAL_LABEL, minutesText } from '@/lib/machineSignal'
import type { MachineStateRow, PartCountCheck } from '@/types/machineConnect'

const errText = (e: unknown) => (e as { response?: { data?: { message?: string } } })?.response?.data?.message ?? 'Something went wrong — try again'
const time = (iso: string | null) => (iso ? new Date(iso).toLocaleString([], { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—')

const COUNT_TEXT: Record<PartCountCheck['result'], { text: string; tone: string }> = {
  MATCH: { text: 'Counts match', tone: 'border-emerald-200 bg-emerald-50 text-emerald-800' },
  MACHINE_MORE: { text: 'The machine made more pieces than were recorded on the tablet', tone: 'border-amber-200 bg-amber-50 text-amber-900' },
  TABLET_MORE: { text: 'More pieces were recorded on the tablet than the machine made', tone: 'border-red-200 bg-red-50 text-red-800' },
  NO_MACHINE_DATA: { text: 'No part counter readings from the machine in this period', tone: 'border-slate-200 bg-slate-50 text-slate-700' },
}

export function MachineConnectionTab({ machineId, machineCode, canEdit }: { machineId: string; machineCode: string; canEdit: boolean }) {
  const qc = useQueryClient()
  const status = useQuery({ queryKey: ['machine-signal', machineId], queryFn: () => machineConnectApi.status(machineId), refetchInterval: 30_000 })
  const history = useQuery({ queryKey: ['machine-signal-history', machineId], queryFn: () => machineConnectApi.history(machineId) })
  const counts = useQuery({ queryKey: ['machine-part-count', machineId], queryFn: () => machineConnectApi.partCount(machineId) })
  useLiveEvents(['machine-signal', 'stop-reason-needed', 'stop-reason-given'], (_e, d) => {
    if (d.machineId !== machineId) return
    for (const k of ['machine-signal', 'machine-signal-history', 'machine-part-count']) void qc.invalidateQueries({ queryKey: [k, machineId] })
  })

  const [newKey, setNewKey] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<'new' | 'remove' | null>(null)
  const keyMutation = useMutation({
    mutationFn: (on: boolean) => machineConnectApi.setConnectorKey(machineId, on),
    onSuccess: (r) => {
      setConfirm(null)
      setNewKey(r.key)
      if (!r.key) toast({ title: 'Connector key removed', description: `${machineCode} no longer reports.` })
      void qc.invalidateQueries({ queryKey: ['machine-signal', machineId] })
    },
    onError: (e) => toast({ title: 'Key not changed', description: errText(e), variant: 'destructive' }),
  })

  if (status.isLoading) return <MachineLoader label="Loading machine connection..." size="sm" />
  if (status.error || !status.data) {
    return (
      <Card><CardContent className="py-8 text-center text-sm">
        <p className="text-destructive">{errText(status.error)}</p>
        <Button variant="outline" size="sm" className="mt-3" onClick={() => void status.refetch()}>Try again</Button>
      </CardContent></Card>
    )
  }
  const s = status.data
  const h = s.last24h
  const c = counts.data

  const columns: ColumnDef<MachineStateRow>[] = [
    { accessorKey: 'state', header: 'State', cell: ({ row }) => <b>{SIGNAL_LABEL[row.original.state]}</b>, meta: { filterType: 'select' } },
    { accessorKey: 'startedAt', header: 'From', cell: ({ row }) => time(row.original.startedAt) },
    { accessorKey: 'endedAt', header: 'To', cell: ({ row }) => row.original.endedAt ? time(row.original.endedAt) : <span className="font-medium">now</span> },
    {
      id: 'minutes', header: 'Duration',
      accessorFn: (r) => ((r.endedAt ? new Date(r.endedAt).getTime() : Date.now()) - new Date(r.startedAt).getTime()) / 60000,
      cell: ({ getValue }) => minutesText(getValue() as number),
    },
    { id: 'spindle', header: 'Spindle', accessorFn: (r) => (r.spindleOn ? 'On' : 'Off') },
    { id: 'alarm', header: 'Alarm', accessorFn: (r) => [r.alarmCode, r.alarmText].filter(Boolean).join(' — ') || '—' },
    {
      id: 'counter', header: 'Part counter',
      accessorFn: (r) => (r.partCountStart === null ? '—' : r.partCountEnd !== null && r.partCountEnd !== r.partCountStart ? `${r.partCountStart} → ${r.partCountEnd}` : String(r.partCountStart)),
    },
    {
      id: 'followUp', header: 'Follow-up',
      accessorFn: (r) => [r.downtimeReason === 'NOT_GIVEN' ? 'Waiting for reason' : r.downtimeReason ? `Reason: ${r.downtimeReason.replace(/_/g, ' ').toLowerCase()}` : '', r.ticketNo ? `Ticket ${r.ticketNo}` : ''].filter(Boolean).join(' · ') || '—',
    },
  ]

  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><PlugZap className="h-5 w-5" aria-hidden />Now</CardTitle>
            <CardDescription>What {machineCode} reports itself through its connector.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {s.connected ? <MachineSignalBadge signal={s} className="text-sm" /> : (
              <p className="text-sm text-muted-foreground">
                Not connected. Create a connector key{canEdit ? ' on the right' : ''} and enter it in the program next to the machine
                (see the machine connection guide).
              </p>
            )}
            {h && h.reportedMin > 0 && (
              <div>
                <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Last 24 hours</p>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                  {[
                    ['Running', h.runningMin], ['Spindle on', h.spindleMin], ['Stopped', h.idleMin], ['Alarm', h.alarmMin], ['Switched off', h.offMin],
                  ].map(([label, min]) => (
                    <div key={label as string} className="rounded-md border p-2">
                      <p className="text-xs text-muted-foreground">{label}</p>
                      <p className="text-base font-semibold tabular-nums">{minutesText(min as number)}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><KeyRound className="h-5 w-5" aria-hidden />Connector key</CardTitle>
            <CardDescription>The program next to the machine signs in with the machine code and this key. It is shown once.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            <p className="text-sm">{s.connected ? 'A key is set.' : 'No key yet.'}{s.lastSignalAt && <> Last report {time(s.lastSignalAt)}.</>}</p>
            {canEdit && (
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => (s.connected ? setConfirm('new') : keyMutation.mutate(true))} disabled={keyMutation.isPending}>
                  {s.connected ? 'New key' : 'Create key'}
                </Button>
                {s.connected && <Button variant="outline" onClick={() => setConfirm('remove')} disabled={keyMutation.isPending}>Remove key</Button>}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Part count check — last 24 hours</CardTitle>
          <CardDescription>Pieces the machine's counter counted against pieces recorded on the tablet (good + rejected) on this machine.</CardDescription>
        </CardHeader>
        <CardContent>
          {counts.isLoading ? <MachineLoader label="Counting..." size="sm" /> : counts.error ? (
            <div className="text-sm"><p className="text-destructive">{errText(counts.error)}</p>
              <Button variant="outline" size="sm" className="mt-2" onClick={() => void counts.refetch()}>Try again</Button></div>
          ) : c && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                <div className="rounded-md border p-3"><p className="text-xs text-muted-foreground">Machine counted</p><p className="text-xl font-bold tabular-nums">{c.machineCount ?? '—'} pcs</p></div>
                <div className="rounded-md border p-3"><p className="text-xs text-muted-foreground">Recorded on the tablet</p><p className="text-xl font-bold tabular-nums">{c.tabletCount} pcs</p></div>
                <div className="col-span-2 rounded-md border p-3 sm:col-span-1"><p className="text-xs text-muted-foreground">Difference</p><p className="text-xl font-bold tabular-nums">{c.result === 'NO_MACHINE_DATA' ? '—' : `${c.difference > 0 ? '+' : ''}${c.difference} pcs`}</p></div>
              </div>
              <p className={cn('rounded-md border px-3 py-2 text-sm font-medium', COUNT_TEXT[c.result].tone)}>{COUNT_TEXT[c.result].text}</p>
              {c.jobs.length > 0 && (
                <p className="text-xs text-muted-foreground">Tablet pieces by job: {c.jobs.map((j) => `${j.jcNo} ${j.tabletPieces} pcs`).join(' · ')}</p>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>State history — last 24 hours</CardTitle>
        </CardHeader>
        <CardContent>
          <DataTable tableId="pages-master-machine-connection-history" columns={columns} data={history.data ?? []} isLoading={history.isLoading}
            error={history.error ? errText(history.error) : undefined} onRetry={() => { void history.refetch() }}
            emptyMessage="No reports from this machine in the last 24 hours." />
        </CardContent>
      </Card>

      <Modal open={confirm !== null} onOpenChange={(o) => { if (!o) setConfirm(null) }} size="sm"
        title={confirm === 'remove' ? `Remove the key of ${machineCode}?` : `New key for ${machineCode}?`}
        footer={<>
          <Button variant="outline" onClick={() => setConfirm(null)} disabled={keyMutation.isPending}>Cancel</Button>
          <Button variant={confirm === 'remove' ? 'destructive' : 'default'} disabled={keyMutation.isPending} onClick={() => keyMutation.mutate(confirm === 'new')}>
            {confirm === 'remove' ? 'Remove key' : 'Create new key'}
          </Button>
        </>}>
        <p className="text-sm">The current key stops working at once: the machine stops reporting until its program has the new key.</p>
      </Modal>

      <Modal open={newKey !== null} onOpenChange={(o) => { if (!o) setNewKey(null) }} size="md" title={`Connector key for ${machineCode}`}
        footer={<Button onClick={() => setNewKey(null)}>Done — I copied it</Button>}>
        <div className="space-y-3 text-sm">
          <p>Copy it now and enter it in the program next to the machine. <b>It is not shown again.</b></p>
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 break-all rounded-md border bg-muted px-2 py-1.5 font-mono text-xs">{newKey}</code>
            <Button variant="outline" size="icon" aria-label="Copy the key"
              onClick={() => { if (newKey) void navigator.clipboard?.writeText(newKey).then(() => toast({ title: 'Key copied' })) }}>
              <Copy className="h-4 w-4" />
            </Button>
          </div>
          <p className="text-muted-foreground">Machine code: <span className="font-mono">{machineCode}</span></p>
        </div>
      </Modal>
    </div>
  )
}
