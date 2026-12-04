// Tool Room → Insert issues: the crib's issue register — who holds how many inserts, and what they hand back (good
// ones, used ones for scrap). It does not move the stock: an insert comes off the shelf when the operator books the
// insert change at the machine, so it is counted once. A line stays open until everything issued is accounted for.
import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ColumnDef } from '@tanstack/react-table'
import { PackageMinus, Trash2, Undo2, Users } from 'lucide-react'
import { DataTable } from '@/components/shared/DataTable'
import { EmployeeCombobox } from '@/components/shared/EmployeeCombobox'
import { FormField } from '@/components/shared/FormField'
import { InsertCombobox } from '@/components/shared/InsertCombobox'
import { JobCardCombobox } from '@/components/shared/JobCardCombobox'
import { KPICard } from '@/components/shared/KPICard'
import { Modal } from '@/components/shared/Modal'
import { PageHeader } from '@/components/shared/PageHeader'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'
import { usePermissions } from '@/hooks/usePermissions'
import { toolroomApi } from '@/lib/api'
import { cn, formatDate } from '@/lib/utils'

interface IssueRow {
  id: string; insertId: string; insertCode: string; insertName: string; size: string | null; material: string | null; make: string | null
  qty: number; issuedAt: string; notes: string | null; jcNo: string | null; issuedToName: string; issuedToCode: string
  goodReturned: number; scrapReturned: number; pending: number; returnedAt: string | null; receivedByName: string | null; returnNotes: string | null
}
type Status = 'open' | 'all'
const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10) }
const apiErr = (e: unknown) => (e as { response?: { data?: { message?: string } } })?.response?.data?.message

/** embedded: a tab of Tool Room → Tooling (its button above the cards, no page header) */
export default function InsertIssues({ embedded = false }: { embedded?: boolean } = {}) {
  const { can } = usePermissions()
  const canEdit = can('toolroom.edit')
  const [status, setStatus] = useState<Status>('open')
  const [issuing, setIssuing] = useState(false)
  const [returning, setReturning] = useState<IssueRow | null>(null)
  const list = useQuery<IssueRow[]>({
    queryKey: ['insert-issues', status],
    queryFn: () => toolroomApi.getInsertIssues({ status: status === 'open' ? 'open' : undefined }),
  })
  const rows = list.data ?? []
  const sum = useMemo(() => ({
    out: rows.reduce((s, r) => s + r.pending, 0),
    people: new Set(rows.filter((r) => r.pending > 0).map((r) => r.issuedToCode)).size,
    good: rows.reduce((s, r) => s + r.goodReturned, 0),
    scrap: rows.reduce((s, r) => s + r.scrapReturned, 0),
  }), [rows])

  const cols: ColumnDef<IssueRow>[] = [
    { accessorKey: 'issuedAt', header: 'Issued', cell: ({ getValue }) => <span className="whitespace-nowrap text-sm">{formatDate(getValue() as string)}</span>, meta: { filterType: 'date' } },
    { accessorKey: 'insertCode', header: 'Insert', cell: ({ row }) => (
      <div className="min-w-0">
        <p className="whitespace-nowrap text-sm font-semibold">{row.original.insertName}</p>
        <p className="truncate text-xs text-muted-foreground">{[row.original.material, row.original.make, row.original.insertCode].filter(Boolean).join(' · ')}</p>
      </div>) },
    { accessorKey: 'qty', header: 'Issued', cell: ({ getValue }) => <b className="tabular-nums">{getValue() as number}</b>, meta: { filterType: 'number' } },
    { accessorKey: 'issuedToName', header: 'Issued to', cell: ({ row }) => <span className="whitespace-nowrap">{row.original.issuedToName}<span className="text-xs text-muted-foreground"> · {row.original.issuedToCode}</span></span>, meta: { filterType: 'select' } },
    { accessorKey: 'goodReturned', header: 'Good back', cell: ({ getValue }) => <span className="tabular-nums text-green-700">{(getValue() as number) || '—'}</span> },
    { accessorKey: 'scrapReturned', header: 'Scrap back', cell: ({ getValue }) => <span className="tabular-nums text-amber-700">{(getValue() as number) || '—'}</span> },
    { accessorKey: 'pending', header: 'Still out', cell: ({ getValue }) => { const n = getValue() as number; return n > 0 ? <Badge variant="outline" className="border-red-200 bg-red-50 text-red-800">{n} out</Badge> : <Badge variant="outline" className="border-green-200 bg-green-50 text-green-800">All back</Badge> } },
    { id: 'received', header: 'Received by', accessorFn: (r) => r.receivedByName ?? '', cell: ({ row }) => row.original.returnedAt
      ? <span className="whitespace-nowrap text-xs">{row.original.receivedByName ?? '—'} · {formatDate(row.original.returnedAt)}</span>
      : <span className="text-muted-foreground">—</span> },
    { id: 'note', header: 'Note / job', accessorFn: (r) => [r.jcNo, r.notes, r.returnNotes].filter(Boolean).join(' · '), cell: ({ getValue }) => <span className="text-xs text-muted-foreground">{(getValue() as string) || '—'}</span> },
    { id: 'act', header: '', enableSorting: false, cell: ({ row }) => canEdit && row.original.pending > 0
      ? <Button size="sm" variant="outline" className="whitespace-nowrap" onClick={() => setReturning(row.original)}><Undo2 className="mr-1.5 h-3.5 w-3.5" />Receive back</Button>
      : null },
  ]

  return (
    <div className="space-y-4">
      {embedded
        ? canEdit && <div className="flex justify-end"><Button onClick={() => setIssuing(true)}><PackageMinus className="mr-2 h-4 w-4" />Issue inserts</Button></div>
        : <PageHeader title="Insert issues" description="Inserts issued to people, and the good / used ones they handed back"
          breadcrumbs={[{ label: 'Tool Room' }, { label: 'Insert issues' }]}
          actions={canEdit ? <Button onClick={() => setIssuing(true)}><PackageMinus className="mr-2 h-4 w-4" />Issue inserts</Button> : undefined} />}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <KPICard title="Still out" value={sum.out} unit="pcs" icon={PackageMinus} color="red" />
        <KPICard title="People holding" value={sum.people} icon={Users} />
        <KPICard title="Good back" value={sum.good} unit="pcs" icon={Undo2} color="green" />
        <KPICard title="Scrap handed in" value={sum.scrap} unit="pcs" icon={Trash2} color="orange" />
      </div>

      <div className="flex rounded-md border p-0.5 text-sm w-fit" role="group" aria-label="Which issues">
        {([['open', 'Still out'], ['all', 'All']] as const).map(([k, l]) => (
          <button key={k} type="button" aria-pressed={status === k} onClick={() => setStatus(k)}
            className={cn('rounded px-3 py-1', status === k ? 'bg-primary text-primary-foreground' : 'hover:bg-muted')}>{l}</button>
        ))}
      </div>

      <DataTable tableId="insert-issues" columns={cols} data={rows} isLoading={list.isLoading} searchable
        error={list.error ? 'Could not load the issues' : undefined} onRetry={() => void list.refetch()}
        emptyMessage={status === 'open' ? 'Nobody holds issued inserts — everything is back.' : 'No inserts issued yet. Use Issue inserts above.'} />

      {issuing && <IssueDialog onClose={() => setIssuing(false)} />}
      {returning && <ReturnDialog row={returning} onClose={() => setReturning(null)} />}
    </div>
  )
}

const useRefresh = () => {
  const qc = useQueryClient()
  return () => { for (const k of ['insert-issues', 'tooling-stock', 'tooling-ledger', 'tooling-usage', 'cutting-inserts', 'inserts-combo']) qc.invalidateQueries({ queryKey: [k] }) }
}

function IssueDialog({ onClose }: { onClose: () => void }) {
  const refresh = useRefresh()
  const [f, setF] = useState({ insertId: '', qty: '', issuedTo: '', date: today(), jobCardId: '', notes: '' })
  const save = useMutation({
    mutationFn: () => toolroomApi.issueTooling('insert', f.insertId, { qty: Number(f.qty), issuedTo: f.issuedTo, date: f.date || null, jobCardId: f.jobCardId || null, notes: f.notes || null }),
    onSuccess: () => { refresh(); toast({ title: `Issued ${f.qty}` }); onClose() },
    onError: (e) => toast({ title: 'Not issued', description: apiErr(e), variant: 'destructive' }),
  })
  const ok = f.insertId && Number(f.qty) >= 1 && f.issuedTo
  return (
    <Modal open onOpenChange={(o) => { if (!o) onClose() }} title="Issue inserts" description="Records who holds them. The stock comes off when the operator changes the insert at the machine." size="md"
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={!ok || save.isPending} onClick={() => save.mutate()}>{save.isPending ? 'Saving…' : 'Issue'}</Button></>}>
      <div className="space-y-3">
        <FormField label="Insert" required><InsertCombobox value={f.insertId} onChange={(v) => setF({ ...f, insertId: v })} /></FormField>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <FormField label="Quantity" required><Input type="number" min="1" step="1" value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value })} /></FormField>
          <FormField label="Date"><Input type="date" max={today()} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></FormField>
        </div>
        <FormField label="Issued to" required><EmployeeCombobox addNew value={f.issuedTo} onChange={(v) => setF({ ...f, issuedTo: v })} placeholder="Pick the person" /></FormField>
        <FormField label="Job card" hint="Optional"><JobCardCombobox value={f.jobCardId} onChange={(v) => setF({ ...f, jobCardId: v })} /></FormField>
        <FormField label="Note"><Input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></FormField>
      </div>
    </Modal>
  )
}

function ReturnDialog({ row, onClose }: { row: IssueRow; onClose: () => void }) {
  const refresh = useRefresh()
  const [f, setF] = useState({ good: '', scrap: String(row.pending), receivedBy: '', date: today(), notes: '' })
  const good = Number(f.good) || 0
  const scrap = Number(f.scrap) || 0
  const left = row.pending - good - scrap
  const save = useMutation({
    mutationFn: () => toolroomApi.returnInsertIssue(row.id, { goodQty: good, scrapQty: scrap, receivedBy: f.receivedBy || null, date: f.date || null, notes: f.notes || null }),
    onSuccess: () => { refresh(); toast({ title: left > 0 ? `Saved — ${left} still out` : 'Saved — all back' }); onClose() },
    onError: (e) => toast({ title: 'Not saved', description: apiErr(e), variant: 'destructive' }),
  })
  return (
    <Modal open onOpenChange={(o) => { if (!o) onClose() }} title={`Receive back: ${row.insertName}`}
      description={`${row.issuedToName} · issued ${row.qty} on ${formatDate(row.issuedAt)} · ${row.pending} still out`} size="md"
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={good + scrap < 1 || left < 0 || save.isPending} onClick={() => save.mutate()}>{save.isPending ? 'Saving…' : 'Save'}</Button></>}>
      <div className="space-y-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <FormField label="Good (unused)" hint="Not fitted / still usable"><Input type="number" min="0" step="1" value={f.good} onChange={(e) => setF({ ...f, good: e.target.value })} /></FormField>
          <FormField label="Used, handed in for scrap" hint="Worn out"><Input type="number" min="0" step="1" value={f.scrap} onChange={(e) => setF({ ...f, scrap: e.target.value })} /></FormField>
        </div>
        <p className={cn('rounded-md px-3 py-2 text-sm', left < 0 ? 'bg-red-50 text-red-800' : left > 0 ? 'bg-amber-50 text-amber-800' : 'bg-green-50 text-green-800')}>
          {left < 0 ? `Only ${row.pending} are out — that is ${-left} too many.` : left > 0 ? `${left} will still be out with ${row.issuedToName}.` : 'Everything issued is accounted for.'}
        </p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <FormField label="Received by"><EmployeeCombobox value={f.receivedBy} onChange={(v) => setF({ ...f, receivedBy: v })} placeholder="Who took them" /></FormField>
          <FormField label="Date"><Input type="date" max={today()} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></FormField>
        </div>
        <FormField label="Note"><Input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></FormField>
      </div>
    </Modal>
  )
}
