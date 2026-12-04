// Admin → Settings → Auto counters: every running number the software gives out — document numbers, batch counts of
// each part, master codes — where it has reached and what comes next. After a wrong record was deleted the counter
// can be set back, but only past numbers that no longer exist anywhere (the server checks; raising is always allowed).
import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ColumnDef } from '@tanstack/react-table'
import { Hash } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { DataTable } from '@/components/shared/DataTable'
import { FormField } from '@/components/shared/FormField'
import { Modal } from '@/components/shared/Modal'
import { toast } from '@/components/ui/use-toast'
import { adminApi } from '@/lib/api'
import { serverMessage } from '@/lib/gstNotes'

type Group = 'Documents' | 'Batches' | 'Master codes'
interface Counter { key: string; group: Group; label: string; period: string | null; lastNumber: number; last: string | null; next: string }

/** Sets one counter (documents from Company rules → Document numbers, batches and master codes from here) */
export function EditCounter({ c, onClose }: { c: Pick<Counter, 'key' | 'label' | 'lastNumber' | 'last' | 'next'>; onClose: () => void }) {
  const qc = useQueryClient()
  const [v, setV] = useState(String(c.lastNumber))
  const n = Number(v)
  const ok = v !== '' && Number.isInteger(n) && n >= 0 && n !== c.lastNumber
  const save = useMutation({
    mutationFn: () => adminApi.setCounter(c.key, n),
    onSuccess: (r: { next: string }) => { void qc.invalidateQueries({ queryKey: ['counters'] }); void qc.invalidateQueries({ queryKey: ['company-rules'] }); toast({ title: 'Counter set', description: `The next one is ${r.next}` }); onClose() },
    onError: (e) => toast({ title: 'Not changed', description: serverMessage(e), variant: 'destructive' }),
  })
  return (
    <Modal open onOpenChange={(o) => { if (!o) onClose() }} title={`Counter: ${c.label}`}
      description={c.last ? `Last made: ${c.last} · next: ${c.next}` : `Nothing made yet · next: ${c.next}`} size="sm"
      footer={<>
        <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
        <Button type="button" disabled={!ok || save.isPending} onClick={() => save.mutate()}>{save.isPending ? 'Checking…' : 'Save'}</Button>
      </>}>
      <div className="space-y-3">
        <FormField label="Last number made" required
          hint={n < c.lastNumber ? `Setting it back: numbers ${n + 1} to ${c.lastNumber} will be given out again — allowed only if none of them exists any more.` : 'The next number is this + 1.'}>
          <Input aria-label="Last number made" type="number" min="0" step="1" value={v} onChange={(e) => setV(e.target.value)} />
        </FormField>
        <p className="rounded-md bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
          Example: a wrong purchase order 45 was deleted and 45 is the last one — set 44 so the next one is 45 again.
        </p>
      </div>
    </Modal>
  )
}

export function CountersCard() {
  const { data, isLoading, error, refetch } = useQuery<Counter[]>({ queryKey: ['counters'], queryFn: () => adminApi.getCounters() })
  // Document counters are set in Company rules → Document numbers (beside their format)
  const [group, setGroup] = useState<Group>('Batches')
  const [editing, setEditing] = useState<Counter | null>(null)
  const rows = useMemo(() => (data ?? []).filter((c) => c.group === group), [data, group])
  const count = (g: Group) => (data ?? []).filter((c) => c.group === g).length

  const columns: ColumnDef<Counter>[] = [
    {
      accessorKey: 'label', header: 'Counter',
      cell: ({ row: { original: c } }) => <div><p className="font-medium">{c.label}{c.period && <span className="text-muted-foreground"> · {c.period}</span>}</p></div>,
    },
    { accessorKey: 'last', header: 'Last made', cell: ({ row: { original: c } }) => (c.last ? <span className="font-mono text-sm">{c.last}</span> : <span className="text-xs text-muted-foreground">None yet</span>) },
    { accessorKey: 'next', header: 'Next', cell: ({ getValue }) => <span className="font-mono text-sm text-primary">{getValue() as string}</span> },
    { accessorKey: 'lastNumber', header: 'Count', cell: ({ getValue }) => <span className="tabular-nums">{getValue() as number}</span>, meta: { filterType: 'number' } },
    { id: 'edit', header: '', cell: ({ row: { original: c } }) => <Button type="button" variant="outline" size="sm" onClick={() => setEditing(c)}>Edit</Button> },
  ]

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base"><Hash className="h-4 w-4" />Auto counters</CardTitle>
        <CardDescription>
          Batch counts of each part and master codes: where each has reached. A wrong record deleted? Set its counter back —
          only past numbers that no longer exist, so no number is ever used twice. Document number counters are under
          Company rules → Document numbers.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <Tabs value={group} onValueChange={(v) => setGroup(v as Group)}>
          <TabsList>
            <TabsTrigger value="Batches">Batches ({count('Batches')})</TabsTrigger>
            <TabsTrigger value="Master codes">Master codes ({count('Master codes')})</TabsTrigger>
          </TabsList>
        </Tabs>
        <DataTable tableId={`admin-counters-${group}`} columns={columns} data={rows} isLoading={isLoading}
          error={error ? 'Could not load the counters.' : undefined} onRetry={() => { void refetch() }} searchable searchPlaceholder="Search counter…"
          emptyMessage={group === 'Batches' ? 'No batches made yet — each part gets its own count with its first batch.' : 'Nothing here yet.'} />
        {editing && <EditCounter c={editing} onClose={() => setEditing(null)} />}
      </CardContent>
    </Card>
  )
}
