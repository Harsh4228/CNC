import { usePermanentDelete } from '@/components/shared/PermanentDelete'
// Stores → Material Requests: what the shop floor asked for. Check it, change the material / quantity / lot if
// needed and Issue (the stock comes out of the lot now), or Reject with a reason the operator sees.
import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { format, formatDistanceToNow } from 'date-fns'
import { AlertTriangle, CheckCircle2, ClipboardList, Search, XCircle } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { Modal } from '@/components/shared/Modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/components/ui/use-toast'
import { storesApi } from '@/lib/api'
import { cn, isPieceUnit } from '@/lib/utils'
import { usePermissions } from '@/hooks/usePermissions'
import { errMsg } from '@/components/shopfloor/task/taskUi'
import { RequestStatusPill, STATUS_UI, StockText, qtyText } from '@/components/stores/materialRequestUi'
import { reasonLabel, type MaterialRequest, type MaterialRequestStatus, type RequestMaterialOption } from '@/types/materialRequests'

type Filter = MaterialRequestStatus | 'ALL'
const TABS: { key: Filter; label: string }[] = [
  { key: 'PENDING', label: 'Pending' },
  { key: 'ISSUED', label: 'Issued' },
  { key: 'REJECTED', label: 'Rejected' },
  { key: 'CANCELLED', label: 'Cancelled' },
  { key: 'ALL', label: 'All' },
]

type LotRow = { id: string; lotNo: string; qtyAvailable: string; unit: string; storageLocation: string | null; isExpired?: boolean }

export default function MaterialRequests() {
  const { can } = usePermissions()
  const canDecide = can('stores.requests')
  const [filter, setFilter] = useState<Filter>('PENDING')
  const [search, setSearch] = useState('')
  const [issueFor, setIssueFor] = useState<MaterialRequest | null>(null)
  const [rejectFor, setRejectFor] = useState<MaterialRequest | null>(null)

  const { data: summary } = useQuery({
    queryKey: ['material-request-summary', 'all'],
    queryFn: () => storesApi.getMaterialRequestSummary(),
    refetchInterval: 20_000,
  })
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['material-requests', 'all', filter, search],
    queryFn: () => storesApi.getMaterialRequests({ status: filter === 'ALL' ? undefined : filter, search: search || undefined, pageSize: 200 }),
    refetchInterval: 20_000,
  })
  const rows: MaterialRequest[] = data?.items ?? []
  const del = usePermanentDelete<MaterialRequest>('material-requests', { document: true })
  const count = (f: Filter) => !summary ? null : f === 'ALL' ? Object.values(summary).reduce((a, b) => a + b, 0) : summary[f]

  return (
    <div className="space-y-5">
      <PageHeader title="Material Requests" description="Material the shop floor asked for — issue it (stock is deducted) or reject it with a reason." />

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap gap-1.5">
          {TABS.map((t) => {
            const n = count(t.key)
            return (
              <button key={t.key} type="button" onClick={() => setFilter(t.key)}
                className={cn('inline-flex h-9 items-center gap-2 rounded-lg border px-3 text-sm font-medium transition-colors',
                  filter === t.key ? 'border-primary bg-primary text-primary-foreground' : 'bg-white hover:bg-slate-50')}>
                {t.label}
                {n !== null && (
                  <span className={cn('rounded-full px-1.5 text-xs tabular-nums',
                    filter === t.key ? 'bg-white/20' : t.key === 'PENDING' && n > 0 ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-600')}>{n}</span>
                )}
              </button>
            )
          })}
        </div>
        <div className="relative w-full lg:w-80">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Request no, material, WO, operator…" className="pl-9" />
        </div>
      </div>
      {del.button && <div className="flex justify-end">{del.button}</div>}

      {isLoading ? <MachineLoader label="Loading requests..." />
        : isError && !data ? (
          <div className="flex items-center justify-between rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">
            Could not load the requests. <Button variant="outline" size="sm" onClick={() => void refetch()}>Try again</Button>
          </div>
        ) : rows.length === 0 ? (
          <div className="rounded-xl border bg-white p-12 text-center">
            <ClipboardList className="mx-auto mb-3 h-12 w-12 text-slate-300" />
            <p className="font-semibold">{filter === 'PENDING' ? 'No pending requests' : 'Nothing here'}</p>
            <p className="mt-1 text-sm text-muted-foreground">
              {filter === 'PENDING' ? 'When an operator asks for material from the shop floor, it shows up here.' : 'No requests match.'}
            </p>
          </div>
        ) : (
          <div className="grid gap-3 xl:grid-cols-2">
            {rows.map((r) => {
              const row = <RequestRow key={r.id} r={r} canDecide={canDecide} onIssue={() => setIssueFor(r)} onReject={() => setRejectFor(r)} />
              return del.button ? (
                <div key={r.id} className="flex items-start gap-2">
                  <input type="checkbox" className="mt-5 h-4 w-4 shrink-0" aria-label={`Select ${r.requestNo}`}
                    checked={del.selection.isSelected(r.id)} onChange={() => del.selection.toggle(r)} />
                  <div className="min-w-0 flex-1">{row}</div>
                </div>
              ) : row
            })}
          </div>
        )}

      {del.dialog}
      {issueFor && <IssueDialog request={issueFor} onClose={() => setIssueFor(null)} />}
      {rejectFor && <RejectDialog request={rejectFor} onClose={() => setRejectFor(null)} />}
    </div>
  )
}

function RequestRow({ r, canDecide, onIssue, onReject }: { r: MaterialRequest; canDecide: boolean; onIssue: () => void; onReject: () => void }) {
  const pending = r.status === 'PENDING'
  const available = Number(r.available)
  const short = pending && available < Number(r.qtyRequested)
  return (
    <div className={cn('flex flex-col rounded-xl border border-l-4 bg-white p-4 shadow-sm', STATUS_UI[r.status].bar)}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            <span className="font-mono font-semibold text-foreground">{r.requestNo}</span>
            <span title={format(new Date(r.requestedAt), 'dd MMM yyyy HH:mm')}>{formatDistanceToNow(new Date(r.requestedAt), { addSuffix: true })}</span>
          </p>
          <p className="mt-1 truncate text-base font-bold">{r.material.name} <span className="font-mono text-xs font-normal text-muted-foreground">{r.material.code}</span></p>
        </div>
        <RequestStatusPill status={r.status} />
      </div>

      <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-4">
        <Fact label="Asked">{qtyText(r.qtyRequested, r.material.unit)}</Fact>
        <Fact label="In stock"><StockText available={r.available} need={Number(r.qtyRequested)} unit={r.material.unit} /></Fact>
        <Fact label="Reason">{reasonLabel(r.reason)}</Fact>
        <Fact label="By">{r.requestedBy ?? '—'}</Fact>
        <Fact label="Job" className="col-span-2 sm:col-span-4">
          <span className="font-mono font-semibold">{r.woNo}</span> · {r.itemName ?? r.itemCode} · Op {r.sequence} {r.operationName ?? ''}
          {r.machineCode && <> · <span className="font-mono">{r.machineCode}</span></>}
          {r.taskNo && <span className="text-muted-foreground"> · {r.taskNo}</span>}
        </Fact>
      </div>

      {r.notes && <p className="mt-2 rounded-md bg-slate-50 px-3 py-2 text-sm italic text-slate-600">“{r.notes}”</p>}
      {r.status === 'ISSUED' && (
        <p className="mt-2 rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
          Issued <b>{qtyText(r.qtyIssued, r.issuedMaterial?.unit ?? r.material.unit)}</b>
          {r.issuedMaterial && r.issuedMaterial.id !== r.material.id && <> of <b>{r.issuedMaterial.name}</b></>}
          {r.lotNo && <> from lot <span className="font-mono">{r.lotNo}</span></>}
          {r.decidedBy && <> by {r.decidedBy}</>}{r.decidedAt && <> · {format(new Date(r.decidedAt), 'dd MMM HH:mm')}</>}
          {r.decisionNote && <span className="block">Note: {r.decisionNote}</span>}
        </p>
      )}
      {r.status === 'REJECTED' && (
        <p className="mt-2 rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">Rejected{r.decidedBy && <> by {r.decidedBy}</>}: {r.decisionNote}</p>
      )}

      {pending && canDecide && (
        <div className="mt-auto flex items-center justify-end gap-2 pt-3">
          {short && <span className="mr-auto flex items-center gap-1 text-xs text-amber-700"><AlertTriangle className="h-3.5 w-3.5" />Not enough stock for the full quantity</span>}
          <Button variant="outline" className="h-10 border-red-200 text-red-700 hover:bg-red-50" onClick={onReject}><XCircle className="mr-1.5 h-4 w-4" />Reject</Button>
          <Button className="h-10 bg-emerald-600 hover:bg-emerald-700" onClick={onIssue} disabled={available <= 0} title={available <= 0 ? 'Out of stock — change the material in Issue, or reject' : undefined}>
            <CheckCircle2 className="mr-1.5 h-4 w-4" />Review &amp; issue
          </Button>
        </div>
      )}
    </div>
  )
}

function Fact({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn('min-w-0', className)}>
      <p className="text-2xs font-semibold uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="truncate">{children}</p>
    </div>
  )
}

/** Review the request, change material / quantity / lot if needed, and issue — the stock is deducted now. */
function IssueDialog({ request: r, onClose }: { request: MaterialRequest; onClose: () => void }) {
  const qc = useQueryClient()
  const [material, setMaterial] = useState<RequestMaterialOption>({
    id: r.material.id, code: r.material.code, name: r.material.name, unit: r.material.unit, materialType: '', available: r.available,
  })
  const [changing, setChanging] = useState(false)
  const [search, setSearch] = useState('')
  const [qty, setQty] = useState(String(Number(r.qtyRequested)))
  const [lotId, setLotId] = useState<string>('AUTO')
  const [note, setNote] = useState('')

  const { data: options } = useQuery({
    queryKey: ['request-materials', r.taskId, search],
    queryFn: () => storesApi.getRequestMaterials({ taskId: r.taskId ?? undefined, search: search || undefined }),
    enabled: changing,
  })
  const { data: lots } = useQuery({
    queryKey: ['lots-for-material', material.id],
    queryFn: () => storesApi.getLotsForMaterial(material.id) as Promise<LotRow[]>,
  })
  useEffect(() => { setLotId('AUTO') }, [material.id])

  const usableLots = (lots ?? []).filter((l) => Number(l.qtyAvailable) > 0 && !l.isExpired)
  const qtyNum = Number(qty)
  const whole = isPieceUnit(material.unit)
  const lot = usableLots.find((l) => l.id === lotId)
  const fifoLot = usableLots.find((l) => Number(l.qtyAvailable) >= qtyNum)
  const limit = lot ? Number(lot.qtyAvailable) : fifoLot ? Number(fifoLot.qtyAvailable) : 0
  const problem = !(qtyNum > 0) ? 'Enter a quantity above 0'
    : whole && !Number.isInteger(qtyNum) ? `${material.unit} must be a whole number`
    : lot && qtyNum > Number(lot.qtyAvailable) ? `Lot ${lot.lotNo} has only ${qtyText(lot.qtyAvailable, lot.unit)}`
    : !lot && !fifoLot ? (usableLots.length ? `No single lot has ${qtyText(qtyNum, material.unit)} — pick a lot and issue less, or issue twice` : 'No stock of this material')
    : null

  const issue = useMutation({
    mutationFn: () => storesApi.issueMaterialRequest(r.id, {
      materialId: material.id !== r.material.id ? material.id : undefined,
      qty: qtyNum,
      materialLotId: lotId === 'AUTO' ? null : lotId,
      note: note.trim() || undefined,
    }),
    onSuccess: (res) => {
      toast({ title: `${res.requestNo} issued`, description: `${qtyText(res.qtyIssued, material.unit)} taken out of stock${res.lotNo ? ` (lot ${res.lotNo})` : ''}.` })
      for (const k of [['material-requests'], ['material-request-summary'], ['stock'], ['material-lots'], ['material-issues'], ['lots-for-material']]) void qc.invalidateQueries({ queryKey: k })
      onClose()
    },
    onError: (e) => toast({ title: 'Could not issue', description: errMsg(e), variant: 'destructive' }),
  })

  return (
    <Modal open onOpenChange={(o) => !o && onClose()} size="lg" title={`Issue ${r.requestNo}`}
      description={`${r.requestedBy ?? 'Operator'} asked for ${qtyText(r.qtyRequested, r.material.unit)} of ${r.material.name} · ${reasonLabel(r.reason)}`}
      footer={<>
        <Button variant="outline" onClick={onClose} disabled={issue.isPending}>Cancel</Button>
        <Button className="bg-emerald-600 hover:bg-emerald-700" disabled={!!problem || issue.isPending} onClick={() => issue.mutate()}>
          <CheckCircle2 className="mr-1.5 h-4 w-4" />{issue.isPending ? 'Issuing…' : 'Issue & deduct stock'}
        </Button>
      </>}>
      <div className="space-y-5">
        <div className="rounded-lg border bg-slate-50 px-3 py-2 text-sm">
          <span className="font-mono font-semibold">{r.woNo}</span> · {r.itemName ?? r.itemCode} · Op {r.sequence} {r.operationName ?? ''}
          {r.notes && <span className="mt-1 block italic text-slate-600">“{r.notes}”</span>}
        </div>

        {/* Material (can be changed to an equivalent) */}
        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <p className="text-sm font-semibold">Material</p>
            <button type="button" className="text-sm font-medium text-primary hover:underline" onClick={() => setChanging((c) => !c)}>
              {changing ? 'Keep this one' : 'Change material'}
            </button>
          </div>
          <div className="rounded-lg border px-3 py-2">
            <p className="font-medium">{material.name} <span className="font-mono text-xs text-muted-foreground">{material.code}</span></p>
            <p className="text-sm"><StockText available={material.available} need={qtyNum || undefined} unit={material.unit} /></p>
            {material.id !== r.material.id && <p className="text-xs text-amber-700">Different from what was asked ({r.material.name})</p>}
          </div>
          {changing && (
            <div className="mt-2 space-y-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search materials master…" className="pl-9" />
              </div>
              <div className="max-h-56 space-y-1 overflow-y-auto">
                {[...(search ? [] : options?.forJob ?? []), ...(options?.others ?? [])].map((m) => (
                  <button key={m.id} type="button" onClick={() => { setMaterial(m); setChanging(false); setSearch('') }}
                    className={cn('flex w-full items-center justify-between gap-2 rounded-md border px-3 py-2 text-left text-sm hover:bg-slate-50', m.id === material.id && 'border-primary bg-primary/5')}>
                    <span className="min-w-0 truncate"><b>{m.name}</b> <span className="font-mono text-xs text-muted-foreground">{m.code}</span>{m.suggestedQty !== undefined && <span className="ml-1 text-xs text-primary">job BOM</span>}</span>
                    <StockText available={m.available} unit={m.unit} className="shrink-0 text-xs" />
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="iss-qty" className="mb-1.5 block text-sm font-semibold">Quantity to issue</label>
            <div className="relative">
              <Input id="iss-qty" type="number" min={0} step={whole ? 1 : 'any'} value={qty} onChange={(e) => setQty(e.target.value)} className="h-11 pr-14 text-lg font-semibold" />
              <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">{material.unit}</span>
            </div>
            {qtyNum !== Number(r.qtyRequested) && qtyNum > 0 && <p className="mt-1 text-xs text-amber-700">Asked: {qtyText(r.qtyRequested, r.material.unit)}</p>}
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-semibold">From lot</label>
            <Select value={lotId} onValueChange={setLotId}>
              <SelectTrigger className="h-11"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="AUTO">Oldest lot first (FIFO){fifoLot ? ` — ${fifoLot.lotNo}` : ''}</SelectItem>
                {usableLots.map((l) => (
                  <SelectItem key={l.id} value={l.id}>{l.lotNo} · {qtyText(l.qtyAvailable, l.unit)}{l.storageLocation ? ` · ${l.storageLocation}` : ''}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            {!problem && limit > 0 && <p className="mt-1 text-xs text-muted-foreground">Lot has {qtyText(limit, material.unit)}; {qtyText(limit - qtyNum, material.unit)} left after this.</p>}
          </div>
        </div>
        {problem && <p className="flex items-center gap-1.5 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800"><AlertTriangle className="h-4 w-4 shrink-0" />{problem}</p>}

        <div>
          <label htmlFor="iss-note" className="mb-1.5 block text-sm font-semibold">Note to the operator <span className="font-normal text-muted-foreground">(optional)</span></label>
          <Textarea id="iss-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. issued 2 bars less — rest tomorrow" />
        </div>
      </div>
    </Modal>
  )
}

function RejectDialog({ request: r, onClose }: { request: MaterialRequest; onClose: () => void }) {
  const qc = useQueryClient()
  const [note, setNote] = useState('')
  const reject = useMutation({
    mutationFn: () => storesApi.rejectMaterialRequest(r.id, note.trim()),
    onSuccess: (res) => {
      toast({ title: `${res.requestNo} rejected` })
      void qc.invalidateQueries({ queryKey: ['material-requests'] })
      void qc.invalidateQueries({ queryKey: ['material-request-summary'] })
      onClose()
    },
    onError: (e) => toast({ title: 'Could not reject', description: errMsg(e), variant: 'destructive' }),
  })
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} size="md" title={`Reject ${r.requestNo}?`}
      description={`${qtyText(r.qtyRequested, r.material.unit)} of ${r.material.name} for ${r.woNo}. The operator sees your reason.`}
      footer={<>
        <Button variant="outline" onClick={onClose} disabled={reject.isPending}>Cancel</Button>
        <Button variant="destructive" disabled={!note.trim() || reject.isPending} onClick={() => reject.mutate()}>{reject.isPending ? 'Rejecting…' : 'Reject request'}</Button>
      </>}>
      <label htmlFor="rej-note" className="mb-1.5 block text-sm font-semibold">Reason <span className="text-red-600">*</span></label>
      <Textarea id="rej-note" rows={3} autoFocus value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. already issued with the job · wrong material · ask the planner" />
    </Modal>
  )
}
