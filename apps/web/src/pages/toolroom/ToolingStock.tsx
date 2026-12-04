import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ColumnDef } from '@tanstack/react-table'
import { AlertTriangle, Boxes, IndianRupee, MoreHorizontal, PackagePlus } from 'lucide-react'
import { DataTable } from '@/components/shared/DataTable'
import { FormField } from '@/components/shared/FormField'
import { JobCardCombobox } from '@/components/shared/JobCardCombobox'
import { KPICard } from '@/components/shared/KPICard'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { Modal } from '@/components/shared/Modal'
import { PageHeader } from '@/components/shared/PageHeader'
import { VendorCombobox } from '@/components/shared/VendorCombobox'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { toast } from '@/components/ui/use-toast'
import { usePermissions } from '@/hooks/usePermissions'
import { toolroomApi } from '@/lib/api'
import { formatCurrency, formatDate, formatDateTime } from '@/lib/utils'
import { EmployeeCombobox } from '@/components/shared/EmployeeCombobox'
import { moveText, onShelf, stockText, stockValue, usedCost, usedNotEntered } from '@/lib/toolingStock'
import { Link } from 'react-router-dom'

type Kind = 'tool' | 'insert'
export interface StockRow {
  kind: Kind
  id: string
  code: string
  name: string
  type: string | null
  make: string | null
  isConsumable: boolean
  /** True balance: below 0 = used before any stock was entered (shown as 0 + "N used, not entered") */
  qty: number
  /** Gone to use (issued and not back, operator changes), positive */
  used: number
  minQty: number
  maxQty: number | null
  location: string | null
  out: number
  low: boolean
  reorderQty: number | null
  price?: number | null
  lastCountAt: string | null
  // Tools — one code = one tool: where it is
  size?: string | null
  rejectedAt?: string | null
  rejectedReason?: string | null
  onMachine?: string | null
  usedAtMachines?: number
}
interface LedgerRow {
  id: string
  txnType: string
  qty: number
  balanceAfter: number
  reason: string | null
  challanNo: string | null
  createdAt: string
  jcNo: string | null
  employeeName: string | null
  vendorName: string | null
}
/** Today as yyyy-mm-dd in local time (a date box's value) */
const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10) }
type Action = 'receive' | 'issue' | 'count' | 'scrap' | 'settings' | 'history'

const TXN_LABEL: Record<string, string> = {
  OPENING: 'Opening', RECEIPT: 'Received', ISSUE: 'Issued / used', RETURN: 'Returned', ADJUSTMENT: 'Adjusted', COUNT: 'Counted', SCRAP: 'Rejected / scrapped',
}

/** Tool Room → Tooling Stock: every tool and insert, what is on the shelf, and every movement of it. */
/** Tool Room → Tool & insert stock: what is on the shelf. Usage at the machines and what people hold have their own pages. */
export default function ToolingStock() {
  const { can } = usePermissions()
  const canEdit = can('toolroom.edit')
  const [filter, setFilter] = useState<'all' | 'tool' | 'insert' | 'low' | 'used' | 'rejected'>('all')
  const [open, setOpen] = useState<{ row: StockRow; action: Action } | null>(null)

  const { data, isLoading, error, refetch } = useQuery<StockRow[]>({
    queryKey: ['tooling-stock'],
    queryFn: () => toolroomApi.getToolingStock(),
  })
  const rows = useMemo(() => data ?? [], [data])
  // Rejected tools stay listed under their own tab (used up — the tool room sees what went)
  // Used inserts: every insert with something used up (like the rejected tools, with what it cost)
  const shown = useMemo(() => rows.filter((r) => (filter === 'rejected' ? !!r.rejectedAt
    : filter === 'used' ? r.kind === 'insert' && r.used > 0
    : r.rejectedAt ? false
    : filter === 'all' ? true : filter === 'low' ? r.low : r.kind === filter)), [rows, filter])
  const lowCount = rows.filter((r) => r.low && !r.rejectedAt).length
  const rejectedCount = rows.filter((r) => r.rejectedAt).length
  const usedInsertCount = rows.filter((r) => r.kind === 'insert' && r.used > 0).length
  // The used / rejected tabs show what was used up and its cost instead of the shelf value
  const usedView = filter === 'used' || filter === 'rejected'
  const showPrice = rows.some((r) => r.price !== undefined)
  const value = rows.reduce((sum, r) => sum + (stockValue(r) ?? 0), 0)
  const noPrice = rows.filter((r) => !r.rejectedAt && r.price === null).length

  const columns: ColumnDef<StockRow>[] = [
    { accessorKey: 'code', header: 'Code', cell: ({ getValue }) => <span className="font-mono font-medium">{getValue() as string}</span> },
    { accessorKey: 'name', header: 'Name', cell: ({ row: { original: r } }) => <span>{r.name}{r.kind === 'tool' && r.size ? <span className="text-muted-foreground"> · {r.size}</span> : null}</span> },
    {
      id: 'kind', header: 'Kind', accessorFn: (r) => (r.kind === 'insert' ? 'Insert' : r.isConsumable ? 'Tool (used up)' : 'Tool (returned)'),
      cell: ({ row: { original: r } }) => (
        <div className="text-sm">
          <p>{r.kind === 'insert' ? 'Insert' : r.isConsumable ? 'Tool, used up' : 'Tool, returned'}</p>
          <p className="text-xs text-muted-foreground">{[r.type, r.make].filter(Boolean).join(' · ')}</p>
        </div>
      ),
    },
    {
      accessorKey: 'qty', header: 'In stock',
      cell: ({ row: { original: r } }) => r.kind === 'tool' ? (
        // One code = one tool: where it is now
        <div className="text-sm">
          {r.rejectedAt
            ? <Badge variant="outline" className="border-red-200 bg-red-50 text-red-800">Rejected {formatDate(r.rejectedAt)}</Badge>
            : r.onMachine
              ? <Badge variant="outline" className="border-sky-200 bg-sky-50 text-sky-800">On machine {r.onMachine}</Badge>
              : <Badge variant="outline" className="border-green-200 bg-green-50 text-green-800">In store</Badge>}
          {r.rejectedAt && r.rejectedReason && <p className="mt-0.5 text-xs text-muted-foreground">{r.rejectedReason}</p>}
          {!!r.usedAtMachines && <p className="mt-0.5 text-xs text-muted-foreground">{r.usedAtMachines} tool change{r.usedAtMachines === 1 ? '' : 's'}</p>}
        </div>
      ) : r.qty < 0 ? (
        // Usage always counts: used at the machines before any stock was entered — shelf 0, never a minus
        <div>
          <span className="font-semibold tabular-nums">0</span>
          <p className="text-xs text-amber-700">{usedNotEntered(r.qty)} used, not entered</p>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className={`font-semibold tabular-nums ${r.low ? 'text-destructive' : ''}`}>{r.qty}</span>
          {r.low && <Badge variant="destructive" className="px-1.5 py-0 text-xs"><AlertTriangle className="mr-1 h-3 w-3" />Low</Badge>}
          {r.out > 0 && <span className="text-xs text-muted-foreground">{r.out} out</span>}
        </div>
      ),
    },
    {
      accessorKey: 'used', header: 'Used', meta: { filterType: 'number' },
      cell: ({ row: { original: r } }) => (r.used > 0 ? <span className="tabular-nums">{r.used}</span> : <span className="text-muted-foreground">—</span>),
    },
    { id: 'minMax', header: 'Min / Max', accessorFn: (r) => `${r.minQty} / ${r.maxQty ?? '—'}`, cell: ({ getValue }) => <span className="tabular-nums">{getValue() as string}</span> },
    { id: 'order', header: 'Order', accessorFn: (r) => r.reorderQty ?? 0, cell: ({ row: { original: r } }) => (r.reorderQty ? <b className="tabular-nums">{r.reorderQty}</b> : <span className="text-muted-foreground">—</span>) },
    { accessorKey: 'location', header: 'Bin', cell: ({ getValue }) => (getValue() as string) || <span className="text-muted-foreground">—</span> },
    { id: 'counted', header: 'Last count', accessorFn: (r) => r.lastCountAt ?? '', cell: ({ row: { original: r } }) => (r.lastCountAt ? <span className="text-xs">{formatDate(r.lastCountAt)}</span> : <span className="text-xs text-muted-foreground">Never</span>) },
    ...(showPrice && usedView ? [{
      id: 'usedCost', header: 'Cost used', accessorFn: (r: StockRow) => usedCost(r) ?? -1,
      cell: ({ row: { original: r } }: { row: { original: StockRow } }) => {
        const v = usedCost(r)
        return v === null
          ? <span className="text-xs text-amber-700">No price</span>
          : <div><span className="font-medium tabular-nums">{formatCurrency(v)}</span>{r.price != null && r.kind === 'insert' && <p className="text-xs text-muted-foreground">{r.used} × {formatCurrency(r.price)}</p>}</div>
      },
    } as ColumnDef<StockRow>] : []),
    ...(showPrice && !usedView ? [{
      id: 'value', header: 'Value', accessorFn: (r: StockRow) => stockValue(r) ?? -1,
      cell: ({ row: { original: r } }: { row: { original: StockRow } }) => {
        const v = stockValue(r)
        return v === null
          ? <span className="text-xs text-amber-700">No price</span>
          : <div><span className="tabular-nums">{formatCurrency(v)}</span>{r.price != null && <p className="text-xs text-muted-foreground">{formatCurrency(r.price)} each</p>}</div>
      },
    } as ColumnDef<StockRow>] : []),
    {
      id: 'actions', header: '',
      cell: ({ row: { original: r } }) => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" aria-label={`Actions for ${r.code}`}><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {canEdit && <DropdownMenuItem onClick={() => setOpen({ row: r, action: 'receive' })}>Receive</DropdownMenuItem>}
            {canEdit && <DropdownMenuItem disabled={!!r.rejectedAt} onClick={() => setOpen({ row: r, action: 'issue' })}>Issue</DropdownMenuItem>}
            {canEdit && <DropdownMenuItem onClick={() => setOpen({ row: r, action: 'count' })}>Stock count</DropdownMenuItem>}
            {canEdit && <DropdownMenuItem onClick={() => setOpen({ row: r, action: 'scrap' })}>Scrap (bad spares)</DropdownMenuItem>}
            {canEdit && <DropdownMenuItem onClick={() => setOpen({ row: r, action: 'settings' })}>Min, max and bin</DropdownMenuItem>}
            <DropdownMenuItem onClick={() => setOpen({ row: r, action: 'history' })}>History</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
  ]

  return (
    <div className="space-y-6">
      <PageHeader title="Tool & insert stock" description="What is on the shelf. Receive what you buy, count the shelf, write off bad spares. What the operators used is under Usage at machines."
        breadcrumbs={[{ label: 'Tool Room' }, { label: 'Tool & insert stock' }]} />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <KPICard title="Tools and inserts" value={rows.length} icon={Boxes} color="blue" />
        <KPICard title="At or below minimum" value={lowCount} icon={AlertTriangle} color="red" />
        {showPrice && <KPICard title="Stock value" value={formatCurrency(value)} icon={IndianRupee} color="green"
          description={noPrice ? `At the master price · ${noPrice} without a price (Master → Tools / Inserts)` : 'At the price on the master · tools until rejected'} />}
      </div>
      <Tabs value={filter} onValueChange={(v) => setFilter(v as typeof filter)}>
        <TabsList className="h-auto flex-wrap justify-start">
          <TabsTrigger value="all">All ({rows.length})</TabsTrigger>
          <TabsTrigger value="tool">Tools ({rows.filter((r) => r.kind === 'tool').length})</TabsTrigger>
          <TabsTrigger value="insert">Inserts ({rows.filter((r) => r.kind === 'insert').length})</TabsTrigger>
          <TabsTrigger value="low">Low ({lowCount})</TabsTrigger>
          {usedInsertCount > 0 && <TabsTrigger value="used">Used inserts ({usedInsertCount})</TabsTrigger>}
          {rejectedCount > 0 && <TabsTrigger value="rejected">Rejected tools ({rejectedCount})</TabsTrigger>}
        </TabsList>
      </Tabs>
      {usedView && (
        <p className="rounded-md bg-muted/50 px-3 py-2 text-sm text-muted-foreground">
          {showPrice && <>Cost used here: <b className="text-foreground">{formatCurrency(shown.reduce((t, r) => t + (usedCost(r) ?? 0), 0))}</b> (all time, master price). </>}
          By item, operator, machine or date: <Link to="/toolroom/consumption" className="font-medium text-primary underline-offset-2 hover:underline">Tooling consumption</Link>.
        </p>
      )}
      <DataTable
        tableId="toolroom-tooling-stock"
        columns={columns}
        data={shown}
        isLoading={isLoading}
        error={error ? 'Could not load the tooling stock.' : undefined}
        onRetry={() => { void refetch() }}
        searchable
        searchPlaceholder="Search code or name..."
        emptyMessage="Nothing here. Add tools and inserts in Master Data first."
      />
      {open?.action === 'receive' && <ReceiveDialog row={open.row} onClose={() => setOpen(null)} />}
      {open?.action === 'issue' && <IssueDialog row={open.row} onClose={() => setOpen(null)} />}
      {open?.action === 'count' && <CountDialog row={open.row} onClose={() => setOpen(null)} />}
      {open?.action === 'scrap' && <ScrapDialog row={open.row} onClose={() => setOpen(null)} />}
      {open?.action === 'settings' && <SettingsDialog row={open.row} onClose={() => setOpen(null)} />}
      {open?.action === 'history' && <HistoryDialog row={open.row} onClose={() => setOpen(null)} />}
    </div>
  )
}

/** Saves, refreshes every screen showing this stock, says so, closes. */
const useStockAction = (title: string, onClose: () => void, run: () => Promise<unknown>) => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: run,
    onSuccess: () => {
      for (const k of ['tooling-stock', 'tooling-ledger', 'tool-issues', 'toolroom-tools', 'cutting-inserts', 'tools']) qc.invalidateQueries({ queryKey: [k] })
      toast({ title })
      onClose()
    },
    onError: (e: { response?: { data?: { message?: string } } }) => toast({ title: 'Not saved', description: e?.response?.data?.message, variant: 'destructive' }),
  })
}

function Dialog({ row, title, onClose, action, disabled, onSave, children }: {
  row: StockRow; title: string; onClose: () => void; action: string; disabled: boolean; onSave: () => void; children: React.ReactNode
}) {
  return (
    <Modal
      open
      onOpenChange={(o) => { if (!o) onClose() }}
      title={`${title}: ${row.code}`}
      description={`${row.name} · ${stockText(row.qty)}`}
      size="md"
      footer={<>
        <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
        <Button type="button" disabled={disabled} onClick={onSave}>{action}</Button>
      </>}
    >
      <div className="space-y-3">{children}</div>
    </Modal>
  )
}

export function ReceiveDialog({ row, onClose }: { row: StockRow; onClose: () => void }) {
  const [f, setF] = useState({ qty: '', vendorId: '', challanNo: '', unitPrice: '', notes: '', receivedBy: '', date: today() })
  const save = useStockAction(`Received ${f.qty} of ${row.code}`, onClose, () => toolroomApi.receiveTooling(row.kind, row.id, {
    ...f, vendorId: f.vendorId || null, receivedBy: f.receivedBy || null, date: f.date || null,
  }))
  return (
    <Dialog row={row} title="Receive" action="Receive" onClose={onClose} disabled={save.isPending || !(Number(f.qty) >= 1)} onSave={() => save.mutate()}>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <FormField label="Quantity" required><Input aria-label="Quantity received" type="number" min="1" step="1" value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value })} /></FormField>
        <FormField label="Date" hint="When it came in"><Input aria-label="Date received" type="date" max={today()} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></FormField>
      </div>
      <FormField label="Received / bought by" hint="The person who brought it in">
        <EmployeeCombobox value={f.receivedBy} onChange={(v) => setF({ ...f, receivedBy: v })} placeholder="Pick the person" />
      </FormField>
      <FormField label="Vendor"><VendorCombobox addNew value={f.vendorId} onChange={(v: string) => setF({ ...f, vendorId: v })} /></FormField>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <FormField label="Challan No."><Input value={f.challanNo} onChange={(e) => setF({ ...f, challanNo: e.target.value })} /></FormField>
        {row.price !== undefined && (
          <FormField label="Price paid (₹ each)" hint="Kept in the history. Quotes keep using the price on the master."><Input type="number" min="0" step="0.01" value={f.unitPrice} onChange={(e) => setF({ ...f, unitPrice: e.target.value })} /></FormField>
        )}
      </div>
      <FormField label="Notes" hint="For stock already on the shelf, write Opening stock."><Input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></FormField>
    </Dialog>
  )
}

export function IssueDialog({ row, onClose }: { row: StockRow; onClose: () => void }) {
  const [f, setF] = useState({ qty: '1', issuedTo: '', jobCardId: '', notes: '', date: today() })
  const save = useStockAction(`Issued ${f.qty} of ${row.code}`, onClose, () => toolroomApi.issueTooling(row.kind, row.id, { ...f, jobCardId: f.jobCardId || null, date: f.date || null }))
  const qty = Number(f.qty)
  return (
    <Dialog row={row} title="Issue" action="Issue" onClose={onClose} disabled={save.isPending || !(qty >= 1) || !f.issuedTo} onSave={() => save.mutate()}>
      <p className="rounded-md bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
        {row.kind === 'tool' && !row.isConsumable ? 'A reusable tool: it stays out until it is returned under Tool Crib → Issued.'
          : row.kind === 'insert' ? 'Records who holds them in the Insert issue register. The stock comes off when the operator books the insert change at the machine.'
          : 'Used up when issued: it does not come back to stock.'}
      </p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <FormField label="Quantity" required hint={row.kind === 'tool' && qty > onShelf(row.qty) ? 'More than the entered stock — counted as used, not entered' : undefined}><Input aria-label="Quantity issued" type="number" min="1" step="1" value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value })} /></FormField>
        <FormField label="Issued to" required>
          <EmployeeCombobox addNew value={f.issuedTo} onChange={(v) => setF({ ...f, issuedTo: v })} placeholder="Pick the operator" />
        </FormField>
      </div>
      {row.kind === 'insert' && <FormField label="Date" hint="When it was issued"><Input aria-label="Date issued" type="date" max={today()} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></FormField>}
      <FormField label="Job card" hint="Ties the tooling to a job"><JobCardCombobox value={f.jobCardId} onChange={(v) => setF({ ...f, jobCardId: v })} /></FormField>
      <FormField label="Notes"><Input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></FormField>
    </Dialog>
  )
}

/** Spares found bad on the shelf (never fitted): written off. Inserts / tools worn or broken on a machine are booked
 *  by the operator's Corner / Insert / Tool change instead. */
export function ScrapDialog({ row, onClose }: { row: StockRow; onClose: () => void }) {
  const [qty, setQty] = useState('1')
  const [reason, setReason] = useState('')
  const save = useStockAction(`${row.code} written off`, onClose, () => toolroomApi.scrapTooling(row.kind, row.id, { qty: Number(qty), reason: reason.trim() }))
  const n = Number(qty)
  return (
    <Dialog row={row} title="Scrap bad spares" action="Write off" onClose={onClose} disabled={save.isPending || !(n >= 1) || n > onShelf(row.qty) || !reason.trim()} onSave={() => save.mutate()}>
      <FormField label="How many" required hint={`${onShelf(row.qty)} on the shelf`}><Input aria-label="How many to write off" type="number" min="1" max={onShelf(row.qty)} step="1" value={qty} onChange={(e) => setQty(e.target.value)} /></FormField>
      <FormField label="Why" required hint="Worn or broken on a machine is booked by the operator (Corner / Insert / Tool change)"><Input aria-label="Why" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Damaged on arrival, dropped, wrong grade" /></FormField>
    </Dialog>
  )
}

export function CountDialog({ row, onClose }: { row: StockRow; onClose: () => void }) {
  const [counted, setCounted] = useState(String(onShelf(row.qty)))
  const [reason, setReason] = useState('')
  const save = useStockAction(`${row.code} counted`, onClose, () => toolroomApi.countTooling(row.kind, row.id, { countedQty: counted, reason }))
  const diff = Number(counted) - onShelf(row.qty)
  return (
    <Dialog row={row} title="Stock count" action="Save count" onClose={onClose} disabled={save.isPending || counted === '' || Number(counted) < 0 || !reason.trim()} onSave={() => save.mutate()}>
      <FormField label="Counted on the shelf" required hint={diff ? `${diff > 0 ? `${diff} more` : `${-diff} fewer`} than the system` : 'Matches the system'}><Input aria-label="Counted on the shelf" type="number" min="0" step="1" value={counted} onChange={(e) => setCounted(e.target.value)} /></FormField>
      <FormField label="Reason" required><Input aria-label="Reason for the count" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Monthly count, or Opening stock" /></FormField>
    </Dialog>
  )
}

export function SettingsDialog({ row, onClose }: { row: StockRow; onClose: () => void }) {
  const [f, setF] = useState({ minQty: String(row.minQty), maxQty: row.maxQty === null ? '' : String(row.maxQty), location: row.location ?? '' })
  const save = useStockAction('Stock settings saved', onClose, () => toolroomApi.saveToolingSettings(row.kind, row.id, f))
  const bad = f.maxQty !== '' && Number(f.maxQty) < Number(f.minQty)
  return (
    <Dialog row={row} title="Min, max and bin" action="Save" onClose={onClose} disabled={save.isPending || f.minQty === '' || bad} onSave={() => save.mutate()}>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <FormField label="Minimum (reorder point)" required hint="Warns at or below this. 0 = no warning"><Input aria-label="Minimum" type="number" min="0" step="1" value={f.minQty} onChange={(e) => setF({ ...f, minQty: e.target.value })} /></FormField>
        <FormField label="Maximum (order up to)" error={bad ? 'Cannot be below the minimum' : undefined} hint="Gives the suggested order quantity"><Input aria-label="Maximum" type="number" min="0" step="1" value={f.maxQty} onChange={(e) => setF({ ...f, maxQty: e.target.value })} /></FormField>
      </div>
      <FormField label="Bin / location"><Input aria-label="Bin" value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })} placeholder="e.g. A-12" /></FormField>
    </Dialog>
  )
}

export function HistoryDialog({ row, onClose }: { row: StockRow; onClose: () => void }) {
  const { data, isLoading } = useQuery<LedgerRow[]>({
    queryKey: ['tooling-ledger', row.kind, row.id],
    queryFn: () => toolroomApi.getToolingLedger(row.kind, row.id),
  })
  return (
    <Modal open onOpenChange={(o) => { if (!o) onClose() }} title={`History: ${row.code}`} description={`${row.name} · ${stockText(row.qty)}`} size="xl">
      {isLoading ? <MachineLoader label="Loading history..." size="sm" /> : !data?.length ? (
        <p className="flex items-center justify-center gap-2 p-8 text-sm text-muted-foreground"><PackagePlus className="h-4 w-4" />Nothing has moved yet.</p>
      ) : (
        <ul className="divide-y rounded-lg border text-sm">
          {data.map((l) => (
            <li key={l.id} className="grid grid-cols-[6.5rem_4rem_3rem_minmax(0,1fr)] items-start gap-2 px-3 py-2">
              <span className="font-medium">{TXN_LABEL[l.txnType] ?? l.txnType}</span>
              <span className={`text-right tabular-nums ${l.qty < 0 ? 'text-red-700' : l.qty > 0 ? 'text-green-700' : 'text-muted-foreground'}`}>{moveText(l.qty)}</span>
              <span className="text-right tabular-nums text-muted-foreground">= {onShelf(l.balanceAfter)}</span>
              <span className="min-w-0 text-xs text-muted-foreground">
                {formatDateTime(l.createdAt)}
                {[l.employeeName, l.jcNo, l.vendorName, l.challanNo, l.reason, l.balanceAfter < 0 ? `${usedNotEntered(l.balanceAfter)} used, not entered` : null].filter(Boolean).map((t) => ` · ${t}`).join('')}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  )
}
