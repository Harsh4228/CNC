// Reports → Setting approval / In-process inspection / Final inspection: one page per report. Find the work order by
// lot no., WO no., item or customer part no. on the left; on the right pick blank or filled, the setup and the pieces,
// and print / save as PDF. Laid out like the shop's paper forms (lib/qualityDocs.ts).
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { FileDown, Search } from 'lucide-react'
import { PageHeader } from '@/components/shared/PageHeader'
import { MachineLoader } from '@/components/shared/MachineLoader'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { ItemRefs } from '@/components/shared/ItemRefs'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/use-toast'
import { useAuth } from '@/hooks/useAuth'
import { useDebounce } from '@/hooks/useDebounce'
import { useTenantSettings } from '@/hooks/useTenantSettings'
import { productionApi } from '@/lib/api'
import { cn } from '@/lib/utils'
import {
  firstPieces, pieceWisePart, printInNewWindow, qualityDocument, setupApprovalPart, type InspectionSheet, type PrintContext,
} from '@/lib/qualityDocs'

export type ReportKind = 'setting' | 'inprocess' | 'final'
const META: Record<ReportKind, { title: string; form: string; description: string }> = {
  setting: { title: 'Setting approval report', form: 'F QA 11', description: 'The first trial pieces of a setup, with the machine settings' },
  inprocess: { title: 'In-process inspection report', form: 'F QA 13', description: 'One setup — its dimensions × every piece, in blocks of 10' },
  final: { title: 'Final inspection report', form: '', description: 'Every dimension of the drawing × the pieces of the work order' },
}

interface Wo {
  id: string; woNo: string; lotNo: string | null; status: string; qty: string | number
  item?: { code?: string | null; name?: string | null; customerPartNo?: string | null; drawingNo?: string | null; drawingRev?: string | null } | null
}
type Setup = Awaited<ReturnType<typeof productionApi.getQualitySetups>>[number]
const errText = (e: unknown) => (e as { response?: { data?: { message?: string } } })?.response?.data?.message ?? (e as Error)?.message

export default function InspectionReports({ kind }: { kind: ReportKind }) {
  const meta = META[kind]
  const [text, setText] = useState('')
  const q = useDebounce(text.trim(), 300)
  const [woId, setWoId] = useState<string | null>(null)
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['inspection-reports-wo', q],
    queryFn: () => productionApi.getWorkOrders({ search: q || undefined, pageSize: 50 }) as Promise<{ items?: Wo[] }>,
  })
  const rows = data?.items ?? []
  const picked = rows.find((w) => w.id === woId) ?? null

  return (
    <div className="space-y-4">
      <PageHeader title={meta.title} description={meta.description} breadcrumbs={[{ label: 'Reports' }, { label: meta.title }]} />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
        {/* Find the work order */}
        <div className="space-y-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input autoFocus value={text} onChange={(e) => setText(e.target.value)} className="pl-9"
              placeholder="Lot no., WO no., part code or customer part code" aria-label="Find the work order" />
          </div>
          {isLoading ? <MachineLoader label="Loading work orders..." size="sm" /> : isError ? (
            <div className="flex items-center justify-between rounded-lg border border-destructive/40 p-3 text-sm text-destructive">
              Could not load the work orders.<Button variant="outline" size="sm" onClick={() => void refetch()}>Try again</Button>
            </div>
          ) : !rows.length ? (
            <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">{q ? `No work order matches "${q}".` : 'No work orders yet.'}</p>
          ) : (
            <div className="max-h-[70vh] space-y-1.5 overflow-y-auto pr-1">
              {rows.map((w) => (
                <button key={w.id} type="button" onClick={() => setWoId(w.id)}
                  className={cn('w-full rounded-lg border p-2.5 text-left transition-colors', w.id === woId ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'hover:bg-muted/50')}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-sm font-semibold">{w.woNo}</span>
                    <StatusBadge status={w.status} />
                  </div>
                  <p className="text-xs text-muted-foreground">{w.lotNo ? <>Lot <b className="font-mono text-foreground">{w.lotNo}</b> · </> : null}{Math.round(Number(w.qty))} pcs</p>
                  <p className="truncate text-sm">{w.item?.name}</p>
                  <ItemRefs item={w.item} />
                </button>
              ))}
            </div>
          )}
        </div>

        {/* The report */}
        {picked
          ? <ReportPanel key={`${picked.id}-${kind}`} kind={kind} wo={picked} />
          : <div className="flex min-h-[16rem] items-center justify-center rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">Choose a work order on the left.</div>}
      </div>
    </div>
  )
}

function ReportPanel({ kind, wo }: { kind: ReportKind; wo: Wo }) {
  const meta = META[kind]
  const { user } = useAuth()
  const company = (useTenantSettings() as { company_name?: string }).company_name ?? ''
  const ctx: PrintContext = { company, printedBy: user?.employeeCode ?? user?.username ?? user?.name ?? '' }
  const qty = Math.round(Number(wo.qty))
  const [blank, setBlank] = useState(false)
  const [count, setCount] = useState('5')
  const [pieces, setPieces] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const { data: setups = [], isLoading } = useQuery({
    queryKey: ['wo-quality-setups', wo.id],
    queryFn: () => productionApi.getQualitySetups(wo.id),
    enabled: kind !== 'final',
  })

  const sheet = (s: Setup | null, k: 'setting' | 'all' | 'final') =>
    productionApi.getInspectionSheet(wo.id, s ?? {}, k === 'setting' ? Number(count) : k) as Promise<InspectionSheet>
  const n = Math.round(Number(pieces)) || 0
  const tag = blank ? ' (blank)' : ''

  const print = async (s: Setup | null) => {
    const key = s ? String(s.setupNo) : 'final'
    setBusy(key)
    try {
      const ok = await printInNewWindow(async () => {
        if (kind === 'final') return qualityDocument(`${wo.woNo} — Final inspection${tag}`, [pieceWisePart(firstPieces(await sheet(null, 'final'), n), ctx, blank)])
        if (kind === 'setting') return qualityDocument(`${wo.woNo} setup ${s!.setupNo} — Setting approval${tag}`, [setupApprovalPart(await sheet(s, 'setting'), ctx, blank)])
        return qualityDocument(`${wo.woNo} setup ${s!.setupNo} — In-process inspection${tag}`, [pieceWisePart(await sheet(s, 'all'), ctx, blank)])
      })
      if (!ok) toast({ title: 'Allow pop-ups to print the report', variant: 'destructive' })
    } catch (e) {
      toast({ title: 'Report not ready', description: errText(e), variant: 'destructive' })
    } finally { setBusy(null) }
  }

  return (
    <div className="space-y-4 rounded-xl border bg-card p-4">
      <div>
        <p className="text-lg font-bold">{meta.title}{meta.form && <span className="ml-2 text-xs font-normal text-muted-foreground">{meta.form}</span>}</p>
        <p className="text-sm text-muted-foreground"><span className="font-mono font-semibold text-foreground">{wo.woNo}</span>{wo.lotNo ? ` · Lot ${wo.lotNo}` : ''} · {qty} pcs · {wo.item?.name}</p>
        <ItemRefs item={wo.item} className="mt-0.5" />
      </div>

      <div className="grid grid-cols-2 gap-2">
        {([[false, 'Filled', 'With the readings recorded so far'], [true, 'Blank', 'Empty form to fill in by hand']] as const).map(([v, l, d]) => (
          <button key={l} type="button" aria-pressed={blank === v} onClick={() => setBlank(v)}
            className={cn('rounded-lg border p-2.5 text-left text-sm', blank === v ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'hover:bg-muted/60')}>
            <span className="block font-semibold">{l}</span><span className="block text-xs text-muted-foreground">{d}</span>
          </button>
        ))}
      </div>

      {kind === 'final' ? (
        <div className="flex flex-wrap items-end gap-3">
          <label className="space-y-1 text-sm">Pieces on the report
            <Input type="number" min={1} max={qty || undefined} value={pieces} placeholder={`all ${qty}`} onChange={(e) => setPieces(e.target.value)} className="h-10 w-36 text-right" />
          </label>
          <p className="pb-2 text-xs text-muted-foreground">{n > 0 && n < qty ? `The first ${n} of ${qty} pieces` : `All ${qty} pieces`}</p>
          <Button className="ml-auto" disabled={!!busy} onClick={() => { void print(null) }}><FileDown className="mr-2 h-4 w-4" />{busy ? 'Preparing…' : 'Print / save PDF'}</Button>
        </div>
      ) : (
        <div className="space-y-2">
          {kind === 'setting' && (
            <div className="flex flex-wrap items-center gap-1.5 text-sm" role="group" aria-label="Trial pieces">
              <span className="mr-1 text-muted-foreground">Trial pieces</span>
              {['5', '6', '7', '8', '9', '10'].map((c) => (
                <button key={c} type="button" aria-pressed={count === c} onClick={() => setCount(c)}
                  className={cn('h-8 w-9 rounded-md border text-sm font-semibold', count === c ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-muted')}>{c}</button>
              ))}
            </div>
          )}
          <p className="text-sm font-semibold">Setups{!setups.some((s) => s.jobCardId) && setups.length > 0 && <span className="font-normal text-muted-foreground"> · from the item's routing (work order not released yet)</span>}</p>
          {isLoading ? <MachineLoader size="sm" /> : !setups.length ? (
            <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">No in-house setup: the item has no active routing yet.</p>
          ) : setups.map((s) => (
            <div key={s.jobCardId ?? s.routingOperationId ?? s.setupNo} className="flex flex-wrap items-center gap-3 rounded-lg border p-2.5">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-bold">{s.setupNo}</span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold">{s.label}</p>
                <p className="truncate text-xs text-muted-foreground">{[s.jcNo, s.machine].filter(Boolean).join(' · ') || 'No machine yet'}</p>
              </div>
              <Button size="sm" disabled={!!busy} onClick={() => { void print(s) }}>
                <FileDown className="mr-1.5 h-4 w-4" />{busy === String(s.setupNo) ? 'Preparing…' : 'Print / save PDF'}
              </Button>
            </div>
          ))}
        </div>
      )}
      <p className="text-xs text-muted-foreground">Out-of-limit readings print in red; the SIGN row carries the operator ID who measured each piece. In the print window choose "Save as PDF" to download.</p>
    </div>
  )
}
